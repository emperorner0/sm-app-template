import "server-only";
import { cache } from "react";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError, assertStoreAccess } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { MAX_STORES } from "@/lib/data/store-roster.server";
import { decodeRows } from "@/lib/data/decode";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { LiveRow, PacingRow, MerRow, StatusRow } from "./rows";
import { reader, relations, liveContract, type Family } from "./sql";
import { CACHE_POLICY } from "@/lib/data/query-cache";

// Request-local status is deliberately uncached across requests. It fences the
// 60-second data cache with current publication/configuration and store scope.
// requireViewer's "live" selects a warehouse connection. The publication
// itself determines which of the viewer's stores have Live enabled.
const scope = cache(async (storeId: string | null) => {
  const access = await requireViewer({ live: true, ...(storeId === null ? {} : { storeId }) });
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  const stores = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  const params = [
    { name: "store_ids", type: "STRING" as const, value: JSON.stringify(stores.map((store) => store.id)) },
    ...(storeId === null ? [] : [{ name: "store_id", type: "STRING" as const, value: storeId }]),
  ];
  const { warehouse } = access;
  let rows: StatusRow[] = [];
  if (stores.length > 0) {
    try {
      const status = await warehouse.query({
        name: "live_scope",
        maxRows: MAX_STORES,
        params,
        sql: `SELECT smcid, IF(COUNTIF(state != 'disabled') > 0, 'enabled', 'disabled') AS state,
      TO_HEX(SHA256(STRING_AGG(DISTINCT revision ORDER BY revision))) AS scope_revision
      FROM (
        SELECT smcid, state, TO_JSON_STRING(STRUCT(publication_version, configuration_revision,
          metric_family, source_system, source_account_id, date, state, CURRENT_DATE(reporting_timezone) AS store_date,
          source_timezone, IF(metric_family = 'ads', CURRENT_DATE(source_timezone), NULL) AS source_date)) AS revision
        FROM ${warehouse.table("rpt_live_status")}
        WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids))
          AND date >= DATE_SUB(CURRENT_DATE(IF(metric_family = 'ads', COALESCE(source_timezone, reporting_timezone), reporting_timezone)), INTERVAL 1 DAY)
        QUALIFY DENSE_RANK() OVER (PARTITION BY smcid, metric_family, source_system, source_account_id ORDER BY date DESC) = 1
      ) GROUP BY smcid`,
      });
      rows = decodeRows(StatusRow, status.rows, "rpt_live_status");
    } catch (error) {
      if (!(error instanceof WarehouseError) || error.kind !== "not_found") throw error;
    }
  }
  const included = new Set(rows.filter((row) => row.state !== "disabled").map((row) => row.smcid));
  const version = JSON.stringify(rows.map((row) => [row.smcid, row.state, row.scope_revision]).sort());
  const cacheRevision = liveContract.digest + version;
  const enabledStores = stores.filter((store) => included.has(store.id));
  const scopedParams = params.map((param) =>
    param.name === "store_ids" ? { ...param, value: JSON.stringify(enabledStores.map((store) => store.id)) } : param,
  );
  return {
    warehouse,
    stores: enabledStores,
    params: scopedParams,
    cacheRevision,
    excluded: stores.filter((store) => !included.has(store.id)),
  };
});

function todayReader(family: Family, status: string, metrics: string) {
  const daily = reader(`reader_${family}`, { status, metrics });
  return family === "ads" ? reader("reader_today_ads", { daily: `(${daily})` }) : daily;
}

export async function queryLiveFamily(storeId: string | null, family: Family, channels: string[]) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  if (selected.stores.length === 0) {
    return { rows: [], stores: selected.stores, excluded: selected.excluded };
  }
  const { warehouse } = selected;
  const status = `(SELECT * FROM ${warehouse.table("rpt_live_status")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const metrics = `(SELECT * FROM ${warehouse.table(relations[family])} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const daily = todayReader(family, status, metrics);
  const summary = reader(`reader_summary_${family}`, { daily: "daily" });
  const result = await warehouse.query({
    name: `live_${family}`,
    cache: CACHE_POLICY.live,
    cacheRevision: selected.cacheRevision,
    maxRows: MAX_STORES,
    sql: `WITH daily AS (${daily}) SELECT * FROM (${summary}) WHERE date = CURRENT_DATE(reporting_timezone)`,
    params: [...selected.params, { name: "channels", type: "STRING", value: JSON.stringify(channels) }],
  });
  return {
    rows: decodeRows(LiveRow, result.rows, relations[family]),
    stores: selected.stores,
    excluded: selected.excluded,
  };
}

export async function queryLivePacing(storeId: string | null, channels: string[], daysAgo: number) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  if (selected.stores.length === 0) {
    return { rows: [], stores: selected.stores };
  }
  const { warehouse } = selected;
  const status = `(SELECT * FROM ${warehouse.table("rpt_live_status")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const orders =
    daysAgo === 0
      ? `(SELECT * FROM ${warehouse.table("rpt_live_orders_hourly")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`
      : `(SELECT * FROM ${warehouse.table("obt_orders")} WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const sql = reader(daysAgo === 0 ? "reader_pacing_live_hourly" : "reader_pacing_core_hourly", { status, orders });
  const result = await warehouse.query({
    name: daysAgo === 0 ? "live_pacing" : "live_settled_pacing",
    cache: CACHE_POLICY.live,
    cacheRevision: selected.cacheRevision,
    maxRows: MAX_STORES * 25,
    sql,
    params: [
      ...selected.params,
      { name: "channels", type: "STRING", value: JSON.stringify(channels) },
      { name: "days_ago", type: "INT64", value: daysAgo },
    ],
  });
  return {
    rows: decodeRows(PacingRow, result.rows, daysAgo === 0 ? relations.orders : "obt_orders"),
    stores: selected.stores,
  };
}

export async function queryLiveMer(storeId: string | null, channels: string[]) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  if (selected.stores.length === 0) {
    return { rows: [], stores: selected.stores };
  }
  const { warehouse } = selected;
  const status = `(SELECT * FROM ${warehouse.table("rpt_live_status")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const orders = `(SELECT * FROM ${warehouse.table(relations.orders)} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const ads = `(SELECT * FROM ${warehouse.table(relations.ads)} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const sql = `WITH sales AS (${reader("reader_orders", { status, metrics: orders })}),
    ads AS (${todayReader("ads", status, ads)}), ratios AS (${reader("reader_mer", { sales: "sales", ads: "ads" })})
    SELECT ratios.* FROM ratios JOIN sales USING(smcid,date) WHERE ratios.date = CURRENT_DATE(sales.reporting_timezone)`;
  const result = await warehouse.query({
    name: "live_mer",
    cache: CACHE_POLICY.live,
    cacheRevision: selected.cacheRevision,
    maxRows: MAX_STORES,
    sql,
    params: [...selected.params, { name: "channels", type: "STRING", value: JSON.stringify(channels) }],
  });
  return { rows: decodeRows(MerRow, result.rows, "rpt_live_status"), stores: selected.stores };
}
