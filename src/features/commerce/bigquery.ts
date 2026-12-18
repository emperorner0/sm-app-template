import "server-only";
import { journeySql, paidAttributionSql } from "./attribution-sql";
import { requireViewer } from "@/lib/auth/require-viewer";
import { experimentalDataset } from "@/lib/data/catalog.server";
import { orderSearchSql } from "@/lib/data/order-search-sql";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { rangeLength, type ReportFilters } from "@/lib/filters";
import type { QueryParameter } from "@/lib/data/bigquery-rest.server";
import { LIST_ROWS, modules, TARGET_HOURS, type CommerceModule, type CommerceRows } from "./modules";
import {
  AGE_BANDS,
  AGE_UNKNOWN,
  NO_VALUE,
  NO_WORKLIST_FILTERS,
  type Worklist,
  type WorklistFilters,
  type WorklistOption,
  type WorklistRoster,
} from "./worklist-filters";

// Preserve an open record with an unknown age when its source timestamp is missing or in the future.
function ageHours(createdAt: string) {
  return `IF(${createdAt} <= CURRENT_TIMESTAMP(), TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), ${createdAt}, HOUR), NULL)`;
}
const ageBand = `CASE WHEN age_hours IS NULL THEN '${AGE_UNKNOWN.label}' ${AGE_BANDS.map((band) =>
  band.below === null ? `ELSE '${band.label}'` : `WHEN age_hours < ${band.below} THEN '${band.label}'`,
).join(" ")} END`;
function queueAgeBands(table: string, queue: "fulfillment" | "customer-service") {
  const shipping = queue === "fulfillment";
  const createdAt = shipping ? "order_created_at" : "ticket_created_at";
  const fields = shipping
    ? "fulfillable_quantity, order_fulfillment_status, orders_synced_at"
    : "ticket_assignee_team_name";
  return `WITH queue AS (
  SELECT ${ageHours(createdAt)} AS age_hours, ${fields} FROM ${table} WHERE sm_store_id = @store_id AND ${shipping ? openOrder : openTicket}
)
SELECT ${ageBand} AS age_band,
  COUNT(*) AS queue_records, SUM(COUNT(*)) OVER () AS backlog_total${shipping ? `, ${syncedUtc("MAX(MAX(orders_synced_at))")}` : ""},
  MAX(MAX(age_hours)) OVER () AS oldest_hours,
  ${
    shipping
      ? "SUM(SUM(fulfillable_quantity)) OVER () AS known_units, SUM(COUNTIF(order_fulfillment_status='partial')) OVER () AS partial_orders"
      : "SUM(COUNTIF(NULLIF(TRIM(ticket_assignee_team_name), '') IS NULL)) OVER () AS unassigned_tickets"
  }
FROM queue
GROUP BY age_band ORDER BY MIN(age_hours) NULLS LAST`;
}
// The fulfillment table is clustered by status, so the open orders are read alone.
const openOrder =
  "order_fulfillment_status IN ('unfulfilled', 'partial') AND (fulfillable_quantity > 0 OR fulfillable_quantity IS NULL)";
// Every record of a store carries the store's latest order sync, so the open orders hold it.
const syncedUtc = (latest: string) => `CAST(${latest} OVER () AS STRING) AS synced_utc`;
// Spam is never support work: no ticket section counts it.
const notSpam = "NOT COALESCE(is_ticket_spam, FALSE)";
const openTicket = `LOWER(ticket_status) = 'open' AND ${notSpam}`;
const closedTicket = "LOWER(ticket_status) = 'closed' AND ticket_closed_at IS NOT NULL";
/**
 * History tables are partitioned by a UTC time (creation, or an order's processing). A local date is within a
 * day of the UTC one, so these bounds keep every record whose time falls on the period's days widened by
 * `before` and `after` days, and let the warehouse skip other months. The Metabase template's local_day_cover
 * widens its Date filter the same way.
 */
const utcSince = (column: string, before = 1) => `${column} >= TIMESTAMP_SUB(TIMESTAMP(@from), INTERVAL ${before} DAY)`;
const utcNear = (column: string, before = 1, after = 1) =>
  `${utcSince(column, before)} AND ${column} < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL ${after + 1} DAY)`;
// A closed ticket without a close time has no close date, so closed-ticket sections say how many were created in the period.
function supportTickets(table: string) {
  return `tickets AS (
 SELECT * FROM ${table} WHERE sm_store_id = @store_id AND ${notSpam}
), close_gaps AS (
 SELECT COUNTIF(LOWER(ticket_status) = 'closed' AND ticket_closed_at IS NULL) AS closed_without_close_time
 FROM tickets WHERE DATE(ticket_created_at_local_datetime) BETWEEN @from AND @to
)`;
}
/**
 * A median of durations, some still running. A record that has not finished counts at its age so far,
 * measured to the latest time the records it reads show rather than the clock, so a cached result
 * stays true. A running record can only grow, so while any runs the median is a lower bound: it can
 * rise as they finish, never fall. Leaving them out instead would drop the slowest records.
 */
function runningMedian(hours: string) {
  return `ROUND(APPROX_QUANTILES(${hours},100)[SAFE_OFFSET(50)],1)`;
}
/**
 * The latest time the store's records show, which runningMedian() ages run to: the latest of `start` and
 * `others` on any row. A time after the store's today is bad data and is skipped, column by column, so it
 * never ages every record and never hides the rest of its row. Today is a parameter, part of the cache key,
 * rather than a clock read.
 */
function observedUntil(start: string, ...others: string[]) {
  const seen = (column: string) => `${column} < TIMESTAMP(DATE_ADD(@today, INTERVAL 1 DAY), @zone)`;
  const latest = [start, ...others.map((column) => `IF(${seen(column)}, ${column}, ${start})`)].join(", ");
  return `MAX(IF(${seen(start)}, GREATEST(${latest}), NULL)) OVER ()`;
}
/**
 * The percentage of records that finished within `target` hours, out of those whose target has passed by
 * observedUntil(). Each counted record's outcome is final, so unlike runningMedian() the share does not
 * move as records finish. A record started less than `target` hours before the cutoff is left out, finished
 * or not: counting its fast neighbours alone would overstate the share. So is any record without `hours`,
 * which runningMedian() leaves out. Compare the exact finish time, since the duration drops fractional units.
 */
