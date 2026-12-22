import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "../helpers/live";
import {
  getAds,
  getComparison,
  getCredit,
  getDays,
  getDepth,
  getExamples,
  getHealth,
  getHealthTags,
  getSpend,
} from "@/features/mta/queries";

// tests/test_mta_sql.py sets SM_SQL_OUT and runs these statements on DuckDB fixtures.
it("emits the statements for the offline warehouse check", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn("sm_experimental") : rowsResponse([], [])),
  });
  const orders = { storeId: "a", range: { from: "2026-11-01", to: "2026-11-30" }, renewals: "exclude" as const };
  const byAd = { ...orders, dimension: "ad" as const, minValues: 1 };
  const loads = {
    mta_depth: () => getDepth({ ...orders, dimension: "marketing_channel", minValues: 1 }),
    mta_depth_by_ad: () => getDepth(byAd),
    mta_credit_by_ad: () => getCredit(byAd),
    mta_days_by_ad: () => getDays(byAd),
    mta_compare: () => getComparison(orders),
    mta_health: () => getHealth(orders, [null, null]),
    mta_health_tags: () => getHealthTags(orders),
    mta_health_spend: () => getSpend(orders),
    mta_examples: () => getExamples(orders, "unmatched_tags"),
    mta_ads: () => getAds(orders),
  };
  const statements: Record<string, { query: string; parameters: string[] }> = {};
  for (const [key, load] of Object.entries(loads)) {
    await load();
    const query = fake.submitted().at(-1);
    expect(key.startsWith(query?.labels.sm_query ?? "none"), key).toBe(true);
    if (query)
      statements[key] = { query: query.query, parameters: query.queryParameters.map((parameter) => parameter.name) };
  }
  const out = process.env.SM_SQL_OUT;
  if (out) writeFileSync(out, JSON.stringify(statements));
});
