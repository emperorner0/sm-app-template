import readers from "../../../contracts/live-hourly-v1/readers.json";
export { readers as liveReaders };
/** The delivered table every Live reader reads. */
export const LIVE_TABLE = readers.relation;
export type Family = "orders" | "sessions" | "ads";
export type LiveMetric = (typeof readers.metrics)[number];
/** Each published Live metric by its catalog name. */
export const liveMetrics: ReadonlyMap<string, LiveMetric> = new Map(
  readers.metrics.map((metric) => [metric.name, metric]),
);
/**
 * One reader's SQL over `relation`, a code-owned subquery of the delivered
 * table. Viewer values stay named query parameters: today is each store's
 * local date at query time, and @channels narrows sales.
 */
export function reader(name: keyof typeof readers.templates, relation: string) {
  const bindings: Record<string, string> = {
    "literal.as_of": "CURRENT_TIMESTAMP()",
    "array.channels": "IFNULL(JSON_VALUE_ARRAY(@channels), ARRAY<STRING>[])",
  };
  return readers.templates[name]
    .replace(/`\$\{relation\.live\}`/g, relation)
    .replace(/\$\{([a-z_.]+)\}/g, (_, key: string) => {
      if (!bindings[key]) throw new Error(`Missing Live binding: ${key}`);
      return bindings[key];
    });
}
/**
 * What the lead chart can draw by hour, in its menu's order, and the metrics that get an hourly
 * sparkline: every simple Live metric, gross after discounts first, ad spend once (the summary's).
 */
export const PACING_METRICS = [
  "order_gross_revenue_after_discounts_summary",
  "order_count_summary",
  "order_gross_revenue_summary",
  "order_discounts_summary",
  "new_customer_order_count_summary",
  "repeat_customer_order_count_summary",
  "website_sessions_summary",
  "total_ad_spend_summary",
  "total_ad_impressions",
  "total_ad_clicks",
] as const;