function shareWithin(target: number, start: string, hours: string, finish: string) {
  const due = `${start} <= TIMESTAMP_SUB(observed_until, INTERVAL ${target} HOUR)`;
  return `ROUND(100 * SAFE_DIVIDE(COUNTIF(${due} AND ${finish} BETWEEN ${start} AND TIMESTAMP_ADD(${start}, INTERVAL ${target} HOUR)), COUNTIF(${due} AND ${hours} IS NOT NULL)), 1)`;
}
/** Hours a still-running record has run, from `start` to observedUntil(); none for one that starts after it. */
function hoursSoFar(start: string, unit: "SECOND" | "MINUTE") {
  return `IF(${start} <= observed_until, TIMESTAMP_DIFF(observed_until, ${start}, ${unit}) / ${unit === "SECOND" ? 3600 : 60}, NULL)`;
}
// A rollup keeps a real channel of the same name apart: the rollup's group key is NULL, never a channel.
const allOtherChannels = "'All other channels'";
// Subscription dates use the producer's business calendar. Older deliveries can have an invalid zone.
const coverStart = "DATE_SUB(CURRENT_DATE(@zone), INTERVAL 28 DAY)";
const stockBeforeSales = `DATE(inventory_snapshot_at, @zone) < ${coverStart}`;
const subscriptionToday = "COALESCE(SAFE.DATE(CURRENT_TIMESTAMP(), reporting_timezone), CURRENT_DATE(@zone))";
/**
 * The last day a cached cohort section counts: the store's yesterday, the last day that has ended in its
 * time zone. A subscription calendar runs at most a day behind the store's, so its today is never before
 * this day, and a cohort window still open there is never counted, at the cost of counting a day late
 * some hours. As a parameter, the day is part of the cache key instead of a clock read.
 */
const observedDay = "DATE_SUB(@today, INTERVAL 1 DAY)";
// A variant reads as its title, then its SKU; the warehouse key shows only when neither exists.
/** A list section reads one row past what it shows, so the warehouse can say the list is partial. */
const listLimit = `LIMIT ${LIST_ROWS + 1}`;
const variantLabel = "COALESCE(MAX(NULLIF(TRIM(product_variant_title), '')), MAX(NULLIF(TRIM(sku), '')))";

// Blank text is no value, so a filter and its options treat it like NULL.
const text = (column: string) => `NULLIF(TRIM(${column}), '')`;
/** A filter on one text column: its value, or NO_VALUE for records without one. */
function valueClause(column: string, name: string, value: string | null, params: QueryParameter[]) {
  if (value === null) return [];
  if (value === NO_VALUE) return [`${text(column)} IS NULL`];
  params.push({ name, type: "STRING", value });
  return [`${text(column)} = @${name}`];
}
/**
 * The applied worklist filters as SQL over the open records (with `age_hours`) and their
 * parameters. Values are bound, never interpolated; only the filters in use appear.
 */
function worklistWhere(worklist: Worklist, filters: WorklistFilters) {
  const params: QueryParameter[] = [];
  const clauses: string[] = [];
  const search = filters.search;
  if (search !== null) params.push({ name: "search", type: "STRING", value: search });
  if (worklist === "fulfillment" && filters.status) {
    params.push({ name: "status", type: "STRING", value: filters.status });
    clauses.push("order_fulfillment_status = @status");
  }
  if (worklist !== "inventory") {
    const band = AGE_BANDS.find((candidate) => candidate.key === filters.age);
    if (filters.age === AGE_UNKNOWN.key) clauses.push("age_hours IS NULL");
    else if (band) {
      params.push({ name: "age_from", type: "INT64", value: band.from });
      clauses.push("age_hours >= @age_from");
      if (band.below !== null) {
        params.push({ name: "age_below", type: "INT64", value: band.below });
        clauses.push("age_hours < @age_below");
      }
    }
  }
  if (worklist === "fulfillment") {
    // The Orders search, over the columns this relation has (it carries no separate order number).
    if (search !== null) clauses.push(orderSearchSql(["order_id"]));
  } else if (worklist === "customer-service") {
    clauses.push(
      ...valueClause("ticket_priority", "priority", filters.priority, params),
      ...valueClause("ticket_assignee_team_name", "team", filters.team, params),
      ...valueClause("ticket_communication_channel", "channel", filters.channel, params),
    );
    if (search !== null) clauses.push("(ticket_id = @search OR STRPOS(LOWER(ticket_subject), LOWER(@search)) > 0)");
  } else {
    clauses.push(...valueClause("inventory_location_name", "location", filters.location, params));
    if (filters.sku !== null) {
      params.push({ name: "sku", type: "STRING", value: filters.sku });
      // Production stores SKUs trimmed and lowercased, and legacy or demo copies can keep
      // raw store casing, so normalize both sides.
      clauses.push("LOWER(TRIM(sku)) = LOWER(TRIM(@sku))");
    }
    if (search !== null)
      clauses.push(`(STRPOS(LOWER(sku), LOWER(@search)) > 0 OR STRPOS(LOWER(product_title), LOWER(@search)) > 0
   OR STRPOS(LOWER(product_variant_title), LOWER(@search)) > 0)`);
  }
  return { sql: clauses.map((clause) => "\n AND " + clause).join(""), params };
}

function eligibleInventoryOf(positions: string) {
  return `WITH positions AS (
  SELECT *, COUNTIF(inventory_location_type != 'unknown') OVER (PARTITION BY sm_store_id, source_system) AS classified_positions
  FROM ${positions} WHERE sm_store_id = @store_id
)
SELECT *
FROM positions
WHERE IF(classified_positions > 0, is_inventory_default_total_eligible, is_inventory_quantity_eligible)`;
}

