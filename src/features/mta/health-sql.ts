/*
 * Attribution health's statements. Table names come from warehouse.table(); the store, dates and
 * comparison periods are bound parameters (periodParams), never text.
 */
import { EXAMPLES } from "./evidence";
import { orderDetails, segmentSql, RENEWAL } from "./order-scope";
import { AD_PLATFORM_SQL, NO_CHANNEL_SQL } from "@/lib/data/channel-sql";
import { periodSql } from "@/lib/data/period-sql";
import { MAX_TAGS_PER_REASON, UNCREDITED_REASONS } from "./health-rows";
import { MTA_DIMENSIONS } from "./rows";

const orderPeriods = periodSql("order_date");
const PERIODS = [
  ["", "selected"],
  ["previous_", "compared"],
  ["second_", "second"],
] as const;

/** A UTM value as a tag: trimmed and lower-cased, with empty and `(not set)` read as no value. */
const tagValue = (column: string) => `NULLIF(NULLIF(LOWER(TRIM(${column})), ''), '(not set)')`;

/** In-scope orders meeting `condition`, counted in each period as `name`, `previous_name` and `second_name`. */
function periodCounts(condition: string, name: string) {
  return PERIODS.map(
    ([prefix, window]) => `COUNTIF((${orderPeriods[window]}) AND in_scope AND ${condition}) AS ${prefix}${name}`,
  ).join(",\n ");
}

/**
 * One row per touch with what the reasons read: whether it is the purchase, its channel and whether that
 * channel is a valid touch, and its tags. A touch is `unmatched` when no channel rule matched it, (other),
 * though it carries a UTM source or medium or a referrer; `excluded` when it has a channel the models leave
 * out, such as brand search.
 */
function touchesSql(journeys: string) {
  return `touches AS (
SELECT purchase_sm_order_key AS order_key, IFNULL(sm_event_name = 'purchase', FALSE) AS is_purchase,
 source_system, sm_is_purchase_attributable_by,
 IFNULL(is_valid_touch.marketing_channel_all, FALSE) AS channel_touch, dimension_value.marketing_channel AS channel,
 ${tagValue("attribution_metadata.event_utm_source")} AS utm_source,
 ${tagValue("attribution_metadata.event_utm_medium")} AS utm_medium,
 ${tagValue("attribution_metadata.event_referrer_domain")} AS referrer,
 TRIM(attribution_metadata.event_utm_source) AS raw_source, TRIM(attribution_metadata.event_utm_medium) AS raw_medium,
 TRIM(attribution_metadata.event_referrer_domain) AS raw_referrer
FROM ${journeys}
WHERE sm_store_id = @store_id AND ${orderPeriods.dateTimeRows("purchase_local_datetime")}
), tagged_touches AS (
SELECT *, IFNULL(channel = '(other)' AND COALESCE(utm_source, utm_medium, referrer) IS NOT NULL, FALSE) AS unmatched,
 IFNULL(channel NOT IN ${NO_CHANNEL_SQL}, FALSE) AND NOT channel_touch AS excluded
FROM touches
)`;
}

/**
 * One row per tracked purchase: its tracking source, what each dimension can attribute, whether it
 * has a visit before the purchase, and why it cannot be credited to a channel when it cannot. The
 * reasons apply in UNCREDITED_REASONS order, so every purchase has one.
 */
function purchasesSql() {
  const attributable = MTA_DIMENSIONS.map(
    ({ value, plural }) =>
      `IFNULL(LOGICAL_OR(is_purchase AND sm_is_purchase_attributable_by.${plural}), FALSE) AS by_${value}`,
  );
  return `purchases AS (
SELECT order_key, MAX(IF(is_purchase, source_system, NULL)) AS source_system,
 ${attributable.join(",\n ")},
 MIN(IF(NOT is_purchase AND unmatched,
     IF(utm_source IS NULL AND utm_medium IS NULL, CONCAT('Referrer ', referrer),
       CONCAT(IFNULL(utm_source, '(none)'), ' / ', IFNULL(utm_medium, '(none)'))), NULL)) AS unmatched_visit,
   MIN(IF(NOT is_purchase AND excluded, channel, NULL)) AS excluded_visit,
 COUNTIF(NOT is_purchase) > 0 AS visited,
 CASE WHEN IFNULL(LOGICAL_OR(is_purchase AND sm_is_purchase_attributable_by.marketing_channels), FALSE) THEN 'creditable'
  WHEN COUNTIF(NOT is_purchase) = 0 THEN 'purchase_only'
  WHEN LOGICAL_OR(NOT is_purchase AND channel_touch) THEN 'email_sms_only'
  WHEN LOGICAL_OR(NOT is_purchase AND unmatched) THEN 'unmatched_tags'
  WHEN LOGICAL_OR(NOT is_purchase AND excluded) THEN 'excluded_channel'
  ELSE 'untagged' END AS reason
FROM tagged_touches WHERE order_key IS NOT NULL
GROUP BY order_key HAVING COUNTIF(is_purchase) > 0
)`;
}

