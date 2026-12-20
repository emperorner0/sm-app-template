import "server-only";
import { cache } from "react";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError, assertStoreAccess } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { MAX_ROWS_LIMIT } from "@/lib/data/query-limits";
import { MAX_STORES } from "@/lib/data/store-roster.server";
import { decodeRows } from "@/lib/data/decode";
import { WarehouseError } from "@/lib/data/warehouse-error";
import type { Warehouse } from "@/lib/data/warehouse.server";
import { LiveHourRow, LiveMetricRow, ScopeRow } from "./rows";
import { LIVE_TABLE, PACING_METRICS, liveReaders, reader } from "./sql";
import { CACHE_POLICY } from "@/lib/data/query-cache";

// Request-local scope is deliberately uncached across requests: the stores in
// the delivered table are the stores with Live, and each store's build time
// fences the 60-second data cache, so no read outlives the build it came from.
// requireViewer's "live" selects a warehouse connection.
const scope = cache(async (storeId: string | null) => {
  const access = await requireViewer({ live: true, ...(storeId === null ? {} : { storeId }) });
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  const stores = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  const params = (batch: typeof stores) => [
    { name: "store_ids", type: "STRING" as const, value: JSON.stringify(batch.map((store) => store.id)) },
    ...(storeId === null ? [] : [{ name: "store_id", type: "STRING" as const, value: storeId }]),
  ];
  const { warehouse } = access;
  let rows: ScopeRow[] = [];
  if (stores.length > 0) {
    const table = warehouse.table(LIVE_TABLE);
    try {
      const built = await warehouse.query({
        name: "live_scope",
        maxRows: MAX_STORES,
        params: params(stores),
        sql: `SELECT sm_store_id, MAX(table_built_at) AS built_at FROM ${table}
        WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)) GROUP BY sm_store_id`,
      });
      rows = decodeRows(ScopeRow, built.rows, LIVE_TABLE);
    } catch (error) {
      if (!WarehouseError.isMissingTable(error, table)) throw error;
    }
  }
  const included = new Set(rows.map((row) => row.sm_store_id));
  const builds = JSON.stringify(rows.map((row) => [row.sm_store_id, row.built_at.iso]).sort());
  const enabledStores = stores.filter((store) => included.has(store.id));
  return {
    warehouse,
    stores: enabledStores,
    params,
    cacheRevision: liveReaders.digest + builds,
    excluded: stores.filter((store) => !included.has(store.id)),
  };
});

/** The delivered table, narrowed to the stores in scope. */
const live = (warehouse: Warehouse) =>
  `(SELECT * FROM ${warehouse.table(LIVE_TABLE)} WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;

/** Each store's published metrics for its local today, with their comparisons. */
export async function queryLiveToday(storeId: string | null, channels: string[]) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  if (selected.stores.length === 0) {
    return { rows: [], stores: selected.stores, excluded: selected.excluded };
  }
  const result = await selected.warehouse.query({
    name: "live_today",
    cache: CACHE_POLICY.live,
    cacheRevision: selected.cacheRevision,
    maxRows: MAX_STORES * liveReaders.metrics.length,
    sql: reader("reader_today", live(selected.warehouse)),
    params: [
      ...selected.params(selected.stores),
      { name: "channels", type: "STRING", value: JSON.stringify(channels) },
    ],
  });
  return {
    rows: decodeRows(LiveMetricRow, result.rows, LIVE_TABLE),
    stores: selected.stores,
    excluded: selected.excluded,
  };
}

/** Each store's values and running totals by local hour today, for the pacing metrics. */
export async function queryLiveHours(storeId: string | null, channels: string[]) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  if (selected.stores.length === 0) {
    return { rows: [], stores: selected.stores };
  }
  // Keep every store's full curve together. At the roster limit a full day
  // exceeds the row cap, but still fits in two requests.
  const rowsPerStore = 25 * PACING_METRICS.length;
  const batchSize = Math.floor(MAX_ROWS_LIMIT / rowsPerStore);
  const batches = Array.from({ length: Math.ceil(selected.stores.length / batchSize) }, (_, i) =>
    selected.stores.slice(i * batchSize, (i + 1) * batchSize),
  );
  const results = await Promise.all(
    batches.map((stores) =>
      selected.warehouse.query({
        name: "live_hours",
        cache: CACHE_POLICY.live,
        cacheRevision: selected.cacheRevision,
        maxRows: stores.length * rowsPerStore,
        sql: `SELECT * FROM (${reader("reader_hourly", live(selected.warehouse))})
    WHERE metric_name IN (${PACING_METRICS.map((metric) => `'${metric}'`).join(", ")})
      AND cumulative_value IS NOT NULL`,
        params: [...selected.params(stores), { name: "channels", type: "STRING", value: JSON.stringify(channels) }],
      }),
    ),
  );
  return {
    rows: results.flatMap((result) => decodeRows(LiveHourRow, result.rows, LIVE_TABLE)),
    stores: selected.stores,
  };
}
