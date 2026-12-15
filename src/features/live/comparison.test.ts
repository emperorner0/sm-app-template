import { expect, it } from "vitest";
import { sampleLiveFamily, sampleLivePacing } from "./sample";
import { latestPacingPoints, salesDeltas } from "./comparison";
import type { StoreOption } from "@/lib/data/stores.server";

const store = { id: "sample-store-a", label: "Sample Store A", timeZone: "America/New_York", currency: "USD" };
const now = new Date("2026-12-15T15:30:00Z");
const [sample] = sampleLiveFamily([store] as StoreOption[], "orders", now);
if (!sample) throw new Error("The sample store has no Live orders row");
const row = sample;
const baselines = latestPacingPoints(sampleLivePacing([store] as StoreOption[], 7, now));

it("takes each store's last settled point, through the same local time", () => {
  const point = baselines.get(store.id);
  expect(point?.date).toBe("2026-12-08");
  expect(point?.local_hour.slice(11, 16)).toBe("10:00");
  expect(point?.cumulative_order_count).toBe(36n);
});

it("compares Orders and Gross after discounts with that point, and no other card", () => {
  const [orders] = salesDeltas("order_count", row, baselines.get(store.id), 7);
  expect(orders).toMatchObject({ display: "+6 (+16.67%)", tone: "good", label: "vs Dec 8", comparedTo: "36" });
  const [sales] = salesDeltas("order_gross_revenue_after_discounts", row, baselines.get(store.id), 7);
  expect(sales).toMatchObject({ tone: "good", label: "vs Dec 8", comparedTo: "$3,480.00" });
  expect(salesDeltas("order_gross_revenue", row, baselines.get(store.id), 7)).toEqual([]);
  expect(salesDeltas("order_discounts", row, baselines.get(store.id), 7)).toEqual([]);
});

it("says there is no comparison without a baseline, and compares nothing until the family is ready", () => {
  const [missing] = salesDeltas("order_count", row, undefined, 1);
  expect(missing).toMatchObject({ display: "No comparison value", tone: null, label: "vs yesterday" });
  expect(salesDeltas("order_count", { ...row, state: "partial" }, baselines.get(store.id), 7)).toEqual([]);
});