export async function queryCommerceRows(
  module: CommerceModule,
  filters: ReportFilters,
  timeZone: string,
  today: string,
  worklistFilters?: WorklistFilters,
): Promise<CommerceRows> {
  const access = await requireViewer({ live: true, storeId: filters.storeId });
  const report = modules[module];
  // An experimental model reads the one dataset the data dictionary documents it in; none documented is not published.
  const dataset =
    "dataset" in report ? await experimentalDataset(access.warehouse, filters.storeId, report.table) : undefined;
  if (dataset === null)
    throw new WarehouseError("not_found", {
      relation: report.table,
      title: `${report.heading} is not published`,
      remedy:
        "The data dictionary does not document one dataset for this model, so it is not published for this account. Ask your SourceMedium admin to check its delivery.",
    });
  const table = access.warehouse.table(report.table, dataset);
  const eligibleInventory = eligibleInventoryOf(access.warehouse.table("obt_inventory_positions"));
  const worklist =
    module === "fulfillment" || module === "customer-service" || module === "inventory"
      ? worklistWhere(module, worklistFilters ?? NO_WORKLIST_FILTERS)
      : { sql: "", params: [] };
  const statements = {
    journeys: journeySql(
      table,
      access.warehouse.table("obt_orders"),
      access.warehouse.table("fct_order_attribution_signals"),
    ),
    "paid-attribution": paidAttributionSql(table),
    "subscriber-movement": `SELECT date AS day, SUM(subscribers_active) AS active_people, SUM(subscribers_first_time) AS first_time_people,
  SUM(subscribers_returning) AS returning_people, SUM(churn_active) AS active_losses, SUM(churn_passive) AS passive_losses
FROM ${access.warehouse.table("rpt_subscriptions_performance_daily")} WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to GROUP BY day ORDER BY day DESC`,
    "subscriber-cohorts": `SELECT cohort_month AS signup_month, SUM(IF(months_since_signup=0, cohort_size, NULL)) AS people,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=1, retained_subscribers, NULL)), SUM(IF(months_since_signup=1, cohort_size, NULL))), 1) AS month_1,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=2, retained_subscribers, NULL)), SUM(IF(months_since_signup=2, cohort_size, NULL))), 1) AS month_2,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=3, retained_subscribers, NULL)), SUM(IF(months_since_signup=3, cohort_size, NULL))), 1) AS month_3,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=6, retained_subscribers, NULL)), SUM(IF(months_since_signup=6, cohort_size, NULL))), 1) AS month_6,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=12, retained_subscribers, NULL)), SUM(IF(months_since_signup=12, cohort_size, NULL))), 1) AS month_12
FROM ${access.warehouse.table("rpt_subscription_signup_cohort_retention")} WHERE sm_store_id = @store_id
 AND cohort_month >= DATE_SUB(DATE_TRUNC(${observedDay}, MONTH), INTERVAL 18 MONTH)
 AND DATE_ADD(cohort_month, INTERVAL months_since_signup MONTH) < DATE_TRUNC(${observedDay}, MONTH)
GROUP BY signup_month ORDER BY signup_month DESC`,
    // Subscriptions carry no variant title, so the variant reads as its SKU, then its ID.
    "cancel-reasons": `SELECT COALESCE(NULLIF(TRIM(cancellation_reason), ''), 'Reason unknown') AS reason, COALESCE(product_title,'Unknown') AS product,
 COALESCE(NULLIF(TRIM(sku), ''), CAST(variant_id AS STRING), 'Unknown') AS variant,
 COALESCE(CONCAT(CAST(order_interval_frequency AS STRING), ' ',order_interval_unit),'Unknown') AS cadence, COUNT(*) AS ended
FROM ${access.warehouse.table("obt_subscriptions")} WHERE sm_store_id = @store_id AND subscription_cancelled_date BETWEEN @from AND @to AND subscription_cancelled_date IS NOT NULL GROUP BY reason,product,variant,cadence
ORDER BY ended DESC, reason, product, variant, cadence ${listLimit}`,
    // Totals add every subscription with a known run rate; the unknown count names the rest.
    "mrr-exposure": `SELECT subscription_currency_code AS currency, platform,
 COALESCE(SUM(IF(is_active AND NOT is_bundle_component, subscription_mrr, NULL)), 0) AS monthly_run_rate,
 IF(LOWER(platform) IN ('recharge','skio'),
    COALESCE(SUM(IF(is_dunning AND NOT is_active AND NOT is_bundle_component,subscription_mrr,NULL)), 0), NULL) AS at_risk_mrr,
 IF(LOWER(platform) IN ('recharge','skio'),
    COALESCE(SUM(IF(is_dunning AND is_active AND NOT is_bundle_component,subscription_mrr,NULL)), 0), NULL) AS active_recovery_mrr,
 COUNTIF((is_active OR is_dunning) AND NOT is_bundle_component AND subscription_mrr IS NULL) AS unknown_mrr_subscriptions,
 COUNTIF(is_bundle_component AND (is_active OR is_dunning)) AS excluded_bundles
FROM ${access.warehouse.table("dim_subscriptions")} WHERE sm_store_id = @store_id AND subscription_currency_code IS NOT NULL GROUP BY currency, platform ORDER BY monthly_run_rate DESC, currency, platform`,
    collections: `SELECT charge_currency_code AS currency, charge_sequence AS billing_type, COUNTIF(charge_net_amount > 0) AS settlements, SUM(charge_net_amount) AS collected
FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND charge_process_date BETWEEN @from AND @to AND is_settled_charge AND charge_currency_code IS NOT NULL
GROUP BY currency,billing_type ORDER BY currency,billing_type`,
    // Each state lists its own 50 and totals every charge in that state, per currency, before the limit.
    "billing-queue": `WITH charges AS (
 SELECT CASE WHEN is_failed THEN IF(charge_retry_at >= CURRENT_TIMESTAMP() OR charge_scheduled_date >= DATE_SUB(${subscriptionToday}, INTERVAL 29 DAY), 'Failed', NULL)
   WHEN LOWER(charge_status) = 'queued' AND charge_scheduled_date BETWEEN ${subscriptionToday} AND DATE_ADD(${subscriptionToday}, INTERVAL 29 DAY) THEN 'Scheduled' END AS billing_state,
  charge_id, charge_scheduled_date, charge_currency_code, charge_amount, charge_error_type, charge_retry_at
 FROM ${table} WHERE sm_store_id = @store_id
), states AS (
 SELECT *, COUNT(*) OVER (PARTITION BY billing_state) AS state_charges,
  IF(billing_state = 'Failed', ROW_NUMBER() OVER (PARTITION BY billing_state ORDER BY charge_scheduled_date DESC NULLS LAST, charge_id),
     ROW_NUMBER() OVER (PARTITION BY billing_state ORDER BY charge_scheduled_date, charge_id)) AS state_rank
 FROM charges WHERE billing_state IS NOT NULL
), amounts AS (
 SELECT billing_state, STRING_AGG(CONCAT(COALESCE(charge_currency_code, ''), ':', CAST(amount_due AS STRING)), ';' ORDER BY charge_currency_code) AS state_amounts
 FROM (SELECT billing_state, charge_currency_code, SUM(charge_amount) AS amount_due FROM states GROUP BY billing_state, charge_currency_code)
 GROUP BY billing_state
)
SELECT billing_state, charge_id AS charge, charge_scheduled_date AS due, charge_currency_code AS currency, charge_amount AS amount_due,
 charge_error_type AS failure, CAST(charge_retry_at AS STRING) AS retry, state_charges, state_amounts
FROM states LEFT JOIN amounts USING (billing_state) WHERE state_rank <= 50
ORDER BY billing_state, state_rank`,
    // A renewal is a paid recurring charge on a later day than the first paid charge.
    "first-renewal": `WITH paid AS (
 SELECT sm_store_id, subscriber_id, charge_sequence, charge_process_date AS paid_day,
 ROW_NUMBER() OVER(PARTITION BY sm_store_id,subscriber_id ORDER BY charge_processed_at,charge_id) AS seq
 FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND is_settled_charge AND charge_net_amount > 0 AND subscriber_id IS NOT NULL AND charge_processed_at IS NOT NULL AND charge_process_date IS NOT NULL
), firsts AS (
 SELECT sm_store_id, subscriber_id, paid_day FROM paid WHERE seq=1 AND DATE_ADD(LAST_DAY(paid_day),INTERVAL 90 DAY) < ${observedDay}
), outcome AS (
 SELECT f.sm_store_id,f.subscriber_id,f.paid_day, COUNTIF(LOWER(p.charge_sequence)='recurring')>0 AS renewed
 FROM firsts f LEFT JOIN paid p ON f.sm_store_id=p.sm_store_id AND f.subscriber_id=p.subscriber_id AND p.paid_day > f.paid_day AND p.paid_day <= DATE_ADD(f.paid_day, INTERVAL 90 DAY)
 GROUP BY f.sm_store_id,f.subscriber_id,f.paid_day
)
SELECT DATE_TRUNC(paid_day,MONTH) AS signup_month, COUNT(*) AS eligible_people, COUNTIF(renewed) AS renewed_people,
 ROUND(100*SAFE_DIVIDE(COUNTIF(renewed),COUNT(*)),1) AS renewal_pct FROM outcome GROUP BY signup_month ORDER BY signup_month DESC LIMIT 24`,
    "cohort-value": `WITH collected AS (SELECT sm_store_id,subscriber_id,charge_process_date,charge_currency_code,charge_net_amount FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND is_settled_charge AND charge_currency_code IS NOT NULL),
members AS (SELECT sm_store_id,subscriber_id,MIN(subscription_created_date) AS signup_day, DATE_TRUNC(MIN(subscription_created_date),MONTH) AS subscriber_cohort_month FROM ${access.warehouse.table("obt_subscriptions")}
 WHERE sm_store_id = @store_id AND subscriber_id IS NOT NULL AND LOWER(platform) = 'recharge' GROUP BY sm_store_id,subscriber_id HAVING DATE_ADD(LAST_DAY(MIN(subscription_created_date)), INTERVAL 90 DAY)<${observedDay}),
sizes AS (SELECT sm_store_id,subscriber_cohort_month,COUNT(*) AS people FROM members GROUP BY 1,2)
SELECT m.subscriber_cohort_month AS signup_month,c.charge_currency_code AS currency, s.people,
 ROUND(SAFE_DIVIDE(SUM(c.charge_net_amount),s.people),2) AS value_per_person
FROM collected c JOIN members m USING(sm_store_id,subscriber_id) JOIN sizes s USING(sm_store_id,subscriber_cohort_month)
WHERE c.charge_process_date BETWEEN m.signup_day AND DATE_ADD(m.signup_day,INTERVAL 89 DAY)
GROUP BY m.sm_store_id,signup_month,currency,s.people ORDER BY signup_month DESC,currency ${listLimit}`,
    // Cover divides a variant's stock by sales through the sources that hold that stock; other sources' units show beside it.
    "stock-cover": `WITH eligible AS (${eligibleInventory}),
stock AS (SELECT sm_store_id,sm_product_variant_key,MAX(product_title) AS product,${variantLabel} AS variant_label,SUM(inventory_quantity_available) AS available_units,
 CASE WHEN COUNTIF(${stockBeforeSales}) = COUNT(*) THEN 'Before sales window'
      WHEN COUNTIF(${stockBeforeSales}) > 0 THEN 'Includes older stock records'
      WHEN COUNT(inventory_snapshot_at) < COUNT(*) THEN 'Date unknown'
      ELSE 'Since window start' END AS stock_timing
 FROM eligible WHERE sm_product_variant_key IS NOT NULL GROUP BY 1,2),
stock_sources AS (SELECT DISTINCT sm_store_id,sm_product_variant_key,source_system FROM eligible WHERE sm_product_variant_key IS NOT NULL),
sales AS (SELECT l.sm_store_id,l.sm_product_variant_key,SUM(IF(src.source_system IS NULL,0,l.order_line_quantity)) AS sold_units,
  SUM(IF(src.source_system IS NULL,l.order_line_quantity,0)) AS other_source_units
 FROM ${access.warehouse.table("obt_order_lines")} l JOIN stock USING(sm_store_id,sm_product_variant_key)
  LEFT JOIN stock_sources src ON src.sm_store_id=l.sm_store_id AND src.sm_product_variant_key=l.sm_product_variant_key AND src.source_system=l.source_system
 WHERE l.sm_store_id = @store_id AND l.is_order_sm_valid
  AND DATE(l.order_processed_at_local_datetime) BETWEEN ${coverStart} AND DATE_SUB(CURRENT_DATE(@zone), INTERVAL 1 DAY)
 GROUP BY 1,2)
SELECT product,COALESCE(variant_label,sm_product_variant_key) AS variant,available_units,COALESCE(sold_units,0) AS sold_units,
 COALESCE(other_source_units,0) AS other_source_units,
 ROUND(SAFE_DIVIDE(GREATEST(available_units, 0)*28,IF(sold_units>0,sold_units,NULL)),1) AS cover_days, stock_timing
FROM stock LEFT JOIN sales USING(sm_store_id,sm_product_variant_key) ORDER BY cover_days ASC NULLS LAST,product,sm_product_variant_key ${listLimit}`,
    "renewal-stock": `WITH upcoming AS (
 SELECT sm_store_id,subscription_id,platform,subscription_next_charge_scheduled_date,subscription_quantity
 FROM ${access.warehouse.table("dim_subscriptions")} WHERE sm_store_id = @store_id AND is_active AND subscription_quantity>0 AND subscription_next_charge_scheduled_date BETWEEN ${subscriptionToday} AND DATE_ADD(${subscriptionToday}, INTERVAL 29 DAY)
), demand AS (
 SELECT u.sm_store_id,s.sm_product_variant_key,COALESCE(s.product_title,'Unmatched subscription product') AS product,
 MAX(NULLIF(TRIM(s.sku), '')) AS sku, SUM(u.subscription_quantity) AS due_units, MIN(u.subscription_next_charge_scheduled_date) AS next_due
 FROM upcoming u LEFT JOIN (SELECT sm_store_id, subscription_id, platform, sm_product_variant_key, product_title, sku FROM ${access.warehouse.table("obt_subscriptions")} WHERE sm_store_id = @store_id) s USING(sm_store_id,platform,subscription_id)
 GROUP BY 1,2,3
), stock AS (
 SELECT sm_store_id,sm_product_variant_key,${variantLabel} AS variant_label,IF(COUNT(DISTINCT NULLIF(TRIM(sku), ''))=1,MAX(NULLIF(TRIM(sku), '')),NULL) AS stock_sku,SUM(inventory_quantity_available) AS available_units FROM (${eligibleInventory}) WHERE sm_product_variant_key IS NOT NULL GROUP BY 1,2
), variants AS (
 SELECT sm_store_id,sm_product_variant_key,MAX(product) AS product,MAX(sku) AS sku,SUM(due_units) AS due_units, MIN(next_due) AS next_due FROM demand AS d GROUP BY sm_store_id, sm_product_variant_key, IF(sm_product_variant_key IS NULL, d.product, NULL)
)
SELECT product,IF(sm_product_variant_key IS NULL,NULL,COALESCE(variant_label,sku,sm_product_variant_key)) AS variant,due_units,available_units,GREATEST(due_units-available_units,0) AS short_units,next_due,stock_sku
FROM variants LEFT JOIN stock USING(sm_store_id,sm_product_variant_key)
ORDER BY CASE WHEN due_units>available_units THEN 0 WHEN available_units IS NULL THEN 1 ELSE 2 END, short_units DESC,next_due,sm_product_variant_key ${listLimit}`,
    // The median and agent-handled count need a valid interval and a public agent message: auto-closes do not set the pace.
    "service-quality": `WITH ${supportTickets(table)}, closed AS (
 SELECT * FROM tickets WHERE ${closedTicket} AND DATE(ticket_closed_at_local_datetime) BETWEEN @from AND @to
), agent_replied AS (
 SELECT DISTINCT m.sm_ticket_key FROM ${access.warehouse.table("obt_customer_support_ticket_messages")} m
 JOIN closed c USING (sm_ticket_key)
 WHERE m.sm_store_id = @store_id AND m.is_message_from_agent AND m.is_message_public
 AND m.message_sent_at BETWEEN c.ticket_created_at AND c.ticket_closed_at
), resolved AS (
 SELECT c.*, a.sm_ticket_key IS NOT NULL AS is_agent_handled
 FROM closed c LEFT JOIN agent_replied a USING (sm_ticket_key)
)
SELECT source_system, COALESCE(ticket_assignee_team_name,'Unassigned') AS team, COALESCE(ticket_communication_channel,'Unknown') AS channel, COUNT(sm_ticket_key) AS closed_count,
 COUNTIF(is_agent_handled) AS agent_handled,
 ROUND(APPROX_QUANTILES(IF(is_agent_handled, TIMESTAMP_DIFF(ticket_closed_at,ticket_created_at,SECOND)/3600.0, NULL),100)[SAFE_OFFSET(50)],1) AS resolution_hours,
 ROUND(100 * SAFE_DIVIDE(COUNTIF(is_ticket_one_touch), COUNT(sm_ticket_key)), 1) AS single_message_pct,
 ROUND(AVG(SAFE_CAST(ticket_csat_score AS FLOAT64)),2) AS csat, COUNT(SAFE_CAST(ticket_csat_score AS FLOAT64)) AS responses,
 ROUND(100 * SAFE_DIVIDE(COUNT(SAFE_CAST(ticket_csat_score AS FLOAT64)), COUNT(sm_ticket_key)), 1) AS csat_response_rate,
 ANY_VALUE(close_gaps.closed_without_close_time) AS closed_without_close_time
FROM close_gaps LEFT JOIN resolved ON TRUE GROUP BY source_system,team,channel
HAVING COUNT(sm_ticket_key)>0 OR ANY_VALUE(close_gaps.closed_without_close_time)>0
ORDER BY closed_count DESC,source_system,team,channel ${listLimit}`,
    "closed-tickets": `WITH ${supportTickets(table)}
SELECT DATE(ticket_closed_at_local_datetime) AS day, COUNT(DISTINCT sm_ticket_key) AS closed_count, ANY_VALUE(close_gaps.closed_without_close_time) AS closed_without_close_time
FROM close_gaps LEFT JOIN tickets ON ${closedTicket} AND DATE(ticket_closed_at_local_datetime) BETWEEN @from AND @to
GROUP BY day HAVING COUNT(sm_ticket_key)>0 OR ANY_VALUE(close_gaps.closed_without_close_time)>0 ORDER BY day DESC`,
    // runningMedian() explains the rule. A ticket still waits for its first reply while it has none and
    // is not closed; a ticket closed without one has no reply time, so it leaves the median. The cutoff reads
    // tickets created since the day before the period, so older partitions are skipped; while a store still
    // receives tickets, they hold its latest activity. The Metabase template reads every ticket the store has.
    "first-reply": `WITH recent AS (
 SELECT sm_store_id,sm_ticket_key,source_system,ticket_created_at,ticket_created_at_local_datetime,ticket_communication_channel,ticket_status,is_ticket_from_agent,is_ticket_spam,
  ${observedUntil("ticket_created_at", "ticket_updated_at", "ticket_closed_at", "ticket_last_message_at")} AS observed_until
 FROM ${table} WHERE sm_store_id = @store_id AND ${utcSince("ticket_created_at")}
), opened AS (SELECT * FROM recent WHERE DATE(ticket_created_at_local_datetime) BETWEEN @from AND @to AND is_ticket_from_agent IS FALSE AND ${notSpam}),
replies AS (SELECT t.sm_store_id,t.sm_ticket_key,t.ticket_communication_channel,t.ticket_created_at,t.source_system,t.ticket_status,t.observed_until,MIN(m.message_sent_at) AS first_reply
FROM opened t LEFT JOIN (
 SELECT sm_store_id, sm_ticket_key, message_sent_at FROM ${access.warehouse.table("obt_customer_support_ticket_messages")}
 WHERE sm_store_id = @store_id AND is_message_from_agent AND is_message_public
  AND (${utcSince("message_created_at", 2)} OR message_created_at IS NULL)
) m ON t.sm_store_id=m.sm_store_id AND t.sm_ticket_key=m.sm_ticket_key AND m.message_sent_at>=t.ticket_created_at GROUP BY 1,2,3,4,5,6,7),
waits AS (SELECT *,
 CASE WHEN first_reply IS NOT NULL THEN TIMESTAMP_DIFF(first_reply,ticket_created_at,SECOND)/3600
  WHEN IFNULL(LOWER(ticket_status),'')!='closed' THEN ${hoursSoFar("ticket_created_at", "SECOND")} END AS reply_hours
FROM replies)
SELECT source_system, COALESCE(ticket_communication_channel,'Unknown') AS channel,COUNT(*) AS opened_count,COUNT(first_reply) AS replied_count,
 ${runningMedian("reply_hours")} AS first_reply_hours,
 ${shareWithin(TARGET_HOURS.reply, "ticket_created_at", "reply_hours", "first_reply")} AS replied_within_target_pct
FROM waits GROUP BY source_system,channel ORDER BY opened_count DESC,source_system,channel`,
    "model-comparison": `WITH channels AS (
SELECT COALESCE(dimension_value.marketing_channel,'Unknown') AS channel,
 SUM(first_touch_conversion_impact.marketing_channel) AS first_credit, SUM(last_touch_conversion_impact.marketing_channel) AS last_credit
FROM ${table} WHERE sm_store_id = @store_id AND DATE(purchase_local_datetime) BETWEEN @from AND @to
GROUP BY channel HAVING first_credit>0 OR last_credit>0
), ranked AS (
 SELECT *, ROW_NUMBER() OVER(ORDER BY COALESCE(first_credit,0)+COALESCE(last_credit,0) DESC, channel) AS channel_rank, COUNT(*) OVER() AS channel_count FROM channels
), kept AS (
 SELECT IF(channel_count > 100 AND channel_rank > 99, NULL, channel) AS kept_channel, channel_rank, first_credit, last_credit FROM ranked
)
SELECT COALESCE(kept_channel, ${allOtherChannels}) AS channel, SUM(first_credit) AS first_credit, SUM(last_credit) AS last_credit
FROM kept GROUP BY kept_channel ORDER BY MIN(channel_rank)`,
    "fulfillment-history": `SELECT snapshot_date, SUM(open_count) AS open_count, CAST(MAX(observed_at) AS STRING) AS observed_utc
FROM ${table} WHERE sm_store_id = @store_id AND snapshot_date BETWEEN @from AND @to GROUP BY snapshot_date ORDER BY snapshot_date DESC`,
    "support-history": `WITH observations AS (
 SELECT snapshot_date,source_system,open_count,observed_at,COUNT(DISTINCT source_system) OVER () AS period_desks
 FROM ${table} WHERE sm_store_id = @store_id AND snapshot_date BETWEEN @from AND @to
)
SELECT snapshot_date,IF(COUNT(DISTINCT source_system)=MAX(period_desks),SUM(open_count),NULL) AS open_count,
 CAST(MAX(observed_at) AS STRING) AS observed_utc,COUNT(DISTINCT source_system) AS observed_desks,MAX(period_desks) AS period_desks
FROM observations GROUP BY snapshot_date ORDER BY snapshot_date DESC`,
    // runningMedian() explains the rule. An order still waits for its first shipment while it has none
    // and is open in the fulfillment queue; any other order without one (fulfilled with no time, or with
    // nothing left to ship) has no duration, and a shipment before creation is invalid, so they leave it.
    // The cutoff reads orders created since the day before the period, as first reply does with tickets: the
    // table is clustered by creation time within each status, so older orders are skipped. The Metabase
    // template reads every order the store has.
    "shipping-speed": `WITH store_orders AS (
 SELECT order_created_at, first_fulfilled_at, first_in_transit_at, first_delivered_at, order_fulfillment_status, fulfillable_quantity,
  ${observedUntil("order_created_at", "first_fulfilled_at", "first_in_transit_at", "first_delivered_at")} AS observed_until
 FROM ${access.warehouse.table("rpt_shopify_order_fulfillment")} WHERE sm_store_id = @store_id AND ${utcSince("order_created_at")}
), timed AS (
 SELECT DATE_TRUNC(DATE(order_created_at,@zone), WEEK(MONDAY)) AS created_week, order_created_at, observed_until,
  first_fulfilled_at,
  first_delivered_at>=first_in_transit_at AS delivered,
  CASE WHEN first_fulfilled_at>=order_created_at THEN TIMESTAMP_DIFF(first_fulfilled_at,order_created_at,MINUTE)/60
   WHEN first_fulfilled_at IS NULL AND ${openOrder} THEN ${hoursSoFar("order_created_at", "MINUTE")} END AS ship_hours,
  CASE WHEN first_delivered_at>=first_in_transit_at THEN TIMESTAMP_DIFF(first_delivered_at,first_in_transit_at,MINUTE)/60
   WHEN first_in_transit_at IS NOT NULL AND first_delivered_at IS NULL THEN ${hoursSoFar("first_in_transit_at", "MINUTE")} END AS transit_hours
 FROM store_orders WHERE DATE(order_created_at, @zone) BETWEEN @from AND @to
)
SELECT created_week, COUNT(*) AS eligible_orders, COUNTIF(first_fulfilled_at >= order_created_at) AS observed_ships, ${runningMedian("ship_hours")} AS fulfill_hours,
 COUNTIF(delivered) AS observed_deliveries, ${runningMedian("transit_hours")} AS transit_hours,
 ${shareWithin(TARGET_HOURS.ship, "order_created_at", "ship_hours", "first_fulfilled_at")} AS shipped_within_target_pct
FROM timed GROUP BY created_week ORDER BY created_week DESC`,
    "fulfillment-age": queueAgeBands(table, "fulfillment"),
    "service-age": queueAgeBands(table, "customer-service"),
    "ticket-arrivals": `SELECT DATE(ticket_created_at_local_datetime) AS day, COUNT(DISTINCT sm_ticket_key) AS tickets_received FROM ${table} WHERE sm_store_id = @store_id AND ${notSpam} AND ${utcNear("ticket_created_at")} AND DATE(ticket_created_at_local_datetime) BETWEEN @from AND @to GROUP BY day ORDER BY day DESC`,
    "subscription-list": `SELECT subscription_id, subscription_status, CAST(subscription_created_at AS STRING) AS created_utc FROM ${table} WHERE sm_store_id = @store_id AND ${utcNear("subscription_created_at")} AND subscription_created_date BETWEEN @from AND @to ORDER BY subscription_created_at DESC, subscription_id ${listLimit}`,
    subscriptions: `SELECT date, SUM(subscriptions_active) AS active, SUM(subscriptions_new) AS starts, SUM(subscriptions_cancelled) AS cancellations, SUM(subscriptions_cancelled_passive) AS passive,
 MAX(SUM(subscriptions_active)) OVER (ORDER BY UNIX_DATE(date) RANGE BETWEEN 1 PRECEDING AND 1 PRECEDING) AS opening_active
FROM ${table}
WHERE sm_store_id = @store_id AND date BETWEEN DATE_SUB(@from, INTERVAL 1 DAY) AND @to
GROUP BY date QUALIFY date >= @from ORDER BY date DESC`,
    // The filters narrow the open orders before the limit; the match count covers all of them.
    fulfillment: `WITH open_orders AS (
  SELECT *, ${ageHours("order_created_at")} AS age_hours FROM ${table} WHERE sm_store_id = @store_id AND ${openOrder}
)
SELECT COALESCE(NULLIF(order_name, ''), order_id) AS order_reference,
  order_product_titles_csv,
  IF(order_fulfillment_status = 'partial', 'Partially fulfilled', 'Unfulfilled') AS fulfillment_status,
  fulfillable_quantity, age_hours, ${syncedUtc("MAX(orders_synced_at)")}, COUNT(*) OVER () AS matching_records, order_admin_url
FROM open_orders
WHERE TRUE${worklist.sql}
ORDER BY order_created_at ASC NULLS LAST, order_id
${listLimit}`,
    inventory: `SELECT sku, product_title, inventory_location_name, CAST(inventory_snapshot_at AS STRING) AS snapshot_utc,
 inventory_quantity_available, inventory_quantity_on_hand, inventory_quantity_committed, inventory_quantity_incoming,
 COUNT(*) OVER () AS matching_records
FROM (${eligibleInventory})
WHERE TRUE${worklist.sql}
ORDER BY inventory_quantity_available ASC NULLS LAST, sm_inventory_position_key ${listLimit}`,
    "inventory-locations": `SELECT inventory_location_name, SUM(inventory_quantity_available) AS available_units FROM (${eligibleInventory}) GROUP BY inventory_location_name ORDER BY available_units DESC, inventory_location_name ${listLimit}`,
    "inventory-totals": `SELECT SUM(inventory_quantity_available) AS available_units, COUNTIF(inventory_quantity_available <= 0) AS out_of_stock_positions, COUNT(*) AS eligible_positions,
 FORMAT_TIMESTAMP('%Y-%m-%d %H:%M UTC', MAX(inventory_snapshot_at), 'UTC') AS snapshot_utc,
 FORMAT_TIMESTAMP('%Y-%m-%d %H:%M UTC', MIN(inventory_snapshot_at), 'UTC') AS oldest_utc,
 COUNTIF(${stockBeforeSales}) AS older_positions, COUNTIF(inventory_snapshot_at IS NULL) AS undated_positions
FROM (${eligibleInventory}) HAVING COUNT(*) > 0`,
    // The help desk's own ticket ID and subject identify a ticket; its link opens it in the help desk.
    "customer-service": `WITH open_tickets AS (
 SELECT *, ${ageHours("ticket_created_at")} AS age_hours FROM ${table} WHERE sm_store_id = @store_id AND ${openTicket}
)
SELECT ticket_id, COALESCE(${text("ticket_subject")}, 'No subject') AS subject, ticket_status, age_hours,
 ${text("ticket_priority")} AS priority, ${text("ticket_assignee_team_name")} AS team,
 ${text("ticket_communication_channel")} AS channel, ticket_assignee_full_name,
 COUNT(*) OVER () AS matching_records, ticket_url
FROM open_tickets
WHERE TRUE${worklist.sql}
ORDER BY ticket_created_at ASC NULLS LAST, sm_ticket_key
${listLimit}`,
    // The signals join reads only the partitions an order in the window can sit in: its UTC time is within a day of its local date.
    attribution: `WITH eligible AS (
 SELECT DISTINCT sm_store_id, sm_order_key FROM ${access.warehouse.table("obt_orders")} WHERE sm_store_id = @store_id AND DATE(order_processed_at_local_datetime) BETWEEN @from AND @to AND is_order_sm_valid AND sm_order_key IS NOT NULL
), assignments AS (
 SELECT o.sm_store_id,o.sm_order_key,
 CASE WHEN COUNT(s.sm_order_key)=0 THEN 'No signals'
      WHEN COUNT(DISTINCT IF(s.sm_utm_final_source_priority=1,s.sm_marketing_channel,NULL))>1 THEN 'Conflicting primary channels'
      ELSE COALESCE(MAX(IF(s.sm_utm_final_source_priority=1,s.sm_marketing_channel,NULL)), 'No primary channel') END AS marketing_channel
 FROM eligible o LEFT JOIN (
  SELECT sm_store_id, sm_order_key, sm_utm_final_source_priority, sm_marketing_channel
  FROM ${access.warehouse.table("fct_order_attribution_signals")}
  WHERE sm_store_id = @store_id AND ${utcNear("order_processed_at")}
 ) s ON o.sm_store_id=s.sm_store_id AND o.sm_order_key=s.sm_order_key
 GROUP BY o.sm_store_id,o.sm_order_key
), channels AS (
 SELECT marketing_channel,COUNT(*) AS attributed_orders FROM assignments GROUP BY marketing_channel
), ranked AS (
 SELECT *, ROW_NUMBER() OVER(PARTITION BY marketing_channel IN ('No signals','No primary channel','Conflicting primary channels') ORDER BY marketing_channel IN ('(other)','(none)') DESC,attributed_orders DESC,marketing_channel) AS channel_rank FROM channels
), kept AS (
 SELECT IF(channel_rank>95, NULL, marketing_channel) AS kept_channel, attributed_orders FROM ranked
)
SELECT COALESCE(kept_channel, ${allOtherChannels}) AS marketing_channel, SUM(attributed_orders) AS attributed_orders
FROM kept GROUP BY kept_channel ORDER BY kept_channel IS NULL, attributed_orders DESC, marketing_channel`,
  };
  const result = await access.warehouse.query({
    name: module.replaceAll("-", "_"),
    sql: statements[module],
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      ...(statements[module].includes("@zone") ? [{ name: "zone", type: "STRING" as const, value: timeZone }] : []),
      ...(statements[module].includes("@today") ? [{ name: "today", type: "DATE" as const, value: today }] : []),
      ...worklist.params,
      ...(report.date
        ? [
            { name: "from", type: "DATE" as const, value: filters.range.from },
            { name: "to", type: "DATE" as const, value: filters.range.to },
          ]
        : []),
    ],
    maxRows:
      module === "journeys"
        ? 10000
        : "list" in report
          ? LIST_ROWS
          : "daily" in report
            ? rangeLength(filters.range)
            : 100,
    partial: "list" in report,
    ...("cached" in report && {
      cache: CACHE_POLICY.aggregate,
    }),
  });
  return {
    rows: result.rows.map((row) =>
      result.fields.map((field) => (row[field.name] == null ? "Unknown" : String(row[field.name]))),
    ),
    truncated: result.truncated,
  };
}

