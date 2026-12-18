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

/**
 * The warehouse can report a caller's timeout as cancellation or a failed submission.
 * Check our own signal so only a missed history deadline returns undefined.
 */
export async function readHistory<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
  const signal = AbortSignal.timeout(METADATA_WAIT_MS);
  try {
    return await read(signal);
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error;
  }
}

/** First summary date, null for no date or sample data, undefined if the read timed out. */
export const loadDataStart = cache(async (storeId: string) => {
  const access = await requireViewer({ storeId });
  if (access.mode === "sample") return null;
  const { warehouse } = access;
  return readHistory(async (signal) => {
    const result = await warehouse.query(
      {
        name: "store_data_start",
        cache: CACHE_POLICY.aggregate,
        maxRows: 1,
        // One date column of a table clustered by store: a small read, served from the query cache.
        sql: `SELECT MIN(date) AS data_start FROM ${warehouse.table(DATA_START_RELATION)} WHERE sm_store_id = @store_id`,
        params: [{ name: "store_id", type: "STRING", value: storeId }],
      },
      { signal },
    );
    return decodeRows(DataStartRow, result.rows, DATA_START_RELATION)[0]?.data_start ?? null;
  });
});
