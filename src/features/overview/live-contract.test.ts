/** Overview's live path end to end against the fake BigQuery. */
import { describe, expect, it, vi } from "vitest";
import { datesInRange, rangeLength } from "@/lib/filters";
import type { SubmittedQuery } from "../../../tests/fake-bigquery/fake-bigquery";
import { expectEveryQueryScopedTo, goLive, rowsResponse } from "../../../tests/helpers/live";

const FIELDS = [
  ...["total_gross", "total_discounts", "total_refunds"].map((name) => ({ name, type: "NUMERIC" })),
  { name: "date", type: "DATE" },
  { name: "period_date", type: "DATE" },
  { name: "period_net_revenue", type: "NUMERIC" },
  { name: "period_order_count", type: "FLOAT" },
  { name: "period_website_sessions", type: "INTEGER" },
  { name: "period_ad_spend", type: "NUMERIC" },
  { name: "net_revenue", type: "NUMERIC" },
  { name: "order_count", type: "FLOAT" },
  { name: "website_sessions", type: "INTEGER" },
  { name: "ad_spend", type: "NUMERIC" },
  { name: "total_net_revenue", type: "NUMERIC" },
  { name: "total_order_count", type: "FLOAT" },
  { name: "total_website_sessions", type: "INTEGER" },
  { name: "total_ad_spend", type: "NUMERIC" },
  { name: "total_first_revenue", type: "NUMERIC" },
  { name: "total_first_orders", type: "FLOAT" },
  { name: "total_repeat_revenue", type: "NUMERIC" },
  { name: "total_repeat_orders", type: "FLOAT" },
  { name: "latest_date", type: "DATE" },
];
// NUMERIC money stays exact text, even past float precision.
const MONEY = {
  period_date: "2026-09-01",
  period_net_revenue: "0.3",
  period_order_count: "20.5",
  period_website_sessions: "9007199254741000",
  period_ad_spend: "123456789012345678.123456789",
  net_revenue: "0.1",
  ad_spend: "0.2",
  total_net_revenue: "0.3",
  total_ad_spend: "123456789012345678.123456789",
  total_first_revenue: "123456789012345678.123456789",
  total_first_orders: "1.5",
  total_repeat_revenue: "-0.01",
  total_repeat_orders: null,
};
const FILTERS = { storeId: "store-1", range: { from: "2026-09-01", to: "2026-09-02" } };