/** The values each roster filter of a worklist offers, most open records first. */
export async function queryWorklistOptions(worklist: Worklist, filters: ReportFilters): Promise<WorklistOption[]> {
  const access = await requireViewer({ live: true, storeId: filters.storeId });
  if (worklist === "fulfillment") return [];
  const rosters =
    worklist === "customer-service"
      ? `WITH open_tickets AS (
 SELECT ticket_priority, ticket_assignee_team_name, ticket_communication_channel
 FROM ${access.warehouse.table("obt_customer_support_tickets")} WHERE sm_store_id = @store_id AND ${openTicket}
)
SELECT 'priority' AS roster, ${text("ticket_priority")} AS option_value, COUNT(*) AS records FROM open_tickets GROUP BY option_value
UNION ALL SELECT 'team' AS roster, ${text("ticket_assignee_team_name")} AS option_value, COUNT(*) AS records FROM open_tickets GROUP BY option_value
UNION ALL SELECT 'channel' AS roster, ${text("ticket_communication_channel")} AS option_value, COUNT(*) AS records FROM open_tickets GROUP BY option_value`
      : `SELECT 'location' AS roster, ${text("inventory_location_name")} AS option_value, COUNT(*) AS records
FROM (${eligibleInventoryOf(access.warehouse.table("obt_inventory_positions"))}) GROUP BY option_value`;
  const result = await access.warehouse.query({
    name: worklist.replaceAll("-", "_") + "_options",
    sql: `SELECT roster, option_value, records FROM (${rosters})
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (PARTITION BY roster ORDER BY records DESC, option_value) <= 100
ORDER BY roster, records DESC, option_value`,
    params: [{ name: "store_id", type: "STRING", value: filters.storeId }],
    maxRows: 400,
    // Counts per value, never records, and no time in the SQL, so a filter click reuses them.
    // The page's other uncached sections still re-read.
    cache: CACHE_POLICY.aggregate,
  });
  return result.rows.map((row) => ({
    roster: String(row.roster) as WorklistRoster,
    value: row.option_value == null ? null : String(row.option_value),
    records: BigInt(String(row.records)),
  }));
}
