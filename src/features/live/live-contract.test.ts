import { expect, it, vi } from "vitest";
import { goLive, rowsResponse, withStores } from "../../../tests/helpers/live";
import { googleError } from "../../../tests/fake-bigquery/fake-bigquery";
import { findStoreScopeGaps } from "../../../scripts/lib/store-scope";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { appConfig } from "@/app.config";
import { VALUE_FORMATS } from "@/lib/metric-binding";
import { LIVE_TABLE, PACING_METRICS, liveMetrics, liveReaders } from "./sql";

const scopeFields = [
  { name: "sm_store_id", type: "STRING" },
  { name: "built_at", type: "TIMESTAMP" },
];
const isScope = (query: string) => query.includes("AS built_at");

it("binds the contract readers to the stores with Live, keeps input in parameters, and fences cached reads", async () => {
  const fake = await goLive({
    submit: withStores(
      (call) => {
        const query = (call.body as { query: string }).query;
        if (isScope(query))
          return rowsResponse(scopeFields, [{ sm_store_id: "store-1", built_at: "1765900000000000" }]);
        return rowsResponse([], []);
      },
      ["store-1", "store-2"],
    ),
  });
  const { getLiveToday, getLiveHours } = await import("./queries");
  const today = await getLiveToday(null, ["online_dtc"]);
  await getLiveHours(null, ["online_dtc"]);
  expect(today.stores.map((store) => store.id)).toEqual(["store-1"]);
  expect(today.excluded.map((store) => store.id)).toEqual(["store-2"]);
  const reads = fake.submitted().filter((body) => body.query.includes("@store_ids") && !isScope(body.query));
  expect(reads).toHaveLength(2);
  for (const body of reads) {
    expect(body.query).not.toContain("store-1");
    expect(body.query).not.toContain("${");
    expect(body.query).toContain(LIVE_TABLE);
    expect(body.query).toContain("CURRENT_TIMESTAMP()");
    expect(body.queryParameters).toContainEqual({
      name: "store_ids",
      parameterType: { type: "STRING" },
      parameterValue: { value: '["store-1"]' },
    });
    expect(body.queryParameters).toContainEqual({
      name: "channels",
      parameterType: { type: "STRING" },
      parameterValue: { value: '["online_dtc"]' },
    });
  }
  const hours = reads.find((body) => body.query.includes("cumulative_value"));
  expect(hours?.query).toContain(`metric_name IN (${PACING_METRICS.map((metric) => `'${metric}'`).join(", ")})`);
});

it("rejects portfolio reads and other stores in a fixed-store deployment before querying", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", "allowed");
  const { getLiveToday, getLiveHours } = await import("./queries");
  const { queryLiveToday, queryLiveHours } = await import("./bigquery");
  for (const id of [null, "other"]) {
    await expect(getLiveToday(id, [])).rejects.toThrow("This store is not available");
    await expect(queryLiveToday(id, [])).rejects.toThrow("This store is not available");
    await expect(getLiveHours(id, [])).rejects.toThrow("This store is not available");
    await expect(queryLiveHours(id, [])).rejects.toThrow("This store is not available");
  }
  expect(fake.calls).toHaveLength(0);
});

it("requires each read of the delivered table to keep its own store predicate", () => {
  const path = "src/features/live/bigquery.ts";
  const text = readFileSync(path, "utf8");
  expect(findStoreScopeGaps([{ path, text }])).toEqual([]);
  const predicates = [...text.matchAll(/\bsm_store_id IN UNNEST\(JSON_VALUE_ARRAY\(@store_ids\)\)/g)];
  expect(predicates).toHaveLength(2);
  for (const match of predicates) {
    expect(
      findStoreScopeGaps([
        { path, text: text.slice(0, match.index) + "TRUE" + text.slice(match.index + match[0].length) },
      ]).length,
    ).toBeGreaterThan(0);
  }
});

it("treats a missing table or a store absent from it as no Live, and reads no panels", async () => {
  for (const scope of [() => googleError(404, "notFound"), () => rowsResponse(scopeFields, [])]) {
    const fake = await goLive({
      submit: withStores(
        (call) => (isScope((call.body as { query: string }).query) ? scope() : rowsResponse([], [])),
        ["store-1", "store-2"],
      ),
    });
    const { queryLiveToday, queryLiveHours } = await import("./bigquery");
    const today = await queryLiveToday("store-1", []);
    expect(today.rows).toEqual([]);
    expect(today.stores).toEqual([]);
    expect(today.excluded.map((store) => store.id)).toEqual(["store-1"]);
    expect(await queryLiveHours("store-1", [])).toEqual({ rows: [], stores: [] });
    const panelReads = fake.submitted().filter((body) => body.query.includes("@store_ids") && !isScope(body.query));
    expect(panelReads).toHaveLength(0);
  }
});

it("shows only published Live metrics, in formats the app knows, and gates the page on the contract's table", async () => {
  const { liveCards } = await import("./page");
  for (const card of Object.values(liveCards).flat()) {
    const metric = liveMetrics.get(card.metric);
    expect(metric, card.metric).toBeDefined();
    expect(VALUE_FORMATS).toContain(metric?.value_format);
  }
  for (const metric of PACING_METRICS)
    expect(liveReaders.templates.reader_hourly).toContain(`'${metric}' as metric_name`);
  const live = appConfig.nav.find((item) => item.href === "/live");
  expect(live?.requirement?.relation).toBe(liveReaders.relation);
  const columns = liveReaders.columns.map((column) => column.name);
  for (const field of live?.requirement?.fields ?? []) expect(columns).toContain(field);
  for (const metric of live?.metrics ?? []) expect(liveMetrics.has(metric), metric).toBe(true);
});

it("ignores ?scope=all on a fixed-store deployment and suppresses Core dictionary status on /live", async () => {
  await goLive({ submit: () => rowsResponse([], []) });
  const { default: LivePage } = await import("./page");

  vi.stubEnv("APP_STORE_ID", "allowed");
  const fixedEl = (await LivePage({
    searchParams: Promise.resolve({ scope: "all" }),
  })) as ReactElement<{ allStores?: boolean; showDataStatus?: boolean; freshnessNote?: string }>;
  expect(fixedEl.props.allStores).toBe(false);
  expect(fixedEl.props.showDataStatus).toBe(false);
  expect(fixedEl.props.freshnessNote).toBeTruthy();

  vi.stubEnv("APP_STORE_ID", "");
  const multiEl = (await LivePage({
    searchParams: Promise.resolve({ scope: "all" }),
  })) as ReactElement<{ allStores?: boolean; showDataStatus?: boolean }>;
  expect(multiEl.props.allStores).toBe(true);
  expect(multiEl.props.showDataStatus).toBe(false);
});
