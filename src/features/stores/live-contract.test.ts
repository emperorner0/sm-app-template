import { expect, it, vi } from "vitest";
import { summaryMeasure } from "@/lib/data/channel-sql";
import { periodColumns } from "@/lib/data/period-sql";
import {
  goLive,
  rowsResponse,
  withStores,
  isStoreList,
  requestHeaders,
  ROSTER_FIELDS,
  storeRow,
} from "../../../tests/helpers/live";
import { hang, type FakeCall } from "../../../tests/fake-bigquery/fake-bigquery";

const fields = [
  { name: "sm_store_id", type: "STRING" },
  ...periodColumns(["revenue", "spend"]).map((name) => ({ name, type: "NUMERIC" })),
  ...periodColumns(["orders"]).map((name) => ({ name, type: "FLOAT64" })),
  ...periodColumns(["latest_date"]).map((name) => ({ name, type: "DATE" })),
];
const startFields = [
  { name: "sm_store_id", type: "STRING" },
  { name: "data_start", type: "DATE" },
];
const isStarts = (call: FakeCall) =>
  (call.body as { labels?: Record<string, string> }).labels?.sm_query === "store_data_starts";
/** Answers each store's first date with `starts`, and the period summary with `summary`. */
const summaryOr =
  (summary: () => Response, starts: Record<string, string | null>[] = []) =>
  (call: FakeCall) =>
    isStarts(call) ? rowsResponse(startFields, starts) : summary();
const range = { from: "2026-09-01", to: "2026-09-07" };
const baseline = { from: "2026-08-25", to: "2026-08-31" };
const id = "store\"\\' --";
const row = {
  sm_store_id: id,
  revenue: "9007199254740993.123456789",
  orders: "1.5",
  latest_date: "2026-09-06",
  previous_latest_date: "2026-08-31",
};

