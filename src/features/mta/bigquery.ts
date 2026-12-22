import "server-only";
import { orderDetails, selectedOrders, segmentParams } from "./order-scope";
import { requireViewer } from "@/lib/auth/require-viewer";
import { experimentalDataset } from "@/lib/data/catalog.server";
import { decodeRows } from "@/lib/data/decode";
import { AD_PLATFORM_SQL, NO_CHANNEL_SQL } from "@/lib/data/channel-sql";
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
  splitAds,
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
  type UncreditedReason,
} from "./health-rows";
import { CompareRow, EvidenceRow, EXAMPLES, GROUP_KEYS } from "./evidence";
import { examplesSql, healthSql, spendSql, tagsSql } from "./health-sql";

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
 AND purchase_sm_order_key IN (
 SELECT sm_order_key FROM ${warehouse.table(ORDERS_RELATION)} o
 WHERE o.sm_store_id = @store_id AND ${selectedOrders}
 )
), journeys AS (
SELECT order_key, COUNTIF(is_purchase) AS purchase_rows,
 LOGICAL_OR(is_purchase AND attributable) AS attributable,
 MAX(IF(is_purchase, distinct_values, NULL)) AS distinct_values,
 MAX(IF(is_purchase, days, NULL)) AS days,
 MAX(IF(is_purchase, purchase_order_revenue, NULL)) AS revenue,
 MAX(IF(NOT is_purchase AND first_conversions = 1, touch_value, NULL)) AS first_value,
 MAX(IF(NOT is_purchase AND last_conversions = 1, touch_value, NULL)) AS last_value
FROM touches GROUP BY order_key
), modeled AS (
SELECT * FROM journeys WHERE purchase_rows = 1 AND attributable AND (distinct_values >= @min_values OR @min_values <= 1)
)`;
}

/** Modeled journeys by distinct values touched, capped at DEPTH_CAP. Their sum is every modeled journey. */
function depthSql(warehouse: Warehouse, dataset: string, value: MtaDimension) {
  return `WITH ${modeledJourneys(warehouse, dataset, value)}
SELECT LEAST(distinct_values, ${DEPTH_CAP}) AS distinct_values, COUNT(*) AS purchases,
 COUNTIF(distinct_values > 1 OR first_value IS DISTINCT FROM last_value) AS can_differ, SUM(revenue) AS revenue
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
 * Online DTC, non-brand spend and credit per ad, by the day of the touch, and one row (no platform or ad_id)
 * for all that names no ad. Totals are taken over every row before the list keeps the MAX_ADS ads with the
 * most spend.
 */
function adsSql(warehouse: Warehouse, dataset: string) {
  const ads = warehouse.table(AD_ATTRIBUTION_RELATION, dataset);
  return `WITH per_ad AS (
SELECT IF(waterfall_level = 'ad_level' AND ad_id IS NOT NULL, ${AD_PLATFORM_SQL}, NULL) AS platform,
 IF(waterfall_level = 'ad_level', ad_id, NULL) AS ad_id,
 ARRAY_AGG(ad_name IGNORE NULLS ORDER BY date DESC LIMIT 1)[SAFE_OFFSET(0)] AS ad_name,
 ARRAY_AGG(ad_campaign_name IGNORE NULLS ORDER BY date DESC LIMIT 1)[SAFE_OFFSET(0)] AS campaign_name,
 ARRAY_AGG(NULLIF(TRIM(ad_creative_image_url), '') IGNORE NULLS ORDER BY date DESC LIMIT 1)[SAFE_OFFSET(0)] AS image_url,
 SUM(ad_spend) AS spend, SUM(sm_first_touch_revenue) AS first_revenue, SUM(sm_linear_revenue) AS linear_revenue,
 SUM(sm_last_touch_revenue) AS last_revenue, SUM(ad_platform_reported_revenue) AS platform_revenue
FROM ${ads}
WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to AND sm_channel = 'online_dtc'
 AND LOWER(IFNULL(ad_campaign_tactic, '')) != 'brand'
GROUP BY 1, 2
)
SELECT *, SUM(spend) OVER () AS total_spend, SUM(first_revenue) OVER () AS total_first_revenue,
 SUM(linear_revenue) OVER () AS total_linear_revenue, SUM(last_revenue) OVER () AS total_last_revenue,
 SUM(platform_revenue) OVER () AS total_platform_revenue, COUNTIF(ad_id IS NOT NULL) OVER () AS ad_count
FROM per_ad
QUALIFY ad_id IS NULL
 OR ROW_NUMBER() OVER (PARTITION BY ad_id IS NULL ORDER BY spend DESC NULLS LAST, platform, ad_id) <= ${MAX_ADS}
ORDER BY spend DESC NULLS LAST, platform, ad_id`;
}

function rangeParams(filters: ReportFilters) {
  return [
    { name: "store_id", type: "STRING" as const, value: filters.storeId },
    { name: "from", type: "DATE" as const, value: filters.range.from },
    { name: "to", type: "DATE" as const, value: filters.range.to },
  ];
}

