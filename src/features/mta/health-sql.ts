/*
 * Attribution health's statements. Table names come from warehouse.table(); the store, dates and
 * comparison periods are bound parameters (periodParams), never text.
 */
import { ONLINE_DTC_ORDER_SQL } from "@/lib/data/channel-sql";
import { periodSql } from "@/lib/data/period-sql";
import { HEALTH_PERIOD_COUNTS, UNCREDITED_REASONS } from "./health-rows";
import { MTA_DIMENSIONS } from "./rows";

const purchasePeriods = periodSql("purchase_date");
const orderPeriods = periodSql("order_date");
const PERIODS = [
  ["", "selected"],
  ["previous_", "compared"],
  ["second_", "second"],
] as const;

/** `condition` counted in each period, as `name`, `previous_name` and `second_name`. */
function periodCounts(periods: ReturnType<typeof periodSql>, condition: string, name: string) {
  return PERIODS.map(([prefix, window]) => `COUNTIF((${periods[window]}) AND ${condition}) AS ${prefix}${name}`).join(
    ",\n ",
  );
}

/**
 * One row per purchase: its tracking source, date and revenue from the purchase row, what each
 * dimension can attribute, and why it cannot be credited to a channel when it cannot. The reasons
 * apply in UNCREDITED_REASONS order, so every purchase has one bucket.
 */
function purchasesSql(journeys: string) {
  const attributable = MTA_DIMENSIONS.map(
    ({ value, plural }) =>
      `IFNULL(LOGICAL_OR(is_purchase AND sm_is_purchase_attributable_by.${plural}), FALSE) AS by_${value}`,
  );
  return `touches AS (
SELECT purchase_sm_order_key AS order_key, IFNULL(sm_event_name = 'purchase', FALSE) AS is_purchase,
 source_system, DATE(purchase_local_datetime) AS purchase_date, purchase_order_revenue,
 sm_is_purchase_attributable_by, IFNULL(is_valid_touch.marketing_channel_all, FALSE) AS channel_touch
FROM ${journeys}
WHERE sm_store_id = @store_id AND ${purchasePeriods.dateTimeRows("purchase_local_datetime")}
), purchases AS (
SELECT order_key, MAX(IF(is_purchase, source_system, NULL)) AS source_system,
 MAX(IF(is_purchase, purchase_date, NULL)) AS purchase_date,
 MAX(IF(is_purchase, purchase_order_revenue, NULL)) AS revenue,
 ${attributable.join(",\n ")},
 CASE WHEN IFNULL(LOGICAL_OR(is_purchase AND sm_is_purchase_attributable_by.marketing_channels), FALSE) THEN 'creditable'
  WHEN COUNTIF(NOT is_purchase) = 0 THEN 'purchase_only'
  WHEN LOGICAL_OR(NOT is_purchase AND channel_touch) THEN 'email_sms_only'
  ELSE 'no_channel' END AS reason
FROM touches WHERE order_key IS NOT NULL
GROUP BY order_key HAVING COUNTIF(is_purchase) > 0
)`;
}

/** Valid Online DTC orders in each period, and those with a tracked purchase journey. */
function ordersSql(orders: string) {
  return `online AS (
SELECT DATE(order_processed_at_local_datetime) AS order_date, purchases.order_key IS NOT NULL AS tracked
FROM ${orders} LEFT JOIN purchases ON purchases.order_key = sm_order_key
WHERE sm_store_id = @store_id AND ${orderPeriods.dateTimeRows("order_processed_at_local_datetime")} AND ${ONLINE_DTC_ORDER_SQL}
), order_totals AS (
SELECT 'total' AS kind, ${periodCounts(orderPeriods, "TRUE", "orders")},
 ${periodCounts(orderPeriods, "tracked", "tracked_orders")}
FROM online
)`;
}

/** The per-group measures: compared headline counts, then the selected period's reasons and dimensions. */
function measures() {
  const selected = purchasePeriods.selected;
  const reasons = UNCREDITED_REASONS.map(({ value }) => `COUNTIF((${selected}) AND reason = '${value}') AS ${value}`);
  const dimensions = MTA_DIMENSIONS.flatMap(({ value }) => [
    `COUNTIF((${selected}) AND by_${value}) AS ${value}_purchases`,
    `SUM(IF((${selected}) AND by_${value}, revenue, NULL)) AS ${value}_revenue`,
  ]);
  return [
    periodCounts(purchasePeriods, "TRUE", "purchases"),
    periodCounts(purchasePeriods, "reason = 'creditable'", "creditable"),
    periodCounts(purchasePeriods, "reason != 'purchase_only'", "multi_touch"),
    purchasePeriods.sum("revenue", "revenue"),
    ...reasons,
    ...dimensions,
    purchasePeriods.latestDates,
  ].join(",\n ");
}

/**
 * Attribution health in one scan: a total row with every compared measure, a row per tracking source
 * and a row per source and selected day. Order counts join the total row only.
 */
export function healthSql(journeys: string, orders: string) {
  const orderColumns = HEALTH_PERIOD_COUNTS.filter((name) => name.endsWith("orders")).flatMap((name) => [
    name,
    `previous_${name}`,
    `second_${name}`,
  ]);
  return `WITH ${purchasesSql(journeys)}, ${ordersSql(orders)}, grouped AS (
SELECT CASE WHEN GROUPING(source_system) = 1 THEN 'total' WHEN GROUPING(purchase_date) = 1 THEN 'source' ELSE 'day' END AS kind,
 IF(GROUPING(purchase_date) = 0, purchase_date, NULL) AS day, source_system,
 ${measures()}
FROM purchases GROUP BY GROUPING SETS ((), (source_system), (purchase_date, source_system))
)
SELECT grouped.*, ${orderColumns.map((column) => `order_totals.${column}`).join(", ")}
FROM grouped LEFT JOIN order_totals USING (kind)
WHERE kind != 'day' OR day BETWEEN @start_date AND @end_date
ORDER BY kind, day, purchases DESC, source_system`;
}

/**
 * Online DTC ad spend by waterfall level. A row counts as credited when its first-touch, linear or
 * last-touch conversions, summed over the dates per ad or lowest id, are above zero.
 */
export function spendSql(ads: string) {
  return `WITH placements AS (
SELECT waterfall_level, SUM(ad_spend) AS spend,
 IFNULL(SUM(sm_first_touch_conversions), 0) > 0 OR IFNULL(SUM(sm_linear_conversions), 0) > 0
  OR IFNULL(SUM(sm_last_touch_conversions), 0) > 0 AS credited
FROM ${ads}
WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to AND sm_channel = 'online_dtc'
GROUP BY source_system, waterfall_level, ad_campaign_id, ad_group_id, ad_id
)
SELECT waterfall_level, SUM(spend) AS spend, SUM(IF(credited, spend, NULL)) AS credited_spend
FROM placements GROUP BY waterfall_level ORDER BY spend DESC NULLS LAST, waterfall_level`;
}
