import { z } from "zod";
import { bq } from "@/lib/data/decode";
import { DATA_START_RELATION, DataStartRow, periodCoverageFields, periodFields } from "@/lib/data/period-sql";

export const STORES_RELATION = DATA_START_RELATION;
export const StoreSummaryRow = z.object({
  sm_store_id: bq.string(),
  ...periodFields(["revenue", "spend"], bq.numeric().nullable()),
  ...periodFields(["orders"], bq.float64().nullable()),
  ...periodCoverageFields,
});
export type StoreSummary = z.infer<typeof StoreSummaryRow>;
/** A store's first date with summary rows, for ComparisonPlan.dataStart. */
export const StoreStartRow = DataStartRow.extend({ sm_store_id: bq.string() });
