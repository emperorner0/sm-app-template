import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { experimentalDataset } from "@/lib/data/catalog.server";
import { decodeRows } from "@/lib/data/decode";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import { dateTimeWindow, periodParams } from "@/lib/data/period-sql";
import type { BaselineRanges } from "@/lib/comparison";
import { WarehouseError } from "@/lib/data/warehouse-error";
import type { ReportFilters } from "@/lib/filters";
import type { HealthFilters, ModelFilters } from "./queries";
import {
  AD_ATTRIBUTION_RELATION,
  AdRow,
  CreditRow,
  DaysRow,
  DepthRow,
  DEPTH_BUCKETS,
  DEPTH_CAP,
  JOURNEYS_RELATION,
  MAX_ADS,
  MAX_NAMED_VALUES,
  MTA_DIMENSIONS,
  type MtaDimension,
} from "./rows";
import {
  HealthRow,
  MAX_HEALTH_ROWS,
  MAX_SPEND_LEVELS,
  MAX_TAG_ROWS,
  ORDERS_RELATION,
  SpendRow,
  TagRow,
  type Health,
} from "./health-rows";
import { healthSql, spendSql, tagsSql } from "./health-sql";

type Warehouse = Parameters<typeof experimentalDataset>[0];

const TITLES = {
  [JOURNEYS_RELATION]: "Purchase journeys are not published",
  [AD_ATTRIBUTION_RELATION]: "Ad attribution is not published",
} as const;

/** The one dataset the data dictionary documents an experimental relation in. */
async function documentedDataset(warehouse: Warehouse, storeId: string, relation: keyof typeof TITLES) {
  const dataset = await experimentalDataset(warehouse, storeId, relation);
  if (dataset === null)
    throw new WarehouseError("not_found", {
      relation,
      title: TITLES[relation],
      remedy:
        "The data dictionary does not document one dataset for this model, so it is not published for this account. Ask your SourceMedium admin to check its delivery.",
    });
  return dataset;
}

/*
 * The statements. The dimension picks struct fields from MTA_DIMENSIONS in code; the store,
 * dates and minimum are bound parameters.
 */
const PURCHASE_WINDOW = dateTimeWindow("purchase_local_datetime", "@from", "@to");

function dimensionOf(value: MtaDimension) {
  const dimension = MTA_DIMENSIONS.find((item) => item.value === value);
  if (!dimension) throw new Error(`Unknown attribution dimension ${value}`);
  return dimension;
}

/**
 * The modeled journeys: one row per purchase with a single purchase row that the dimension can
 * attribute and that touched at least @min_values distinct values. At 1 every attributable journey
 * counts, including one whose distinct count is 0, as the health section counts it. First- and last-touch values
 * come from the touches that carry the credit, so they agree with the credit sums.
 */
function modeledJourneys(warehouse: Warehouse, dataset: string, value: MtaDimension) {
  const { field, plural } = dimensionOf(value);
  const journeys = warehouse.table(JOURNEYS_RELATION, dataset);
  return `touches AS (
SELECT purchase_sm_order_key AS order_key, sm_event_name = 'purchase' AS is_purchase,
 dimension_value.${field} AS touch_value,
 first_touch_revenue_impact.${field} AS first_revenue, linear_revenue_impact.${field} AS linear_revenue,
 last_touch_revenue_impact.${field} AS last_revenue,
 first_touch_conversion_impact.${field} AS first_conversions, linear_conversion_impact.${field} AS linear_conversions,
 last_touch_conversion_impact.${field} AS last_conversions,
 sm_is_purchase_attributable_by.${plural} AS attributable, unique_dimension_value_count.${plural} AS distinct_values,
 days_to_conversion.${field} AS days, purchase_order_revenue
FROM ${journeys} WHERE sm_store_id = @store_id AND ${PURCHASE_WINDOW}
), journeys AS (
SELECT order_key, COUNTIF(is_purchase) AS purchase_rows,
 LOGICAL_OR(is_purchase AND attributable) AS attributable,
 MAX(IF(is_purchase, distinct_values, NULL)) AS distinct_values,
 MAX(IF(is_purchase, days, NULL)) AS days,
 MAX(IF(is_purchase, purchase_order_revenue, NULL)) AS revenue,
 MAX(IF(NOT is_purchase AND first_conversions = 1, touch_value, NULL)) AS first_value
FROM touches GROUP BY order_key
), modeled AS (
SELECT * FROM journeys WHERE purchase_rows = 1 AND attributable AND (distinct_values >= @min_values OR @min_values <= 1)
)`;
}

