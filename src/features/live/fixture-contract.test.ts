import { expect, it } from "vitest";
import { sampleLiveFamily, sampleLivePacing, sampleLiveMer } from "./sample";
import { buildPacingCurve } from "./page";
import { SAMPLE_STORES } from "@/lib/sample/stores";
import { formatHourOffset } from "@/lib/format";
it("keeps sample sales, spend, MER and cumulative sales consistent per store", () => {
  const stores = [SAMPLE_STORES[0]];
  const now = new Date("2026-12-11T19:00:00Z");
  expect(sampleLiveFamily(stores, "orders", now)[0]).toMatchObject({
    order_count: 42n,
    order_gross_revenue_after_discounts: "4200",
    order_discounts: "-400",
  });
  expect(sampleLiveFamily(stores, "ads", now)[0]?.ad_spend).toBe("600");
  expect(sampleLiveMer(stores, now)[0]?.provisional_mer).toBe(7);
  const livePacing = sampleLivePacing(stores, 0, now);
  const settledPacing = sampleLivePacing(stores, 7, now);
  expect(livePacing.at(-1)?.cumulative_sales).toBe("4200");
  expect(settledPacing[0]?.basis).toBe("settled_core");
  // Settled sample pacing stops at the same local wall-clock cutoff as today, not 23:00.
  expect(settledPacing.at(-1)?.local_hour.slice(11, 16)).toBe(livePacing.at(-1)?.local_hour.slice(11, 16));
  expect(settledPacing.at(-1)?.local_hour.slice(11, 16)).toBe("14:00");
});
it("labels repeated local hours with distinct offsets", () => {
  expect(formatHourOffset("2026-11-01T05:00:00Z", "America/New_York")).toBe("GMT-4");
  expect(formatHourOffset("2026-11-01T06:00:00Z", "America/New_York")).toBe("GMT-5");
});

it("uses store-local dates and real UTC hour keys in sample pacing", () => {
  const rows = sampleLivePacing([SAMPLE_STORES[0]], 0, new Date("2026-11-01T19:00:00Z"));
  expect(rows.at(-1)?.cumulative_order_count).toBe(42n);
  expect(rows.filter((row) => row.local_hour?.includes("T01:00:00"))).toHaveLength(2);
  expect(new Set(rows.map((row) => row.hour_start_at)).size).toBe(rows.length);
  expect(sampleLiveFamily([SAMPLE_STORES[2]], "orders", new Date())).toEqual([]);
});

it("produces unique pacing labels the day after Fall-back DST with live_compare=yesterday", () => {
  const store = SAMPLE_STORES[0]; // America/New_York
  // Mon Nov 2, 2026 14:00 EST (GMT-5) vs yesterday Sun Nov 1, 2026 (Fall-back DST: two 01:00 hours, GMT-4 and GMT-5).
  const now = new Date("2026-11-02T19:00:00Z");
  const liveRows = sampleLivePacing([store], 0, now);
  const yesterdayRows = sampleLivePacing([store], 1, now);
  expect(yesterdayRows.filter((row) => row.local_hour.includes("T01:00:00"))).toHaveLength(2);
  const curve = buildPacingCurve(liveRows, yesterdayRows);
  const labels = curve.map((point) => point.label);
  expect(new Set(labels).size).toBe(labels.length);
  expect(labels.filter((label) => label.startsWith("01:00"))).toHaveLength(2);
});

it("ticks show the hour alone, and keep the offset only on a day that changes it", () => {
  const store = SAMPLE_STORES[0]; // America/New_York
  const plain = new Date("2026-12-11T19:00:00Z");
  const curve = buildPacingCurve(sampleLivePacing([store], 0, plain), sampleLivePacing([store], 7, plain));
  expect(curve[0]).toMatchObject({ label: "00:00 (GMT-5)", axisLabel: "00:00" });
  const fallBack = new Date("2026-11-02T19:00:00Z");
  const dst = buildPacingCurve(sampleLivePacing([store], 0, fallBack), sampleLivePacing([store], 1, fallBack));
  expect(dst.every((point) => point.axisLabel === undefined)).toBe(true);
});
