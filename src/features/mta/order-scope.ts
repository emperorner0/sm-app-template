import { ONLINE_DTC_ORDER_SQL } from "@/lib/data/channel-sql";
import { dateTimeWindow } from "@/lib/data/period-sql";
import { CHOICE_KEYS, type OrderScope, SEARCH_KEYS, TAG_KEYS } from "@/lib/attribution-scope";

export const RENEWAL = "IFNULL(o.sm_valid_order_index > 1 AND o.is_recurring_subscription_order, FALSE)";
const pair = "LOWER(REGEXP_REPLACE(IFNULL(o.sm_utm_source_medium, ''), r'\\s+', ''))";
const tags = {
  none: `${pair} = '(none)/(none)'`,
  direct: `${pair} = '(direct)/(none)'`,
  unset: "LOWER(TRIM(IFNULL(o.sm_utm_campaign, ''))) = '(not set)'",
};
const columns = {
  survey: "sm_zero_party_attribution_source",
  referrer: "sm_order_referrer_domain",
  landing: "sm_order_landing_page",
};
// All order reads alias obt_orders as o. Health also needs excluded renewal counts.
export const segmentSql = [
  ONLINE_DTC_ORDER_SQL.replaceAll(/\b(sm_channel|is_order_sm_valid|sm_order_key)\b/g, "o.$1"),
  "(@purchase = 'all' OR (@purchase = 'first' AND o.sm_valid_order_index = 1) OR (@purchase = 'repeat' AND o.sm_valid_order_index > 1))",
  "(@subscription = 'all' OR (@subscription = 'first' AND o.is_first_subscription_order) OR (@subscription = 'recurring' AND o.is_recurring_subscription_order) OR (@subscription = 'once' AND o.sm_order_type = 'One-time'))",
  "(@cart = 'all' OR o.sm_order_type = 'Subscription & One-time')",
  "(@response = 'all' OR (@response = 'missing') = (NULLIF(TRIM(o.sm_zero_party_attribution_source),'') IS NULL))",
  ...SEARCH_KEYS.map((key) => `(@${key} = '' OR STRPOS(LOWER(o.${columns[key]}), LOWER(@${key})) > 0)`),
  ...TAG_KEYS.map((key) => `(@${key} = 'all' OR (@${key} = 'only') = (${tags[key]}))`),
].join("\n AND ");

// Keep the store predicate explicit at each table read, as required by the store-scope check.
export const selectedOrders = `${dateTimeWindow("o.order_processed_at_local_datetime", "@from", "@to")} AND ${segmentSql}
 AND (@include_renewals OR NOT ${RENEWAL})`;

export const orderDetails = `o.sm_order_key AS order_key, o.order_name, o.order_net_revenue AS revenue,
 REPLACE(CAST(o.order_processed_at_local_datetime AS STRING), ' ', 'T') AS processed,
 o.sm_utm_source_medium AS pair, o.sm_utm_campaign AS campaign`;

export function segmentParams(scope: OrderScope) {
  return [
    { name: "include_renewals", type: "BOOL" as const, value: scope.renewals === "include" },
    ...[...CHOICE_KEYS, ...TAG_KEYS].map((key) => ({
      name: key,
      type: "STRING" as const,
      value: scope[key] ?? "all",
    })),
    ...SEARCH_KEYS.map((key) => ({ name: key, type: "STRING" as const, value: scope[key] ?? "" })),
  ];
}