/**
 * Valid Online DTC orders by processed date, each with its tracked purchase when there is one. Revenue is
 * the order's net revenue, so an untracked order counts too. A renewal is a repeat order that is a recurring
 * subscription order, as Order journeys' Repeat recurring; an order missing either field is not one.
 * `in_scope` leaves renewals out unless @include_renewals.
 */
function ordersSql(orders: string) {
  return `scoped AS (
SELECT DATE(o.order_processed_at_local_datetime) AS order_date, ${orderDetails},
 ${RENEWAL} AS renewal, o.sm_order_landing_page AS landing, o.sm_order_referrer_domain AS referrer,
 p.order_key IS NOT NULL AS tracked, p.source_system,
 ${MTA_DIMENSIONS.map(({ value }) => `IFNULL(p.by_${value}, FALSE) AS by_${value}`).join(", ")},
 CASE p.reason WHEN 'unmatched_tags' THEN p.unmatched_visit WHEN 'excluded_channel' THEN p.excluded_visit END AS visit,
 IFNULL(p.visited, FALSE) AS visited, IFNULL(p.reason, 'not_tracked') AS reason
FROM ${orders} AS o LEFT JOIN purchases AS p ON p.order_key = o.sm_order_key
WHERE o.sm_store_id = @store_id AND ${orderPeriods.dateTimeRows("o.order_processed_at_local_datetime")} AND ${segmentSql}
), orders AS (
SELECT *, @include_renewals OR NOT renewal AS in_scope FROM scoped
)`;
}

/** The order population every Health statement reads, through the `orders` CTE. */
export function healthOrdersSql(journeys: string, orders: string) {
  return `${touchesSql(journeys)}, ${purchasesSql()}, ${ordersSql(orders)}`;
}

/**
 * The per-group measures: compared headline counts, then the selected period's reasons and dimensions, then how
 * far each period's orders and tracked orders reach (tracking that stopped must not hide order revenue's change).
 */
function measures() {
  const selected = `(${orderPeriods.selected}) AND in_scope`;
  const reasons = UNCREDITED_REASONS.flatMap(({ value }) => [
    `COUNTIF(${selected} AND reason = '${value}') AS ${value}`,
    `SUM(IF(${selected} AND reason = '${value}', revenue, NULL)) AS ${value}_revenue`,
  ]);
  const dimensions = MTA_DIMENSIONS.flatMap(({ value }) => [
    `COUNTIF(${selected} AND by_${value}) AS ${value}_orders`,
    `SUM(IF(${selected} AND by_${value}, revenue, NULL)) AS ${value}_revenue`,
  ]);
  const revenue = PERIODS.map(
    ([prefix, window]) => `SUM(IF((${orderPeriods[window]}) AND in_scope, revenue, NULL)) AS ${prefix}revenue`,
  );
  return [
    periodCounts("TRUE", "orders"),
    periodCounts("tracked", "tracked_orders"),
    periodCounts("reason = 'creditable'", "creditable"),
    periodCounts("visited", "visited"),
    PERIODS.map(([prefix, window]) => `COUNTIF((${orderPeriods[window]}) AND renewal) AS ${prefix}renewal_orders`).join(
      ",\n ",
    ),
    ...revenue,
    ...reasons,
    ...dimensions,
    orderPeriods.latestDates,
    PERIODS.map(
      ([prefix, window]) =>
        `MAX(IF((${orderPeriods[window]}) AND tracked, order_date, NULL)) AS ${prefix}tracked_latest_date`,
    ).join(",\n "),
  ].join(",\n ");
}

/**
 * Attribution health in one scan of valid Online DTC orders: a total row with every compared measure,
 * then a row per tracking source and a row per source and selected day, over tracked orders only. A
 * tracked purchase with no tracking source is grouped as (none), so untracked orders stay out of them.
 */