it("makes one bounded summary query for the canonical roster, preserves precision and missing stores", async () => {
  const fake = await goLive({
    submit: withStores(
      summaryOr(
        () => rowsResponse(fields, [row]),
        [
          { sm_store_id: id, data_start: "2016-01-11" },
          { sm_store_id: "empty-store", data_start: null },
        ],
      ),
      [id, "empty-store"],
    ),
  });
  const { getStoreComparison } = await import("./queries");
  const data = await getStoreComparison(range, [baseline, null]);
  expect(data).toHaveLength(2);
  expect(data[0]?.summary).toMatchObject({ revenue: row.revenue, orders: 1.5, latest_date: "2026-09-06" });
  expect(data[1]?.summary).toBeNull();
  expect(data.map((store) => store.dataStart)).toEqual(["2016-01-11", null]);
  // Each store's first date is its own roster-scoped query, keyed by the stores alone, not the dates.
  const starts = fake.calls.filter(isStarts).map((call) => call.body as { query: string; queryParameters: unknown[] });
  expect(starts).toHaveLength(1);
  expect(starts[0]?.query).toMatch(
    /^SELECT sm_store_id, MIN\(date\) AS data_start\s+FROM `[^`]+\.rpt_executive_summary_daily`\s+WHERE sm_store_id IN UNNEST\(JSON_VALUE_ARRAY\(@store_ids\)\)\s+GROUP BY sm_store_id$/,
  );
  expect(starts[0]?.queryParameters).toEqual([
    {
      name: "store_ids",
      parameterType: { type: "STRING" },
      parameterValue: { value: JSON.stringify([id, "empty-store"]) },
    },
  ]);
  const queries = fake.calls.filter((call) => call.kind === "submit" && !isStoreList(call) && !isStarts(call));
  expect(queries).toHaveLength(1);
  const body = queries[0]?.body as { query: string; queryParameters: unknown[]; maxResults: number };
  expect(body.query).toContain("sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids))");
  expect(body.query).toContain("GROUP BY sm_store_id");
  expect(body.query).not.toContain("OVER ()");
  expect(body.query).not.toContain(id);
  expect(body.queryParameters).toContainEqual({
    name: "store_ids",
    parameterType: { type: "STRING" },
    parameterValue: { value: JSON.stringify([id, "empty-store"]) },
  });
  // Revenue and orders count the catalog's valid sales channels; spend counts every row.
  expect(body.query).toContain(summaryMeasure("order_net_revenue"));
  expect(body.query).toContain(summaryMeasure("order_count"));
  expect(body.query).not.toMatch(/IF\([^\n]*, ad_spend, 0\)/);
  expect(body.queryParameters).toContainEqual({
    name: "baseline_from",
    parameterType: { type: "DATE" },
    parameterValue: { value: baseline.from },
  });
});
it("rejects fixed-store access at both exported boundaries without querying", async () => {
  const fake = await goLive({ submit: withStores(() => rowsResponse(fields, [])) });
  vi.stubEnv("APP_STORE_ID", "store-1");
  const { getStoreComparison } = await import("./queries");
  const { queryStoreComparison } = await import("./bigquery");
  await expect(getStoreComparison(range, [null, null])).rejects.toThrow("This store is not available");
  await expect(queryStoreComparison(range, [null, null])).rejects.toThrow("This store is not available");
  expect(fake.calls).toHaveLength(0);
});
it("requires an authenticated viewer before querying", async () => {
  const fake = await goLive({ submit: withStores(() => rowsResponse(fields, [])) });
  requestHeaders.current = new Headers();
  const { getStoreComparison } = await import("./queries");
  await expect(getStoreComparison(range, [null, null])).rejects.toThrow();
  expect(fake.calls).toHaveLength(0);
});
it("shows changes as before when the first dates cannot be read", async () => {
  await goLive({
    submit: withStores(
      (call) => (isStarts(call) ? new Response("unavailable", { status: 503 }) : rowsResponse(fields, [row])),
      [id],
    ),
  });
  const { getStoreComparison } = await import("./queries");
  const data = await getStoreComparison(range, [baseline, null]);
  expect(data.map((store) => [store.summary?.revenue, store.dataStart])).toEqual([[row.revenue, null]]);
});
it("keeps valid history and totals when another store has a malformed first date", async () => {
  await goLive({
    submit: withStores(
      summaryOr(
        () => rowsResponse(fields, [row]),
        [
          { sm_store_id: id, data_start: "invalid" },
          { sm_store_id: "other", data_start: "2026-08-31" },
        ],
      ),
      [id, "other"],
    ),
  });
  const { getStoreComparison } = await import("./queries");
  const data = await getStoreComparison(range, [baseline, null]);
  expect(data.map((store) => [store.summary?.revenue, store.dataStart])).toEqual([
    [row.revenue, null],
    [undefined, "2026-08-31"],
  ]);
});
it("skips the first dates when both comparisons are off", async () => {
  const fake = await goLive({
    submit: withStores(
      summaryOr(() => rowsResponse(fields, [row])),
      [id],
    ),
  });
  const { getStoreComparison } = await import("./queries");
  const data = await getStoreComparison(range, [null, null]);
  expect(data[0]?.summary?.revenue).toBe(row.revenue);
  expect(fake.calls.filter(isStarts)).toHaveLength(0);
});
it("skips the summary job for an empty roster", async () => {
  const fake = await goLive({ submit: withStores(() => rowsResponse(fields, []), []) });
  const { getStoreComparison } = await import("./queries");
  await expect(getStoreComparison(range, [null, null])).resolves.toEqual([]);
  expect(fake.calls.filter((call) => call.kind === "submit" && !isStoreList(call))).toHaveLength(0);
});
it("fails explicitly on truncation instead of publishing incomplete totals", async () => {
  await goLive({
    submit: withStores(() =>
      rowsResponse(
        fields,
        Array.from({ length: 50 }, () => row),
        { pageToken: "more" },
      ),
    ),
  });
  const { getStoreComparison } = await import("./queries");
  await expect(getStoreComparison(range, [null, null])).rejects.toMatchObject({ kind: "result_too_large" });
});

it("keeps each store's metadata currency on portfolio rows without summing unlike units", async () => {
  await goLive({
    submit: (call) =>
      isStoreList(call)
        ? rowsResponse(ROSTER_FIELDS, [
            storeRow("us", "UTC", "USD"),
            storeRow("ca", "UTC", "CAD"),
            storeRow("unknown", "UTC", null),
          ])
        : summaryOr(() =>
            rowsResponse(
              fields,
              ["us", "ca", "unknown"].map((sm_store_id) => ({ ...row, sm_store_id })),
            ),
          )(call),
  });
  const { getStoreComparison } = await import("./queries");
  const data = await getStoreComparison(range, [baseline, null]);
  expect(data.map(({ store, currency }) => [store.id, currency])).toEqual([
    ["us", "USD"],
    ["ca", "CAD"],
    ["unknown", null],
  ]);
  expect(data.map(({ summary }) => summary?.revenue)).toEqual([row.revenue, row.revenue, row.revenue]);
});

it("preserves the summary and marks history as timed out on a stalled first-date read", async () => {
  await goLive({
    submit: withStores((call, signal) => (isStarts(call) ? hang(signal) : rowsResponse(fields, [row])), [id]),
  });
  const { getStoreComparison } = await import("./queries");
  const [store] = await getStoreComparison(range, [baseline, null]);
  expect(store).toMatchObject({ summary: { revenue: row.revenue }, dataStart: null, historyTimedOut: true });
});
