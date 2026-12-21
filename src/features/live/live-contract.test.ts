import { expect, it, vi } from "vitest";
import { goLive, rowsResponse, withStores } from "../../../tests/helpers/live";
import { googleError, JOB, type SubmittedQuery } from "../../../tests/fake-bigquery/fake-bigquery";
import { findStoreScopeGaps } from "../../../scripts/lib/store-scope";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { appConfig } from "@/app.config";
import { VALUE_FORMATS } from "@/lib/metric-binding";
import { LIVE_TABLE, PACING_METRICS, liveMetrics, liveReaders } from "./sql";

// The lead chart's measure menu reads the URL; a server render has none.
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => "/live" }));

const scopeFields = [
  { name: "sm_store_id", type: "STRING" },
  { name: "built_at", type: "TIMESTAMP" },
];
const isScope = (query: string) => query.includes("AS built_at");
const todayFields = [
  { name: "sm_store_id", type: "STRING" },
  { name: "date", type: "DATE" },
  { name: "store_timezone", type: "STRING" },
  { name: "store_currency_code", type: "STRING" },
  { name: "table_built_at", type: "TIMESTAMP" },
  { name: "metric_name", type: "STRING" },
  { name: "value", type: "NUMERIC" },
  { name: "state", type: "STRING" },
  { name: "reason", type: "STRING" },
  { name: "captured_through", type: "TIMESTAMP" },
  { name: "prior_day_value", type: "NUMERIC" },
  { name: "prior_week_value", type: "NUMERIC" },
];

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
  expect(hours?.query).toContain("AND cumulative_value IS NOT NULL");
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
  const missingTable = `Not found: Table sm-demotenant:sm_transformed_v2.${LIVE_TABLE} was not found in location US`;
  for (const scope of [() => googleError(404, "notFound", missingTable), () => rowsResponse(scopeFields, [])]) {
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

it("propagates a missing BigQuery job while polling the Live scope", async () => {
  await goLive({
    submit: withStores(() => rowsResponse([], [], { jobComplete: false })),
    poll: () => googleError(404, "notFound"),
  });
  const { queryLiveToday } = await import("./bigquery");
  await expect(queryLiveToday("store-1", [])).rejects.toMatchObject({
    kind: "not_found",
    job: JOB,
  });
});

it.each([
  () => Response.json({}, { status: 404 }),
  () => googleError(404, "notFound", "Not found: Dataset sm-demotenant:sm_transformed_v2"),
  () =>
    googleError(
      404,
      "notFound",
      "Not found: Table sm-demotenant:sm_transformed_v2.dependency was not found in location US",
    ),
])("propagates other 404s when submitting the Live scope (%#)", async (response) => {
  await goLive({ submit: withStores(response) });
  const { queryLiveToday } = await import("./bigquery");
  await expect(queryLiveToday("store-1", [])).rejects.toMatchObject({ kind: "not_found" });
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

it("renders accurate pacing empty copy when hourly rows are unavailable for stale or unconnected orders", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  for (const [reason, expectedText] of [
    ["stale", "Live pacing for store-1 is delayed. It resumes with the next hourly update."],
    ["no_source", "Live pacing for store-1 is unavailable. Needs Shopify connected in SourceMedium."],
    ["not_yet_captured", "Today&#x27;s first hours for store-1 arrive within the hour."],
  ] as const) {
    await goLive({
      submit: withStores(
        (call) => {
          const query = (call.body as { query: string }).query;
          if (isScope(query))
            return rowsResponse(scopeFields, [{ sm_store_id: "store-1", built_at: "1765900000000000" }]);
          if (query.includes("cumulative_value")) return rowsResponse([], []);
          return rowsResponse(todayFields, [
            {
              sm_store_id: "store-1",
              date: "2026-12-16",
              store_timezone: "America/New_York",
              store_currency_code: "USD",
              table_built_at: "1765900000000000",
              metric_name: "order_count_summary",
              value: null,
              state: "unavailable",
              reason,
              captured_through: null,
              prior_day_value: null,
              prior_week_value: null,
            },
          ]);
        },
        ["store-1"],
      ),
    });
    const { Pacing } = await import("./page");
    const html = renderToStaticMarkup(await Pacing({ storeId: "store-1", channel: "all", daysAgo: 7 }));
    expect(html).toContain(expectedText);
    expect(html).not.toContain("so far");
    if (reason !== "not_yet_captured") expect(html).not.toContain("arrive within the hour");
  }
});

const hourFields = [
  { name: "sm_store_id", type: "STRING" },
  { name: "date", type: "DATE" },
  { name: "hour_start_local_datetime", type: "STRING" },
  { name: "hour_start_at", type: "TIMESTAMP" },
  { name: "store_timezone", type: "STRING" },
  { name: "store_currency_code", type: "STRING" },
  { name: "metric_name", type: "STRING" },
  { name: "state", type: "STRING" },
  { name: "value", type: "NUMERIC" },
  { name: "cumulative_value", type: "NUMERIC" },
  { name: "prior_day_cumulative_value", type: "NUMERIC" },
  { name: "prior_week_cumulative_value", type: "NUMERIC" },
];
const sampleHourRows = PACING_METRICS.map((metric_name) => ({
  sm_store_id: "store-1",
  date: "2026-12-16",
  hour_start_local_datetime: "2026-12-16T09:00:00",
  hour_start_at: "1765893600000000",
  store_timezone: "America/New_York",
  store_currency_code: "USD",
  metric_name,
  state: "ready",
  value: "100",
  cumulative_value: "100",
  prior_day_cumulative_value: "90",
  prior_week_cumulative_value: "80",
}));

it("returns full curves for 50 stores late in the day without exceeding the warehouse row limit", async () => {
  const ids = Array.from({ length: 50 }, (_, i) => "store-" + i);
  const batches: string[][] = [];
  await goLive({
    submit: withStores((call) => {
      const body = call.body as SubmittedQuery;
      if (isScope(body.query))
        return rowsResponse(
          scopeFields,
          ids.map((sm_store_id) => ({ sm_store_id, built_at: "1765900000000000" })),
        );
      const param = body.queryParameters.find((p) => p.name === "store_ids");
      const batch: string[] = JSON.parse(param?.parameterValue.value ?? "[]");
      batches.push(batch);
      return rowsResponse(
        hourFields,
        batch.flatMap((sm_store_id) =>
          Array.from({ length: 24 }, (_, hour) =>
            sampleHourRows.map((row) => ({
              ...row,
              sm_store_id,
              hour_start_local_datetime: "2026-12-16T" + String(hour).padStart(2, "0") + ":00:00",
            })),
          ).flat(),
        ),
      );
    }, ids),
  });
  const { getLiveHours } = await import("./queries");
  const { rows } = await getLiveHours(null, []);
  expect(batches).toHaveLength(2);
  expect(batches.flat().sort()).toEqual(ids.sort());
  expect(rows).toHaveLength(50 * 24 * PACING_METRICS.length);
});

it("draws the lead chart from the hourly read, and degrades cleanly when live_today rejects", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  // 1. Hourly rows present, live_today rejects -> the chart renders without its headline.
  await goLive({
    submit: withStores(
      (call) => {
        const body = call.body as { query: string; labels?: Record<string, string> };
        if (isScope(body.query))
          return rowsResponse(scopeFields, [{ sm_store_id: "store-1", built_at: "1765900000000000" }]);
        if (body.query.includes("cumulative_value")) return rowsResponse(hourFields, sampleHourRows);
        return googleError(400, "invalidQuery", "live_today failed");
      },
      ["store-1"],
    ),
  });
  const { Pacing } = await import("./page");
  const chartHtml = renderToStaticMarkup(await Pacing({ storeId: "store-1", channel: "all", daysAgo: 7 }));
  expect(chartHtml).toContain('data-agent-target="Gross after discounts so far"');
  expect(chartHtml).toContain("Today against Dec 9 at the same time of day.");
  expect(chartHtml).not.toContain('data-slot="kpi-delta"');

  // The daily read sets today's value and its full change over the chart.
  await goLive({
    submit: withStores(
      (call) => {
        const body = call.body as { query: string };
        if (isScope(body.query))
          return rowsResponse(scopeFields, [{ sm_store_id: "store-1", built_at: "1765900000000000" }]);
        if (body.query.includes("cumulative_value")) return rowsResponse(hourFields, sampleHourRows);
        return rowsResponse(todayFields, [
          {
            sm_store_id: "store-1",
            date: "2026-12-16",
            store_timezone: "America/New_York",
            store_currency_code: "USD",
            table_built_at: "1765900000000000",
            metric_name: "order_gross_revenue_after_discounts_summary",
            value: "100",
            state: "ready",
            reason: null,
            captured_through: "1765900000000000",
            prior_day_value: "90",
            prior_week_value: "80",
          },
        ]);
      },
      ["store-1"],
    ),
  });
  const headlineHtml = renderToStaticMarkup(await Pacing({ storeId: "store-1", channel: "all", daysAgo: 7 }));
  expect(headlineHtml).toContain("$100.00");
  expect(headlineHtml).toContain("+$20.00 (+25.00%)");
  expect(headlineHtml).toContain("vs Dec 9");

  // 2. Partial portfolio: store-1 has hourly rows, store-2 has none, live_today rejects -> store-1 renders charts, store-2 degrades cleanly.
  await goLive({
    submit: withStores(
      (call) => {
        const body = call.body as { query: string };
        if (isScope(body.query))
          return rowsResponse(scopeFields, [
            { sm_store_id: "store-1", built_at: "1765900000000000" },
            { sm_store_id: "store-2", built_at: "1765900000000000" },
          ]);
        if (body.query.includes("cumulative_value")) return rowsResponse(hourFields, sampleHourRows);
        return googleError(400, "invalidQuery", "live_today failed");
      },
      ["store-1", "store-2"],
    ),
  });
  const mixedHtml = renderToStaticMarkup(await Pacing({ storeId: null, channel: "all", daysAgo: 7 }));
  expect(mixedHtml).toContain('data-agent-target="Gross after discounts so far at store-1"');
  expect(mixedHtml).toContain("Live pacing is unavailable for store-2 right now.");
  expect(mixedHtml).not.toContain("arrive within the hour");

  // 3. Empty hourly rows + live_today rejects -> generic unavailable message, not "arrive within the hour".
  await goLive({
    submit: withStores(
      (call) => {
        const body = call.body as { query: string };
        if (isScope(body.query))
          return rowsResponse(scopeFields, [{ sm_store_id: "store-1", built_at: "1765900000000000" }]);
        if (body.query.includes("cumulative_value")) return rowsResponse(hourFields, []);
        return googleError(400, "invalidQuery", "live_today failed");
      },
      ["store-1"],
    ),
  });
  const emptyErrorHtml = renderToStaticMarkup(await Pacing({ storeId: "store-1", channel: "all", daysAgo: 7 }));
  expect(emptyErrorHtml).toContain("Live pacing is unavailable for store-1 right now.");
  expect(emptyErrorHtml).not.toContain("so far");
  expect(emptyErrorHtml).not.toContain("arrive within the hour");

  // 4. Multi-store portfolio where both stores have pacing charts emits one shared hidden live_metric input.
  await goLive({
    submit: withStores(
      (call) => {
        const body = call.body as { query: string };
        if (isScope(body.query))
          return rowsResponse(scopeFields, [
            { sm_store_id: "store-1", built_at: "1765900000000000" },
            { sm_store_id: "store-2", built_at: "1765900000000000" },
          ]);
        if (body.query.includes("cumulative_value"))
          return rowsResponse(hourFields, [
            ...sampleHourRows,
            ...sampleHourRows.slice(0, 2).map((row) => ({ ...row, sm_store_id: "store-2" })),
          ]);
        return rowsResponse(todayFields, []);
      },
      ["store-1", "store-2"],
    ),
  });
  const multiHtml = renderToStaticMarkup(await Pacing({ storeId: null, channel: "all", daysAgo: 7 }));
  expect(multiHtml).toContain('data-agent-target="Gross after discounts so far at store-1"');
  expect(multiHtml).toContain('data-agent-target="Gross after discounts so far at store-2"');
  expect(multiHtml.match(/name="live_metric"/g)).toHaveLength(1);
});
