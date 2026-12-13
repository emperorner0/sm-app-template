import contract from "../../../contracts/live-data-v1/contract.json";
export { contract as liveContract };
export type Family = "orders" | "sessions" | "ads";
export const relations = {
  orders: "rpt_live_orders_hourly",
  sessions: "rpt_live_sessions_hourly",
  ads: "rpt_live_ad_performance_daily",
} as const;
/** Only code-owned SQL fragments enter this binder. Viewer values stay named query parameters. */
export function reader(
  name: keyof typeof contract.templates,
  relations: Record<string, string>,
  extra: Record<string, string> = {},
) {
  const bindings: Record<string, string> = {
    "literal.as_of": "CURRENT_TIMESTAMP()",
    "literal.grain": "'day'",
    "literal.days_ago": "@days_ago",
    "array.channels": "IFNULL(JSON_VALUE_ARRAY(@channels), ARRAY<STRING>[])",
    ...extra,
  };
  return contract.templates[name]
    .replace(/`\$\{relation\.([a-z_]+)\}`/g, (_, key: string) => {
      if (!relations[key]) throw new Error(`Missing Live relation: ${key}`);
      return relations[key];
    })
    .replace(/\$\{([a-z_.]+)\}/g, (_, key: string) => {
      if (!bindings[key]) throw new Error(`Missing Live binding: ${key}`);
      return bindings[key];
    });
}
