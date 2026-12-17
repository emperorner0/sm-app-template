import "server-only";
import type { KpiDelta } from "@/components/patterns/kpi-card";
import { kpiDelta } from "@/components/patterns/kpi-delta";
import type { Polarity } from "@/lib/comparison";
import { formatDay } from "@/lib/format";
import type { LiveMetricRow } from "./rows";
import { liveMetrics } from "./sql";

/** The comparison day: `daysAgo` before the store-local `date`. */
export function comparisonDate(date: string, daysAgo: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - daysAgo * 86400000).toISOString().slice(0, 10);
}

/**
 * A card's change against the same hours of the comparison day, from that
 * day's final numbers. Only a ready metric the contract compares has one: a
 * partial day would read as a drop. Until the comparison day is final the row
 * says there is no comparison.
 */
export function liveDeltas(
  row: LiveMetricRow,
  format: (value: string | null) => string,
  better: Polarity,
  daysAgo: number,
): KpiDelta[] {
  if (row.state !== "ready" || !liveMetrics.get(row.metric_name)?.comparisons.length) return [];
  const baseline = daysAgo === 1 ? row.prior_day_value : row.prior_week_value;
  return [kpiDelta(row.value, baseline, format, better, `vs ${formatDay(comparisonDate(row.date, daysAgo))}`)];
}
