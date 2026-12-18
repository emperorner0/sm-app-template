import { expect, it } from "vitest";
import { sampleLiveToday } from "./sample";
import { comparisonDate, liveDeltas } from "./comparison";
import { formatMetricValue } from "@/lib/format";
import type { StoreOption } from "@/lib/data/stores.server";

const store = { id: "sample-store-a", label: "Sample Store A", timeZone: "America/New_York", currency: "USD" };
const now = new Date("2026-12-15T15:30:00Z");
const rows = sampleLiveToday([store] as StoreOption[], now);
const row = (metric: string) => {
  const found = rows.find((candidate) => candidate.metric_name === metric);
  if (!found) throw new Error(`The sample store has no ${metric} row`);
  return found;
};
const count = (value: string | null) => formatMetricValue(value, "count", undefined, "USD");
const money = (value: string | null) => formatMetricValue(value, "currency", undefined, "USD");

it("names the comparison day by the store-local date", () => {
  expect(comparisonDate("2026-12-15", 7)).toBe("2026-12-08");
  expect(comparisonDate("2026-03-01", 1)).toBe("2026-02-28");
});

it("compares with the same hours of the chosen day", () => {
  const [week] = liveDeltas(row("order_count_summary"), count, "higher", 7);
  expect(week).toMatchObject({ display: "+6 (+16.67%)", tone: "good", label: "vs Dec 8", comparedTo: "36" });
  const [day] = liveDeltas(row("order_count_summary"), count, "higher", 1);
  expect(day).toMatchObject({ tone: "good", label: "vs Dec 14", comparedTo: "40" });
  const [sales] = liveDeltas(row("order_gross_revenue_after_discounts_summary"), money, "higher", 7);
  expect(sales).toMatchObject({ tone: "good", comparedTo: "$3,480.00" });
});

it("compares every family, only when ready, and says when the comparison day is unknown", () => {
  const [spend] = liveDeltas(row("total_ad_spend_summary"), money, "neutral", 7);
  expect(spend).toMatchObject({ tone: null, label: "vs Dec 8", comparedTo: "$540.00" });
  const [sessions] = liveDeltas(row("website_sessions_summary"), count, "higher", 1);
  expect(sessions).toMatchObject({ tone: "good", comparedTo: "2,300" });
  expect(liveDeltas({ ...row("order_count_summary"), state: "degraded" }, count, "higher", 7)).toEqual([]);
  const [missing] = liveDeltas({ ...row("order_count_summary"), prior_day_value: null }, count, "higher", 1);
  expect(missing).toMatchObject({ display: "No comparison value", tone: null, label: "vs Dec 14" });
});