function healthParams(filters: HealthFilters, baselines: BaselineRanges = [null, null]) {
  return [
    { name: "store_id", type: "STRING" as const, value: filters.storeId },
    ...periodParams(filters.range, ...baselines),
    ...segmentParams(filters),
  ];
}

function modelParams(filters: ModelFilters) {
  return [
    ...rangeParams(filters),
    ...segmentParams(filters),
    { name: "min_values", type: "INT64" as const, value: filters.minValues },
  ];
}

/** Attribution health for the selected dates and each comparison period the plan names. */
export async function queryHealth(filters: HealthFilters, baselines: BaselineRanges): Promise<Health[]> {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_health",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_HEALTH_ROWS,
    sql: healthSql(warehouse.table(JOURNEYS_RELATION, dataset), warehouse.table(ORDERS_RELATION)),
    params: healthParams(filters, baselines),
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
    params: healthParams(filters),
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

/** The ads with the most spend, and what matched no ad. */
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
  return splitAds(decodeRows(AdRow, result.rows, AD_ATTRIBUTION_RELATION));
}

export async function queryExamples(filters: HealthFilters, reason: UncreditedReason) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_examples",
    maxRows: EXAMPLES,
    sql: examplesSql(warehouse.table(JOURNEYS_RELATION, dataset), warehouse.table(ORDERS_RELATION)),
    params: [...healthParams(filters), { name: "reason", type: "STRING", value: reason }],
  });
  return decodeRows(EvidenceRow, result.rows, ORDERS_RELATION);
}

/** One endpoint per model. A missing or conflicting attribution cannot pick a channel by sort order. */
function endpoint(model: "first" | "last") {
  const credit = `sm_event_name != 'purchase' AND ${model}_touch_conversion_impact.marketing_channel = 1`;
  return `IF(COUNTIF(${credit}) = 1,
    MAX(IF(${credit}, NULLIF(TRIM(dimension_value.marketing_channel), ''), NULL)), NULL)`;
}

/**
 * Keep signal and journey fan-out out of order totals. Count before limiting the examples. An order source
 * that no journey in the dates credits (brand search, email, a survey answer) could never match a last touch,
 * so its orders are `outside`, not a disagreement; one that names no channel (NO_CHANNEL_SQL) is no source. That reads every journey, whatever the order filters.
 */
function compareSql(journeys: string, orders: string, signals: string) {
  return `WITH endpoints AS (
 SELECT purchase_sm_order_key AS order_key,
  ${endpoint("first")} AS first_channel, ${endpoint("last")} AS last_channel
 FROM ${journeys}
 WHERE sm_store_id = @store_id AND ${PURCHASE_WINDOW}
 GROUP BY order_key
 HAVING COUNTIF(sm_event_name = 'purchase') = 1
    AND LOGICAL_OR(sm_event_name = 'purchase' AND sm_is_purchase_attributable_by.marketing_channels)
), credited AS (
 SELECT DISTINCT last_channel FROM endpoints WHERE last_channel IS NOT NULL
), winners AS (
 SELECT sm_order_key AS order_key,
  IF(COUNT(*) = 1, MAX(IF(TRIM(sm_marketing_channel) IN ${NO_CHANNEL_SQL}, NULL, NULLIF(TRIM(sm_marketing_channel), ''))), NULL) AS winner
 FROM ${signals}
 WHERE sm_store_id = @store_id AND sm_utm_final_source_priority = 1
  AND order_processed_at >= TIMESTAMP_SUB(TIMESTAMP(@from), INTERVAL 1 DAY)
  AND order_processed_at < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL 2 DAY)
 GROUP BY sm_order_key
), selected AS (
 SELECT ${orderDetails} FROM ${orders} o WHERE o.sm_store_id = @store_id AND ${selectedOrders}
), compared AS (
 SELECT selected.*, winner, first_channel, last_channel,
  CASE WHEN last_channel IS NULL THEN 'uncredited'
       WHEN winner IS NULL THEN 'missing'
       WHEN winner = last_channel THEN 'same'
       WHEN winner NOT IN (SELECT last_channel FROM credited) THEN 'outside' ELSE 'different' END AS bucket
 FROM selected LEFT JOIN endpoints USING (order_key) LEFT JOIN winners USING (order_key)
)
SELECT *, COUNT(*) OVER (PARTITION BY bucket) AS orders, SUM(revenue) OVER (PARTITION BY bucket) AS amount
FROM compared
QUALIFY ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY processed DESC, order_key) <= ${EXAMPLES}
ORDER BY processed DESC, order_key`;
}

export async function queryComparison(filters: HealthFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dataset = await documentedDataset(warehouse, filters.storeId, JOURNEYS_RELATION);
  const result = await warehouse.query({
    name: "mta_compare",
    maxRows: EXAMPLES * GROUP_KEYS.length,
    sql: compareSql(
      warehouse.table(JOURNEYS_RELATION, dataset),
      warehouse.table(ORDERS_RELATION),
      warehouse.table("fct_order_attribution_signals"),
    ),
    params: [...rangeParams(filters), ...segmentParams(filters)],
  });
  return decodeRows(CompareRow, result.rows, ORDERS_RELATION);
}