export function healthSql(journeys: string, orders: string) {
  return `WITH ${healthOrdersSql(journeys, orders)}, keyed AS (
SELECT *, IF(tracked, IFNULL(source_system, '(none)'), NULL) AS source_key FROM orders
), grouped AS (
SELECT CASE WHEN GROUPING(source_key) = 1 THEN 'total' WHEN GROUPING(order_date) = 1 THEN 'source' ELSE 'day' END AS kind,
 IF(GROUPING(order_date) = 0, order_date, NULL) AS day, source_key AS source_system,
 ${measures()}
FROM keyed GROUP BY GROUPING SETS ((), (source_key), (order_date, source_key))
)
SELECT * FROM grouped
WHERE kind = 'total' OR (source_system IS NOT NULL AND orders > 0 AND (kind != 'day' OR day BETWEEN @start_date AND @end_date))
ORDER BY kind, day, orders DESC, source_system`;
}

/**
 * The tags behind the selected period's in-scope orders of each tagged reason: the touches that put the order
 * there (unmatched ones for unmatched_tags, excluded ones for excluded_channel), one row per distinct tag with
 * its distinct orders and their revenue. The referrer is the tag only when the touch had no UTM. Each reason
 * keeps its MAX_TAGS_PER_REASON + 1 largest, so a longer list shows as one; `tags` counts them all.
 */
export function tagsSql(journeys: string, orders: string) {
  return `WITH ${healthOrdersSql(journeys, orders)}, order_tags AS (
SELECT o.reason, o.order_key, ANY_VALUE(o.revenue) AS order_revenue, t.channel, t.utm_source AS key_source,
 t.utm_medium AS key_medium, IF(COALESCE(t.utm_source, t.utm_medium) IS NULL, t.referrer, NULL) AS key_referrer,
 -- The spelling as recorded, for showing and copying; across orders the most frequent one is kept below.
 MIN(t.raw_source) AS raw_source, MIN(t.raw_medium) AS raw_medium, MIN(t.raw_referrer) AS raw_referrer
FROM orders AS o JOIN tagged_touches AS t ON t.order_key = o.order_key AND NOT t.is_purchase
WHERE (${orderPeriods.selected}) AND o.in_scope
 AND ((o.reason = 'unmatched_tags' AND t.unmatched) OR (o.reason = 'excluded_channel' AND t.excluded))
GROUP BY o.reason, o.order_key, t.channel, key_source, key_medium, key_referrer
)
SELECT reason, channel,
 IF(key_source IS NULL, NULL, APPROX_TOP_COUNT(raw_source, 1)[SAFE_OFFSET(0)].value) AS utm_source,
 IF(key_medium IS NULL, NULL, APPROX_TOP_COUNT(raw_medium, 1)[SAFE_OFFSET(0)].value) AS utm_medium,
 IF(key_referrer IS NULL, NULL, APPROX_TOP_COUNT(raw_referrer, 1)[SAFE_OFFSET(0)].value) AS referrer,
 COUNT(*) AS orders, SUM(order_revenue) AS revenue, COUNT(*) OVER (PARTITION BY reason) AS tags
FROM order_tags GROUP BY reason, channel, key_source, key_medium, key_referrer
QUALIFY ROW_NUMBER() OVER (
 PARTITION BY reason ORDER BY orders DESC, revenue DESC, channel, key_source, key_medium, key_referrer
) <= ${MAX_TAGS_PER_REASON + 1}
ORDER BY reason, orders DESC, revenue DESC, channel, utm_source, utm_medium, referrer`;
}

/**
 * Online DTC ad spend by waterfall level. Spend counts as credited when the first-touch, linear or last-touch
 * conversions of its ad, or of its ad group or campaign when reported above the ad, are above zero over the
 * dates. Grouped by that one id: a day with credit and no spend carries no parent ids.
 */
export function spendSql(ads: string) {
  return `WITH placements AS (
SELECT waterfall_level, SUM(ad_spend) AS spend,
 IFNULL(SUM(sm_first_touch_conversions), 0) > 0 OR IFNULL(SUM(sm_linear_conversions), 0) > 0
  OR IFNULL(SUM(sm_last_touch_conversions), 0) > 0 AS credited
FROM ${ads}
WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to AND sm_channel = 'online_dtc'
GROUP BY ${AD_PLATFORM_SQL}, waterfall_level, COALESCE(ad_id, ad_group_id, ad_campaign_id)
)
SELECT waterfall_level, SUM(spend) AS spend, SUM(IF(credited, spend, NULL)) AS credited_spend
FROM placements GROUP BY waterfall_level ORDER BY spend DESC NULLS LAST, waterfall_level`;
}

export function examplesSql(journeys: string, orders: string) {
  return `WITH ${healthOrdersSql(journeys, orders)}
 SELECT order_key, order_name, processed, revenue, source_system, pair, campaign, landing, referrer, visit FROM orders
 WHERE in_scope AND reason=@reason ORDER BY processed DESC,order_key LIMIT ${EXAMPLES}`;
}
