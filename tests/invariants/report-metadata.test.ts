import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { documentedIn, goLive, isExperimentalLookup, requestHeaders, rowsResponse } from "../helpers/live";
import { TEST_PASSWORD } from "../helpers/service-account";
import { resetQueryCache, setQueryCacheEnabled, setQueryCacheStore } from "@/lib/data/query-cache.server";
import { googleError } from "../fake-bigquery/fake-bigquery";
import { requireViewer } from "@/lib/auth/require-viewer";
import { loadReportMetadata } from "@/lib/data/report-metadata.server";
import { METADATA_WAIT_MS } from "@/lib/data/evidence";
vi.unmock("@/lib/request-scope");
const schemaFields = ["table_name", "column_name", "data_type"].map((name) => ({ name, type: "STRING" }));
const payloadFields = [{ name: "payload", type: "STRING" }];
beforeEach(() => {
  // Each case scripts a distinct warehouse response for the same store.
  setQueryCacheStore(null);
  resetQueryCache();
  setQueryCacheEnabled(true);
});
afterEach(() => setQueryCacheStore(undefined));
const schema = [
  ...["sm_store_id", "dataset_name", "table_name"].map((column_name) => ({
    table_name: "dim_data_dictionary",
    column_name,
    data_type: "STRING",
  })),
  ...["table_has_data", "table_has_fresh_data_14d"].map((column_name) => ({
    table_name: "dim_data_dictionary",
    column_name,
    data_type: "BOOL",
  })),
  { table_name: "dim_data_dictionary", column_name: "table_last_data_date", data_type: "DATE" },
  ...["metric_name", "calculation"].map((column_name) => ({
    table_name: "dim_semantic_metric_catalog",
    column_name,
    data_type: "STRING",
  })),
];
/** A catalog metric with every column present, optional ones null; the read selects its values as one JSON array, in this order. */
const publishedMetric = (metric_name: string) => ({
  metric_name,
  metric_label: null,
  metric_description: null,
  calculation: "SUM(order_net_revenue)",
  filter_condition: null,
  dependent_metrics: null,
  underlying_model: null,
  metric_time_expression: null,
  metric_time_grains: null,
  value_format: null,
  preferred_metric_name: null,
  abbreviations_list: null,
  metric_category: null,
  metric_type: null,
  semantic_model_name: null,
  cumulative_settings: null,
  has_filter: null,
  is_abbreviation: null,
  catalog_updated_at: null,
});
const observation = {
  dataset: "sm_transformed_v2",
  relation: "obt_orders",
  storeId: "store-a",
  hasData: true,
  recentRecord: true,
  observedDate: "2026-10-22",
};
it("runs a probe, the catalog and the store's observations once per request, then serves them from the cache", async () => {
  const fake = await goLive({
    submit: (call) => {
      const sql = (call.body as { query: string }).query;
      if (sql.includes("INFORMATION_SCHEMA")) return rowsResponse(schemaFields, schema);
      if (sql.includes("dim_semantic_metric_catalog`"))
        return rowsResponse(payloadFields, [
          { payload: JSON.stringify(Object.values(publishedMetric("order_net_revenue"))) },
        ]);
      return rowsResponse(payloadFields, [{ payload: JSON.stringify(observation) }]);
    },
  });
  vi.stubEnv("APP_STORE_ID", "store-a");
  const [a, b] = await Promise.all([
    loadReportMetadata("store-a", ["obt_orders", "obt_orders"]),
    loadReportMetadata("store-a", ["obt_orders"]),
  ]);
  expect(a).toBe(b);
  expect(a.sources[0]).toMatchObject({
    observedDate: "2026-10-22",
    freshness: "unknown",
    completeness: "unknown",
    quality: "unknown",
  });
  expect(a.metrics.map((metric) => metric.metric_name)).toEqual(["order_net_revenue"]);
  expect(a.metrics[0]?.metric_category).toBeNull();
  const submits = fake.calls.filter((call) => call.kind === "submit");
  expect(submits).toHaveLength(3);
  const sqls = submits.map((call) => (call.body as { query: string }).query);
  const catalogSql = sqls.find((sql) => sql.includes("dim_semantic_metric_catalog`"));
  const sourcesSql = sqls.find((sql) => sql.includes("JSON_QUERY_ARRAY(@sources)"));
  if (!catalogSql || !sourcesSql) throw new Error("Expected a catalog read and an observations read");
  // Absent optional columns hold their place in each row's array as NULL.
  expect(catalogSql).toContain(
    "JSON_ARRAY(metric_name, CAST(NULL AS STRING), CAST(NULL AS STRING), calculation, CAST(NULL AS STRING)",
  );
  expect(catalogSql.match(/CAST\(NULL AS STRING\)/g)).toHaveLength(14);
  expect(catalogSql).not.toContain("WHERE sm_store_id");
  expect(sourcesSql).toContain("WHERE sm_store_id = @store_id");
  expect(sourcesSql).not.toContain("column_sample_");
  expect(sourcesSql).not.toContain("column_null_percentage");
  // A later request on this isolate: every metadata read is served from the cache.
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  const again = await loadReportMetadata("store-a", ["obt_orders"]);
  expect(again.sources[0]?.observedDate).toBe("2026-10-22");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(3);
});
it("a slow read finishes for the page that needs it; a status line stops waiting without cancelling it", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const fake = await goLive({
    submit: async (call) => {
      const sql = (call.body as { query: string }).query;
      if (sql.includes("INFORMATION_SCHEMA")) return rowsResponse(schemaFields, schema);
      if (sql.includes("dim_semantic_metric_catalog`")) return rowsResponse(payloadFields, []);
      await held;
      return rowsResponse(payloadFields, [{ payload: JSON.stringify(observation) }]);
    },
  });
  const page = loadReportMetadata("store-a", ["obt_orders"]);
  const status = await loadReportMetadata("store-a", ["obt_orders"], { waitMs: 5 });
  expect(status.sources[0]).toMatchObject({ metadata: "unknown", observedDate: null });
  release();
  expect((await page).sources[0]).toMatchObject({ metadata: "accessible", observedDate: "2026-10-22" });
  expect(fake.calls.filter((call) => call.kind === "cancel")).toHaveLength(0);
  // The next request's status line reads what the finished read cached, within its real budget:
  // a cached read is still asynchronous, and a few milliseconds lose to a busy machine.
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  const next = await loadReportMetadata("store-a", ["obt_orders"], { waitMs: METADATA_WAIT_MS });
  expect(next.sources[0]?.observedDate).toBe("2026-10-22");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(3);
});
it("a status line that stops waiting names an experimental source as asked, without waiting on the dictionary", async () => {
  const journeys = "obt_purchase_journeys_with_mta_models";
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const fake = await goLive({
    submit: async (call) => {
      if (isExperimentalLookup(call)) {
        await held;
        return documentedIn("journeys_lane_b");
      }
      const sql = (call.body as { query: string }).query;
      if (sql.includes("INFORMATION_SCHEMA")) return rowsResponse(schemaFields, schema);
      if (sql.includes("dim_semantic_metric_catalog`")) return rowsResponse(payloadFields, []);
      return rowsResponse(payloadFields, [
        { payload: JSON.stringify({ ...observation, dataset: "journeys_lane_b", relation: journeys }) },
      ]);
    },
  });
  const page = loadReportMetadata("store-a", ["experimental." + journeys]);
  const status = await loadReportMetadata("store-a", ["experimental." + journeys], { waitMs: 5 });
  expect(status.sources[0]).toMatchObject({ dataset: "experimental", relation: journeys, metadata: "unknown" });
  release();
  expect((await page).sources[0]).toMatchObject({
    dataset: "journeys_lane_b",
    relation: journeys,
    metadata: "accessible",
  });
  expect(fake.calls.filter((call) => call.kind === "cancel")).toHaveLength(0);
});
it("observes an experimental source in the dataset the dictionary documents, and none when it documents none", async () => {
  const journeys = "obt_purchase_journeys_with_mta_models";
  for (const datasets of [["journeys_lane_b"], []]) {
    resetQueryCache();
    const fake = await goLive({
      submit: (call) => {
        if (isExperimentalLookup(call)) return documentedIn(...datasets);
        const sql = (call.body as { query: string }).query;
        if (sql.includes("INFORMATION_SCHEMA")) return rowsResponse(schemaFields, schema);
        if (sql.includes("dim_semantic_metric_catalog`")) return rowsResponse(payloadFields, []);
        return rowsResponse(payloadFields, [
          { payload: JSON.stringify({ ...observation, dataset: "journeys_lane_b", relation: journeys }) },
          { payload: JSON.stringify(observation) },
        ]);
      },
    });
    const result = await loadReportMetadata("store-a", ["experimental." + journeys, "obt_orders"]);
    const observed = fake
      .submitted()
      .find((query) => query.query.includes("JSON_QUERY_ARRAY(@sources)"))
      ?.queryParameters.find((param) => param.name === "sources")?.parameterValue.value;
    expect(result.sources[1]).toMatchObject({ dataset: "sm_transformed_v2", observedDate: "2026-10-22" });
    if (datasets.length) {
      expect(result.sources[0]).toMatchObject({
        dataset: "journeys_lane_b",
        relation: journeys,
        metadata: "accessible",
      });
      expect(JSON.parse(observed ?? "[]")).toContainEqual(["journeys_lane_b", journeys]);
    } else {
      // No dataset is guessed: the source reads as missing metadata, and no observation names it.
      expect(result.sources[0]).toMatchObject({ dataset: "experimental", relation: journeys, metadata: "missing" });
      expect(result.sources[0]?.observedDate).toBeNull();
      expect(JSON.parse(observed ?? "[]")).toEqual([["sm_transformed_v2", "obt_orders"]]);
    }
  }
});
it("permission failure stays denied, does not retry a smaller schema, and does not substitute samples", async () => {
  const fake = await goLive({ submit: () => googleError(403, "accessDenied") });
  const result = await loadReportMetadata("store-a", ["obt_orders"]);
  expect(result.mode).toBe("live");
  expect(result.catalog).toBe("denied");
  expect(result.sources[0]?.metadata).toBe("denied");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
});
it("present incompatible types are incompatible rather than absent optional fields", async () => {
  const fake = await goLive({
    submit: () =>
      rowsResponse(schemaFields, [
        ...schema,
        { table_name: "dim_semantic_metric_catalog", column_name: "value_format", data_type: "INT64" },
      ]),
  });
  const { warehouse } = await requireViewer({ live: true, storeId: "store-a" });
  const query = vi.spyOn(warehouse, "query");
  expect((await loadReportMetadata("store-a", ["obt_orders"])).catalog).toBe("incompatible");
  expect(query.mock.calls.map(([request]) => request.name)).toEqual(["report_metadata_schema"]);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
});
it("refuses another store before metadata reads", async () => {
  const fake = await goLive({});
  vi.stubEnv("APP_STORE_ID", "store-b");
  await expect(loadReportMetadata("store-a", ["obt_orders"])).rejects.toThrow("This store is not available");
  expect(fake.calls).toHaveLength(0);
});
it("does not emit an unhandled rejection when a waitMs caller returns before readMetadata rejects", async () => {
  const journeys = "obt_purchase_journeys_with_mta_models";
  let rejectLookup = (_error: Error) => {};
  const pending = new Promise<never>((_, reject) => (rejectLookup = reject));
  await goLive({ submit: () => rowsResponse([], []) });
  const { warehouse } = await requireViewer({ live: true, storeId: "store-a" });
  vi.spyOn(warehouse, "query").mockImplementationOnce(() => pending);
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const status = await loadReportMetadata("store-a", ["experimental." + journeys], { waitMs: 5 });
    expect(status.sources[0]).toMatchObject({ dataset: "experimental", relation: journeys, metadata: "unknown" });
    rejectLookup(new Error("unexpected lookup failure"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
