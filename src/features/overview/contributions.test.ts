import { expect, it } from "vitest";
import { revenueContributions } from "./contributions";
import { sampleOverview } from "./sample";
import { sumDecimals } from "@/lib/data/decimal";
import { parseComparisonPlan } from "@/lib/comparison";
import { overviewSlice, type OverviewReport } from "./queries";
const filters = { storeId: "sample-store-a", range: { from: "2026-09-01", to: "2026-09-28" } };
it("reconciles same-source groups and shows changes only when the slot's coverage does", async () => {
  const plan = parseComparisonPlan({ compare: "previous" }, filters.range, "2026-10-05");
  const comparison = plan.slots[0];
  if (!comparison.range) throw new Error("Expected comparison");
  const current = await sampleOverview(filters, "2026-10-05");
  const previous = await sampleOverview({ ...filters, range: comparison.range }, "2026-10-05");
  expect(sumDecimals(current.contributions?.map((row) => row.revenue) ?? [])).toBe(current.totals?.netRevenue);
  const report: OverviewReport = {
    current,
    baselines: [{ data: previous, error: null }, null],
    coverage: { latest_date: filters.range.to, previous_latest_date: comparison.range.to, second_latest_date: null },
  };
  const slice = overviewSlice(report, 0, plan);
  expect(revenueContributions(slice)?.rows.length).toBeGreaterThan(0);
  // The same rules as the KPI cards: days missing at the end, a selection that reaches today, no comparison.
  const late = { ...report, coverage: { ...report.coverage, latest_date: "2026-09-02" } };
  expect(revenueContributions(overviewSlice(late, 0, plan))).toBeNull();
  const today = parseComparisonPlan({ compare: "previous" }, filters.range, filters.range.to);
  expect(revenueContributions(overviewSlice(report, 0, today))).toBeNull();
  expect(revenueContributions(overviewSlice(report, 0, undefined))).toBeNull();
  const unknown = {
    ...current,
    contributions: [{ channel: null, revenue: current.totals?.netRevenue ?? null }],
  };
  expect(
    revenueContributions({ ...slice, current: unknown })?.rows.some((row) => row.label.includes("Unclassified")),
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
    changes: { show: true, issue: null },
  };
  const rows = revenueContributions(report)?.rows;
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: "Retail", difference: "-10", trendChannel: null }),
      expect.objectContaining({ label: "Amazon", difference: "-5", trendChannel: "amazon" }),
    ]),
  );
});
