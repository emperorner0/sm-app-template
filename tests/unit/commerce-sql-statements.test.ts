import { writeFileSync } from "node:fs";
import { goLive, documentedIn, isExperimentalLookup, rowsResponse } from "../helpers/live";
import { getComparison, getDepth, getExamples, getHealth } from "@/features/mta/queries";
import { expect, it } from "vitest";
import { modules } from "@/features/commerce/modules";
import { commerceStatements, WORKLIST_VARIANTS, worklistStatements } from "../helpers/commerce-statements";

// tests/test_commerce_sql.py sets SM_COMMERCE_SQL_OUT and runs these statements on DuckDB fixtures.
it("emits every commerce section's SQL for the offline warehouse check", async () => {
  const statements = await commerceStatements();
  expect(Object.keys(statements)).toEqual(Object.keys(modules));
  const variants = await worklistStatements();
  expect(Object.keys(variants)).toEqual([
    ...Object.keys(WORKLIST_VARIANTS),
    "customer-service|options",
    "inventory|options",
  ]);
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn("sm_experimental") : rowsResponse([], [])),
  });
  const orders = { storeId: "a", range: { from: "2026-11-01", to: "2026-11-30" }, renewals: "exclude" as const };
  await getDepth({ ...orders, dimension: "marketing_channel", minValues: 1 });
  await getComparison(orders);
  await getHealth(orders, [null, null]);
  await getExamples(orders, "unmatched_tags");
  const mta = Object.fromEntries(
    fake
      .submitted()
      .filter((q) => q.labels.sm_query?.startsWith("mta_"))
      .map((q) => [q.labels.sm_query, { query: q.query, parameters: q.queryParameters.map((p) => p.name) }]),
  );
  expect(Object.keys(mta).sort()).toEqual(["mta_compare", "mta_depth", "mta_examples", "mta_health"]);
  const out = process.env.SM_COMMERCE_SQL_OUT;
  if (out) writeFileSync(out, JSON.stringify({ ...statements, ...variants, ...mta }));
});
