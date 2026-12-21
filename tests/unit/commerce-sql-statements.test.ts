import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { modules } from "@/features/commerce/modules";
import { commerceStatements, WORKLIST_VARIANTS, worklistStatements } from "../helpers/commerce-statements";

// tests/test_commerce_sql.py sets SM_SQL_OUT and runs these statements on DuckDB fixtures.
it("emits every commerce section's SQL for the offline warehouse check", async () => {
  const statements = await commerceStatements();
  expect(Object.keys(statements)).toEqual(Object.keys(modules));
  const variants = await worklistStatements();
  expect(Object.keys(variants)).toEqual([
    ...Object.keys(WORKLIST_VARIANTS),
    "customer-service|options",
    "inventory|options",
  ]);
  const out = process.env.SM_SQL_OUT;
  if (out) writeFileSync(out, JSON.stringify({ ...statements, ...variants }));
});
