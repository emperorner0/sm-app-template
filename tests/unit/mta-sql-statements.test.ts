import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "../helpers/live";
import { getAds, getComparison, getDepth, getExamples, getHealth } from "@/features/mta/queries";

// tests/test_mta_sql.py sets SM_SQL_OUT and runs these statements on DuckDB fixtures.
it("emits the statements for the offline warehouse check", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn("sm_experimental") : rowsResponse([], [])),
  });
  const orders = { storeId: "a", range: { from: "2026-11-01", to: "2026-11-30" }, renewals: "exclude" as const };
  await getDepth({ ...orders, dimension: "marketing_channel", minValues: 1 });
  await getComparison(orders);
  await getHealth(orders, [null, null]);
  await getExamples(orders, "unmatched_tags");
  await getAds(orders);
  const statements = Object.fromEntries(
    fake
      .submitted()
      .filter((query) => query.labels.sm_query?.startsWith("mta_"))
      .map((query) => [
        query.labels.sm_query,
        { query: query.query, parameters: query.queryParameters.map((parameter) => parameter.name) },
      ]),
  );
  expect(Object.keys(statements).sort()).toEqual(["mta_ads", "mta_compare", "mta_depth", "mta_examples", "mta_health"]);
  const out = process.env.SM_SQL_OUT;
  if (out) writeFileSync(out, JSON.stringify(statements));
});
