import { expect, it } from "vitest";
import { revenueContributions } from "./contributions";
import { sampleOverview } from "./sample";
import { sumDecimals } from "@/lib/data/decimal";
import { parseComparisonPlan } from "@/lib/comparison";
const filters = { storeId: "sample-store-a", range: { from: "2026-09-01", to: "2026-09-28" } };
it("reconciles same-source groups and preserves the existing comparison coverage gate", async () => {
  const comparison = parseComparisonPlan({ compare: "previous" }, filters.range, "2026-10-05").slots[0];
  if (!comparison.range) throw new Error("Expected comparison");
  const current = await sampleOverview(filters, "2026-10-05");
  const previous = await sampleOverview({ ...filters, range: comparison.range }, "2026-10-05");
  expect(sumDecimals(current.contributions?.map((row) => row.revenue) ?? [])).toBe(current.totals?.netRevenue);
  const report = {
    current,
    comparison: { data: previous, error: null },
    coverage: {
      latest_date: filters.range.to,
      previous_latest_date: comparison.range.to,
      earliest_date: filters.range.from,
      previous_earliest_date: comparison.range.from,
    },
  };
  expect(revenueContributions(report, filters, comparison)?.rows.length).toBeGreaterThan(0);
  expect(
    revenueContributions(
      { ...report, coverage: { ...report.coverage, latest_date: "2026-09-02" } },
      filters,
      comparison,
    ),
  ).toBeNull();
  const unknown = {
    ...current,
    contributions: [{ channel: null, revenue: current.totals?.netRevenue ?? null }],
  };
  expect(
    revenueContributions({ ...report, current: unknown }, filters, comparison)?.rows.some((row) =>
      row.label.includes("Unclassified"),
    ),
  ).toBe(true);
});

it("keeps a lost channel's change visible and links only channels with current rows, including recorded zero", async () => {
  const baseline = parseComparisonPlan({ compare: "previous" }, filters.range, "2026-10-05").slots[0];
  if (!baseline.range) throw new Error("Expected comparison");
  const sample = await sampleOverview(filters, "2026-10-05");
  const report = {
    current: { ...sample, contributions: [{ channel: "amazon", revenue: "0" }] },
    comparison: {
      data: {
        ...sample,
        contributions: [
          { channel: "amazon", revenue: "5" },
          { channel: "retail", revenue: "10" },
        ],
      },
      error: null,
    },
    coverage: {
      latest_date: filters.range.to,
      previous_latest_date: baseline.range.to,
      earliest_date: filters.range.from,
      previous_earliest_date: baseline.range.from,
    },
  };
  const rows = revenueContributions(report, filters, baseline)?.rows;
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: "Retail", difference: "-10", trendChannel: null }),
      expect.objectContaining({ label: "Amazon", difference: "-5", trendChannel: "amazon" }),
    ]),
  );
});
