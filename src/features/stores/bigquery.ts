import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { MAX_STORES } from "@/lib/data/store-roster.server";
import { decodeRows } from "@/lib/data/decode";
import { periodParams, periodSql } from "@/lib/data/period-sql";
import { summaryMeasure } from "@/lib/data/channel-sql";
import type { DateRange } from "@/lib/filters";
import { STORES_RELATION, StoreStartRow, StoreSummaryRow } from "./rows";
import { METADATA_WAIT_MS } from "@/lib/data/evidence";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import type { BaselineRanges } from "@/lib/comparison";

/** One bounded query for the canonical roster, not one job per store. Never accepts browser-supplied IDs. */
export async function queryStoreComparison(range: DateRange, baselines: BaselineRanges) {
  const access = await requireViewer({ live: true });
  if (access.storeId !== null) throw new StoreAccessError();
  const stores = await loadStores();
  if (!stores.length) return { stores, rows: [], starts: [] };
  const { warehouse } = access;
  const period = periodSql("date");
  const storeIds = {
    name: "store_ids",
    type: "STRING" as const,
    value: JSON.stringify(stores.map((store) => store.id)),
  };
  // Each store's first date with rows, for ComparisonPlan.dataStart. It reads one column across each
  // store's history, so it is its own query, cached whatever dates are selected. A failed read leaves
  // the starts unknown, so changes show as they would without them.
  const starts = baselines.some(Boolean)
    ? warehouse
        .query(
          {
            name: "store_data_starts",
            cache: CACHE_POLICY.aggregate,
            maxRows: MAX_STORES,
            sql: `SELECT sm_store_id, MIN(date) AS data_start
      FROM ${warehouse.table(STORES_RELATION)}
      WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids))
      GROUP BY sm_store_id`,
            params: [storeIds],
          },
          { signal: AbortSignal.timeout(METADATA_WAIT_MS) },
        )
        .then(
          // A bad first date leaves only that store's history unknown.
          (result) =>
            result.rows.flatMap((row) => {
              const parsed = StoreStartRow.safeParse(row);
              return parsed.success ? [parsed.data] : [];
            }),
          () => [],
        )
    : [];
  const result = await warehouse.query({
    name: "store_comparison",
    cache: CACHE_POLICY.aggregate,
    maxRows: MAX_STORES,
    sql: `SELECT sm_store_id,
        ${period.sum(summaryMeasure("order_net_revenue"), "revenue")},
        ${period.sum(summaryMeasure("order_count"), "orders")},
        ${period.sum(summaryMeasure("ad_spend"), "spend")},
        ${period.latestDates}
      FROM ${warehouse.table(STORES_RELATION)}
      WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)) AND ${period.rows}
      GROUP BY sm_store_id
      ORDER BY sm_store_id`,
    params: [storeIds, ...periodParams(range, baselines[0], baselines[1])],
  });
  return {
    stores,
    rows: decodeRows(StoreSummaryRow, result.rows, STORES_RELATION),
    starts: await starts,
  };
}
