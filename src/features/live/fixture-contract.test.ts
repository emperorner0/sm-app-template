import { expect, it } from "vitest";
import { sampleLiveHours, sampleLiveToday } from "./sample";
import { buildPacingCurve } from "./page";
import { SAMPLE_STORES } from "@/lib/sample/stores";
import { formatHourOffset } from "@/lib/format";

it("keeps sample sales, spend, MER and running totals consistent per store", () => {
  const stores = [SAMPLE_STORES[0]];
  const now = new Date("2026-12-11T19:00:00Z");
  const today = new Map(sampleLiveToday(stores, now).map((row) => [row.metric_name, row]));
  expect(today.get("order_count_summary")).toMatchObject({
    value: "42",
    prior_day_value: "40",
    prior_week_value: "36",
  });
  expect(today.get("order_gross_revenue_after_discounts_summary")?.value).toBe("4200");
  // New and repeat customers' orders add up to all orders, today and on each comparison day.
  for (const field of ["value", "prior_day_value", "prior_week_value"] as const)
    expect(
      Number(today.get("new_customer_order_count_summary")?.[field]) +
        Number(today.get("repeat_customer_order_count_summary")?.[field]),
    ).toBe(Number(today.get("order_count_summary")?.[field]));
  expect(today.get("order_discounts_summary")?.value).toBe("-400");
  expect(today.get("total_ad_spend_summary")?.value).toBe("600");
  expect(today.get("marketing_efficiency_ratio_gross_after_discounts_summary")?.value).toBe("7");
  expect(today.get("online_dtc_orders_per_website_session_summary")?.value).toBe("0.013333333");
  const hours = sampleLiveHours(stores, now);
  const sales = hours.filter((row) => row.metric_name === "order_gross_revenue_after_discounts_summary");
  expect(sales.at(-1)).toMatchObject({ cumulative_value: "4200", prior_week_cumulative_value: "3480" });
  expect(hours.filter((row) => row.metric_name === "order_count_summary").at(-1)?.cumulative_value).toBe("42");
  // Today runs through the current local hour.
  expect(sales.at(-1)?.hour_start_local_datetime.slice(11, 16)).toBe("14:00");
});

it("labels repeated local hours with distinct offsets", () => {
  expect(formatHourOffset("2026-11-01T05:00:00Z", "America/New_York")).toBe("GMT-4");
  expect(formatHourOffset("2026-11-01T06:00:00Z", "America/New_York")).toBe("GMT-5");
});

it("folds the fall-back hour into one row, as the delivered table does", () => {
  const rows = sampleLiveHours([SAMPLE_STORES[0]], new Date("2026-11-01T19:00:00Z")).filter(
    (row) => row.metric_name === "order_count_summary",
  );
  expect(rows.at(-1)?.cumulative_value).toBe("42");
  expect(rows.filter((row) => row.hour_start_local_datetime.includes("T01:00:00"))).toHaveLength(1);
  expect(new Set(rows.map((row) => row.hour_start_at.iso)).size).toBe(rows.length);
  expect(sampleLiveToday([SAMPLE_STORES[2]], new Date())).toEqual([]);
});

it("ticks show the hour alone, and keep the offset only on a day that changes it", () => {
  const store = SAMPLE_STORES[0]; // America/New_York
  const sales = (now: string) =>
    sampleLiveHours([store], new Date(now)).filter(
      (row) => row.metric_name === "order_gross_revenue_after_discounts_summary",
    );
  const plain = buildPacingCurve(sales("2026-12-11T19:00:00Z"), 7);
  // Hour 0 holds 2 of the 66 shape weights through 14:00 today, and 2 of 61 on the comparison day.
  expect(plain[0]).toMatchObject({ label: "00:00 (GMT-5)", axisLabel: "00:00", live: 127, core: 114 });
  expect(plain.at(-1)).toMatchObject({ live: 4200, core: 3480, live__display: "$4,200.00" });
  const fallBack = buildPacingCurve(sales("2026-11-01T19:00:00Z"), 1);
  const labels = fallBack.map((point) => point.label);
  expect(new Set(labels).size).toBe(labels.length);
  expect(fallBack.every((point) => point.axisLabel === undefined)).toBe(true);
});

it("filters sample sales and comparison curves by channel without narrowing ad spend or sessions", () => {
  const stores = [SAMPLE_STORES[0]];
  const now = new Date("2026-12-11T19:00:00Z");
  for (const [channel, gross] of [
    ["online_dtc", 3150],
    ["amazon", 1050],
    ["retail", 0],
  ] as const) {
    const today = new Map(sampleLiveToday(stores, now, [channel]).map((row) => [row.metric_name, row]));
    const metric = "order_gross_revenue_after_discounts_summary";
    const sales = today.get(metric);
    expect(sales?.value).toBe(String(gross));
    expect(today.get("online_dtc_orders_per_website_session_summary")?.value).toBe(
      channel === "online_dtc" ? "0.013333333" : "0",
    );
    expect(today.get("total_ad_spend_summary")?.value).toBe("600");
    expect(today.get("website_sessions_summary")?.value).toBe("2400");
    expect(
      sampleLiveHours(stores, now, [channel])
        .filter((row) => row.metric_name === metric)
        .at(-1),
    ).toMatchObject({
      cumulative_value: String(gross),
      prior_day_cumulative_value: sales?.prior_day_value,
      prior_week_cumulative_value: sales?.prior_week_value,
    });
  }
});
