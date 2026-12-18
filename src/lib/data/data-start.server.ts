/**
 * A store's first date with data: the earliest day in its daily summary, which
 * every delivery lane publishes. A comparison period that begins before it
 * counts the days before as zeros, so coverageIssue() hides its changes
 * instead of reporting growth from nothing (ComparisonPlan.dataStart).
 */
import "server-only";
import { cache } from "react";
import { requireViewer } from "@/lib/auth/require-viewer";
import { decodeRows } from "./decode";
import { METADATA_WAIT_MS } from "./evidence";
import { DATA_START_RELATION, DataStartRow } from "./period-sql";
import { CACHE_POLICY } from "./query-cache";

export { DATA_START_RELATION };

/** The store's first date with summary rows, or null when it has none. Sample data has no start, so null there. */
export const loadDataStart = cache(async (storeId: string): Promise<string | null> => {
  const access = await requireViewer({ storeId });
  if (access.mode === "sample") return null;
  const { warehouse } = access;
  const result = await warehouse.query(
    {
      name: "store_data_start",
      cache: CACHE_POLICY.aggregate,
      maxRows: 1,
      // One date column of a table clustered by store: a small read, served from the query cache.
      sql: `SELECT MIN(date) AS data_start FROM ${warehouse.table(DATA_START_RELATION)} WHERE sm_store_id = @store_id`,
      params: [{ name: "store_id", type: "STRING", value: storeId }],
    },
    { signal: AbortSignal.timeout(METADATA_WAIT_MS) },
  );
  return decodeRows(DataStartRow, result.rows, DATA_START_RELATION)[0]?.data_start ?? null;
});
