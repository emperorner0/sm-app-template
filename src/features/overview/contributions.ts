import { compareValues } from "@/lib/comparison";
import { fromUnits, sumDecimals, toUnits } from "@/lib/data/decimal";
import { channelName } from "@/lib/filters";
import type { OverviewSlice, RevenueContribution } from "./queries";

/** Same summary population as the independent totals. A missing group has no recorded rows. */
export function revenueContributions(report: OverviewSlice) {
  const current = report.current.contributions;
  const previous = report.comparison?.data?.contributions;
  if (!report.changes.show || !current || !previous) return null;
  const key = (row: RevenueContribution) => JSON.stringify([row.channel]);
  const before = new Map(previous.map((row) => [key(row), row]));
  const now = new Map(current.map((row) => [key(row), row]));
  const rows = [...new Set([...now.keys(), ...before.keys()])].map((id) => {
    const a = now.get(id),
      b = before.get(id),
      row = a ?? b;
    const value = a ? a.revenue : "0",
      prior = b ? b.revenue : "0";
    return {
      id,
      trendChannel: a?.channel ?? null,
      label: row?.channel ? channelName(row.channel) : "Unclassified sales channel",
      current: value,
      previous: prior,
      difference: compareValues(value, prior).difference,
    };
  });
  const total = compareValues(
    report.current.totals?.netRevenue ?? null,
    report.comparison?.data?.totals?.netRevenue ?? null,
  ).difference;
  const sum = sumDecimals(rows.map((row) => row.difference));
  if (total !== null && sum !== null && toUnits(total) !== toUnits(sum)) {
    rows.push({
      id: "residual",
      trendChannel: null,
      label: "Unreconciled difference",
      current: null,
      previous: null,
      difference: fromUnits(toUnits(total) - toUnits(sum)),
    });
  }
  return {
    rows: rows.sort((a, b) => {
      if (a.difference === null || b.difference === null)
        return a.difference === b.difference ? 0 : a.difference === null ? 1 : -1;
      const abs = (s: string) => {
        const n = toUnits(s);
        return n < 0n ? -n : n;
      };
      return abs(a.difference) > abs(b.difference)
        ? -1
        : abs(a.difference) < abs(b.difference)
          ? 1
          : a.id.localeCompare(b.id);
    }),
  };
}