describe("overview, live", () => {
  it("uses a fixed calendar expression and parameterizes the sales channel for both periods", async () => {
    const fake = await goLive({ submit: () => rowsResponse(FIELDS, []) });
    const { getOverviewReport } = await import("./queries");
    const channel = "online_dtc' OR TRUE --";
    await getOverviewReport({ ...FILTERS, channel, grain: "week" }, [{ from: "2025-09-01", to: "2025-09-02" }, null]);
    for (const body of fake.submitted()) {
      expect(body.query).toContain("DATE_TRUNC(date, WEEK(MONDAY))");
      expect(body.query).toContain("SUM(net_revenue) OVER period");
      expect(body.query).toContain("MAX(date) OVER () AS latest_date");
      // One contribution per valid sales channel: no ranked remainder to bound.
      expect(body.query).toContain("ARRAY_AGG(STRUCT(channel, revenue) ORDER BY channel)) FROM contributions");
      expect(body.query).not.toContain(channel);
      expect(body.queryParameters).toContainEqual({
        name: "channel",
        parameterType: { type: "STRING" },
        parameterValue: { value: channel },
      });
    }
  });
  it("queries comparison periods separately with identical store scope and exact SQL totals", async () => {
    const fake = await goLive({
      submit: (call) => {
        const body = call.body as SubmittedQuery;
        const from = body.queryParameters.find((param) => param.name === "start_date")?.parameterValue.value;
        if (!from) throw new Error("Missing start_date parameter");
        const revenue = from === "2026-09-01" ? "100.01" : "80.01";
        return rowsResponse(FIELDS, [{ date: from, latest_date: from, ...MONEY, total_net_revenue: revenue }]);
      },
    });
    const { getOverviewReport } = await import("./queries");
    const report = await getOverviewReport(FILTERS, [{ from: "2025-09-01", to: "2025-09-02" }, null]);
    expect(report.current.totals?.netRevenue).toBe("100.01");
    expect(report.baselines[0]?.data?.totals?.netRevenue).toBe("80.01");
    expect(report.coverage).toEqual({
      latest_date: "2026-09-01",
      previous_latest_date: "2025-09-01",
      second_latest_date: null,
      earliest_date: "2026-09-01",
      previous_earliest_date: "2025-09-01",
      second_earliest_date: null,
    });
    const bodies = fake.submitted();
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.query).toBe(bodies[1]?.query);
    const parameters = bodies.map((body) =>
      Object.fromEntries(body.queryParameters.map((param) => [param.name, param.parameterValue.value])),
    );
    expect(parameters).toEqual(
      expect.arrayContaining([
        { store_id: "store-1", channel: "", start_date: "2026-09-01", end_date: "2026-09-02" },
        { store_id: "store-1", channel: "", start_date: "2025-09-01", end_date: "2025-09-02" },
      ]),
    );
  });

  it("makes only one query when comparison is off", async () => {
    const fake = await goLive({ submit: () => rowsResponse(FIELDS, []) });
    const { getOverviewReport } = await import("./queries");
    const report = await getOverviewReport(FILTERS, [null, null]);
    expect(report.baselines).toEqual([null, null]);
    expect(report.coverage.previous_latest_date).toBeNull();
    expect(fake.count("submit")).toBe(1);
  });

  it.each([
    {
      range: { from: "2025-01-01", to: "2025-03-31" },
      baseline: { from: "2024-01-01", to: "2024-03-31" },
      length: 90,
      baselineLength: 91,
    },
    {
      range: { from: "2025-01-01", to: "2026-01-01" },
      baseline: { from: "2024-01-01", to: "2025-01-01" },
      length: 366,
      baselineLength: 367,
    },
  ])(
    "keeps a $length-day range's year comparison across Feb 29",
    async ({ range, baseline, length, baselineLength }) => {
      await goLive({
        submit: (call) => {
          const values = Object.fromEntries(
            (call.body as SubmittedQuery).queryParameters.map((param) => [param.name, param.parameterValue.value]),
          );
          const dates = datesInRange({ from: values.start_date ?? "", to: values.end_date ?? "" });
          return rowsResponse(
            FIELDS,
            dates.map((date) => ({ date, ...MONEY, period_date: date })),
          );
        },
      });
      const { getOverviewReport } = await import("./queries");
      expect(rangeLength(range)).toBe(length);
      const report = await getOverviewReport({ ...FILTERS, range }, [baseline, null]);
      expect(report.baselines[0]?.error).toBeNull();
      expect(report.baselines[0]?.data?.days).toHaveLength(baselineLength);
    },
  );

  it("keeps the current report when comparison data is truncated", async () => {
    await goLive({
      submit: (call) => {
        const body = call.body as SubmittedQuery;
        const from = body.queryParameters.find((param) => param.name === "start_date")?.parameterValue.value;
        if (!from) throw new Error("Missing start_date parameter");
        if (from === "2025-09-01")
          return rowsResponse(FIELDS, [], {
            pageToken: "more",
            rows: Array.from({ length: 100 }, () => ({ f: FIELDS.map(() => ({ v: "1" })) })),
          });
        return rowsResponse(FIELDS, [{ date: from, ...MONEY }]);
      },
    });
    const { getOverviewReport } = await import("./queries");
    const report = await getOverviewReport(FILTERS, [{ from: "2025-09-01", to: "2025-09-02" }, null]);
    expect(report.current.totals?.netRevenue).toBe("0.3");
    expect(report.baselines[0]?.data).toBeNull();
    expect(report.baselines[0]?.error).toMatchObject({ kind: "result_too_large" });
    expect(report.coverage.previous_latest_date).toBeNull();
  });

  it("does not turn an empty baseline into zero totals", async () => {
    await goLive({ submit: () => rowsResponse(FIELDS, []) });
    const { getOverviewReport } = await import("./queries");
    const report = await getOverviewReport(FILTERS, [{ from: "2025-09-01", to: "2025-09-02" }, null]);
    expect(report.baselines[0]).toEqual({
      data: {
        days: [],
        summaries: [],
        totals: null,
        purchases: null,
        revenue: null,
        latestDate: null,
        earliestDate: null,
      },
      error: null,
    });
    expect(report.coverage).toEqual({
      latest_date: null,
      previous_latest_date: null,
      second_latest_date: null,
      earliest_date: null,
      previous_earliest_date: null,
      second_earliest_date: null,
    });
  });

  it("queries one store and range, and decodes exact totals", async () => {
    const fake = await goLive({
      submit: () =>
        rowsResponse(FIELDS, [
          {
            ...MONEY,
            date: "2026-09-01",
            order_count: "10.5",
            website_sessions: "9007199254740993",
            total_order_count: "20.5",
            total_website_sessions: "9007199254741000",
          },
          {
            ...MONEY,
            date: "2026-09-02",
            order_count: "10",
            website_sessions: "7",
            total_order_count: "20.5",
            total_website_sessions: "9007199254741000",
          },
        ]),
    });
    const { getOverview } = await import("./queries");
    const data = await getOverview(FILTERS);
    expect(data.totals).toEqual({
      netRevenue: "0.3",
      orders: 20.5,
      sessions: 9_007_199_254_741_000n,
      adSpend: "123456789012345678.123456789",
    });
    expect(data.summaries[0]?.netRevenue).toBe("0.3");
    expect(data.purchases).toEqual({
      first: { netRevenue: "123456789012345678.123456789", orders: 1.5 },
      repeat: { netRevenue: "-0.01", orders: null },
    });
    expect(data.summaries[0]?.sessions).toBe(9_007_199_254_741_000n);
    expect(data.days[0]?.sessions).toBe(9_007_199_254_740_993n);

    const submit = fake.submitted(0);
    expect(submit.query).toContain("`sm-demotenant.sm_transformed_v2.rpt_executive_summary_daily`");
    expect(submit.query).toContain("sm_store_id = @store_id");
    for (const [column, alias] of [
      ["new_customer_order_net_revenue", "first_revenue"],
      ["new_customer_order_count", "first_orders"],
      ["repeat_customer_order_net_revenue", "repeat_revenue"],
      ["repeat_customer_order_count", "repeat_orders"],
    ]) {
      expect(submit.query).toContain(`SUM(${column}) AS ${alias}`);
      expect(submit.query).toContain(`SUM(${alias}) OVER () AS total_${alias}`);
    }
    expect(submit.queryParameters).toEqual([
      { name: "store_id", parameterType: { type: "STRING" }, parameterValue: { value: "store-1" } },
      { name: "start_date", parameterType: { type: "DATE" }, parameterValue: { value: "2026-09-01" } },
      { name: "end_date", parameterType: { type: "DATE" }, parameterValue: { value: "2026-09-02" } },
      { name: "channel", parameterType: { type: "STRING" }, parameterValue: { value: "" } },
    ]);
    expect(submit.labels.sm_query).toBe("overview_daily");
  });

  it("treats truncation as an error rather than a smaller total", async () => {
    await goLive({
      submit: () =>
        rowsResponse(FIELDS, [], {
          pageToken: "more",
          rows: Array.from({ length: 100 }, () => ({ f: FIELDS.map(() => ({ v: "1" })) })),
        }),
    });
    const { getOverview } = await import("./queries");
    await expect(getOverview(FILTERS)).rejects.toMatchObject({ kind: "result_too_large" });
  });

  it("names the column when the relation changed shape", async () => {
    await goLive({
      submit: () =>
        rowsResponse(FIELDS, [
          {
            date: "2026-09-01",
            order_count: "1",
            ...MONEY,
            website_sessions: "1.5",
            total_order_count: "1",
            total_website_sessions: "1",
          },
        ]),
    });
    const { getOverview } = await import("./queries");
    await expect(getOverview(FILTERS)).rejects.toMatchObject({
      kind: "incompatible_schema",
      column: "website_sessions",
    });
  });
});

// Exercise direct calls as well as pages: middleware cannot be the store boundary.
it("refuses another store in dispatch and live loaders before any warehouse call", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", "allowed-store");
  const { getOverview } = await import("./queries");
  const { queryOverview } = await import("./bigquery");
  await expect(getOverview(FILTERS)).rejects.toThrow("This store is not available");
  await expect(queryOverview(FILTERS)).rejects.toThrow("This store is not available");
  expect(fake.calls).toHaveLength(0);
});

it("allows the fixed store and keeps every SQL read scoped to it", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", FILTERS.storeId);
  const { getOverview } = await import("./queries");
  await getOverview(FILTERS);
  expectEveryQueryScopedTo(fake, FILTERS.storeId);
});