/** Modeled journeys by distinct values touched, capped at DEPTH_CAP. Their sum is every modeled journey. */
function depthSql(warehouse: Warehouse, dataset: string, value: MtaDimension) {
  return `WITH ${modeledJourneys(warehouse, dataset, value)}
SELECT LEAST(distinct_values, ${DEPTH_CAP}) AS distinct_values, COUNT(*) AS purchases, SUM(revenue) AS revenue
FROM modeled GROUP BY 1 ORDER BY 1`;
}

/**
 * Credit by dimension value within modeled journeys, ranked by linear revenue. Past
 * MAX_NAMED_VALUES + 1 values, the rest are summed into one row with a null value.
 */
function creditSql(warehouse: Warehouse, dataset: string, value: MtaDimension) {
  return `WITH ${modeledJourneys(warehouse, dataset, value)}, credited AS (
SELECT COALESCE(touches.touch_value, 'Unknown') AS dimension_value,
 SUM(touches.first_revenue) AS first_revenue, SUM(touches.linear_revenue) AS linear_revenue,
 SUM(touches.last_revenue) AS last_revenue, SUM(touches.first_conversions) AS first_conversions,
 SUM(touches.linear_conversions) AS linear_conversions, SUM(touches.last_conversions) AS last_conversions
FROM touches JOIN modeled USING (order_key) WHERE NOT touches.is_purchase
GROUP BY dimension_value
HAVING first_conversions > 0 OR linear_conversions > 0 OR last_conversions > 0
), ranked AS (
SELECT *, ROW_NUMBER() OVER (ORDER BY linear_revenue DESC, dimension_value) AS value_rank, COUNT(*) OVER () AS value_total
FROM credited
)
SELECT IF(value_total > ${MAX_NAMED_VALUES + 1} AND value_rank > ${MAX_NAMED_VALUES}, NULL, dimension_value) AS dimension_value,
 SUM(first_revenue) AS first_revenue, SUM(linear_revenue) AS linear_revenue, SUM(last_revenue) AS last_revenue,
 SUM(first_conversions) AS first_conversions, SUM(linear_conversions) AS linear_conversions,
 SUM(last_conversions) AS last_conversions, COUNT(*) AS value_count
FROM ranked GROUP BY 1 ORDER BY MIN(value_rank)`;
}

/** Modeled journeys by first-touch value, with summed days so a rollup keeps an exact average. */
function daysSql(warehouse: Warehouse, dataset: string, value: MtaDimension) {
  return `WITH ${modeledJourneys(warehouse, dataset, value)}, grouped AS (
SELECT COALESCE(first_value, 'Unknown') AS first_value, COUNT(*) AS purchases, SUM(days) AS total_days, SUM(revenue) AS revenue
FROM modeled GROUP BY 1
), ranked AS (
SELECT *, ROW_NUMBER() OVER (ORDER BY purchases DESC, first_value) AS value_rank, COUNT(*) OVER () AS value_total FROM grouped
)
SELECT IF(value_total > ${MAX_NAMED_VALUES + 1} AND value_rank > ${MAX_NAMED_VALUES}, NULL, first_value) AS first_value,
 SUM(purchases) AS purchases, SUM(total_days) AS total_days, SUM(revenue) AS revenue, COUNT(*) AS value_count
FROM ranked GROUP BY 1 ORDER BY MIN(value_rank)`;
}

/**
 * Ad-level, non-brand credit per ad, by the day of the touch. Totals are taken over every ad
 * before the list keeps the MAX_ADS with the most spend; one more is read to say it is partial.
 */
function adsSql(warehouse: Warehouse, dataset: string) {
  const ads = warehouse.table(AD_ATTRIBUTION_RELATION, dataset);
  return `WITH per_ad AS (
SELECT source_system AS platform, ad_id,
 ARRAY_AGG(ad_name IGNORE NULLS ORDER BY date DESC LIMIT 1)[SAFE_OFFSET(0)] AS ad_name,
 ARRAY_AGG(ad_campaign_name IGNORE NULLS ORDER BY date DESC LIMIT 1)[SAFE_OFFSET(0)] AS campaign_name,
 ARRAY_AGG(NULLIF(TRIM(ad_creative_image_url), '') IGNORE NULLS ORDER BY date DESC LIMIT 1)[SAFE_OFFSET(0)] AS image_url,
 SUM(ad_spend) AS spend, SUM(sm_first_touch_revenue) AS first_revenue, SUM(sm_linear_revenue) AS linear_revenue,
 SUM(sm_last_touch_revenue) AS last_revenue, SUM(ad_platform_reported_revenue) AS platform_revenue
FROM ${ads}
WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to AND waterfall_level = 'ad_level' AND ad_id IS NOT NULL
 AND LOWER(IFNULL(ad_campaign_tactic, '')) != 'brand'
GROUP BY platform, ad_id
)
SELECT *, SUM(spend) OVER () AS total_spend, SUM(first_revenue) OVER () AS total_first_revenue,
 SUM(linear_revenue) OVER () AS total_linear_revenue, SUM(last_revenue) OVER () AS total_last_revenue,
 SUM(platform_revenue) OVER () AS total_platform_revenue, COUNT(*) OVER () AS ad_count
FROM per_ad ORDER BY spend DESC NULLS LAST, platform, ad_id LIMIT ${MAX_ADS + 1}`;
}

function rangeParams(filters: ReportFilters) {
  return [
    { name: "store_id", type: "STRING" as const, value: filters.storeId },
    { name: "from", type: "DATE" as const, value: filters.range.from },
    { name: "to", type: "DATE" as const, value: filters.range.to },
  ];
}

function modelParams(filters: ModelFilters) {
  return [...rangeParams(filters), { name: "min_values", type: "INT64" as const, value: filters.minValues }];
}

const renewalParam = (filters: HealthFilters) => ({
  name: "include_renewals",
  type: "BOOL" as const,
  value: filters.renewals === "include",
});

/** Attribution health for the selected dates and each comparison period the plan names. */
export async function queryHealth(filters: HealthFilters, baselines: BaselineRanges): Promise<Health[]> {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_health",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_HEALTH_ROWS,
    sql: healthSql(warehouse.table(JOURNEYS_RELATION, dataset), warehouse.table(ORDERS_RELATION)),
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      ...periodParams(filters.range, ...baselines),
      renewalParam(filters),
    ],
  });
  return decodeRows(HealthRow, result.rows, JOURNEYS_RELATION) as Health[];
}

/** The tags behind the selected dates' unmatched and left-out orders: each reason's largest, plus one. */
export async function queryHealthTags(filters: HealthFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_health_tags",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_TAG_ROWS,
    sql: tagsSql(warehouse.table(JOURNEYS_RELATION, dataset), warehouse.table(ORDERS_RELATION)),
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      ...periodParams(filters.range, null),
      renewalParam(filters),
    ],
  });
  return decodeRows(TagRow, result.rows, JOURNEYS_RELATION);
}

/** Online DTC ad spend by the level it is reported at. */
export async function querySpend(filters: ReportFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, AD_ATTRIBUTION_RELATION);
  const result = await warehouse.query({
    name: "mta_health_spend",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_SPEND_LEVELS,
    sql: spendSql(warehouse.table(AD_ATTRIBUTION_RELATION, dataset)),
    params: rangeParams(filters),
  });
  return decodeRows(SpendRow, result.rows, AD_ATTRIBUTION_RELATION);
}

export async function queryDepth(filters: ModelFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_depth",
    cache: CACHE_POLICY.aggregate,
    maxRows: DEPTH_BUCKETS,
    sql: depthSql(warehouse, dataset, filters.dimension),
    params: modelParams(filters),
  });
  return decodeRows(DepthRow, result.rows, JOURNEYS_RELATION);
}

export async function queryCredit(filters: ModelFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_credit",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_NAMED_VALUES + 1,
    sql: creditSql(warehouse, dataset, filters.dimension),
    params: modelParams(filters),
  });
  return decodeRows(CreditRow, result.rows, JOURNEYS_RELATION);
}

export async function queryDays(filters: ModelFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_days",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_NAMED_VALUES + 1,
    sql: daysSql(warehouse, dataset, filters.dimension),
    params: modelParams(filters),
  });
  return decodeRows(DaysRow, result.rows, JOURNEYS_RELATION);
}

/** The ads with the most spend; `truncated` says more ads had credit or spend. */
export async function queryAds(filters: ReportFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, AD_ATTRIBUTION_RELATION);
  const result = await warehouse.query({
    name: "mta_ads",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_ADS + 1,
    sql: adsSql(warehouse, dataset),
    params: rangeParams(filters),
  });
  const rows = decodeRows(AdRow, result.rows, AD_ATTRIBUTION_RELATION);
  return { rows: rows.slice(0, MAX_ADS), truncated: rows.length > MAX_ADS };
}
