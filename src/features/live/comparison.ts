import "server-only";
import type { KpiDelta } from "@/components/patterns/kpi-card";
import { kpiDelta } from "@/components/patterns/kpi-delta";
import { formatCount, formatDay, formatMoney } from "@/lib/format";
import type { LiveRow, PacingRow } from "./rows";

/** Each store's last settled pacing point: its sales through the same local time on the comparison day. */
export function latestPacingPoints(rows: readonly PacingRow[]): Map<string, PacingRow> {
  const latest = new Map<string, PacingRow>();
  for (const row of rows) {
    const seen = latest.get(row.smcid);
    if (!seen || row.hour_start_at.iso > seen.hour_start_at.iso) latest.set(row.smcid, row);
  }
  return latest;
}

/**
 * A Sales card's change against the comparison day at the same local time. Only
 * Orders and Gross after discounts have that settled value, and only a ready
 * family compares: a partial day would read as a drop. With no baseline (not
 * confirmed yet, or its query failed) the row says there is no comparison.
 */
export function salesDeltas(
  column: string,
  row: LiveRow,
  baseline: PacingRow | undefined,
  daysAgo: number,
): KpiDelta[] {
  if (row.state !== "ready") return [];
  const label = `vs ${baseline ? formatDay(baseline.date) : daysAgo === 1 ? "yesterday" : "last week"}`;
  if (column === "order_count") {
    return [kpiDelta(row.order_count ?? null, baseline?.cumulative_order_count ?? null, formatCount, "higher", label)];
  }
  if (column === "order_gross_revenue_after_discounts") {
    return [
      kpiDelta(
        row.order_gross_revenue_after_discounts ?? null,
        baseline?.cumulative_sales ?? null,
        (value) => formatMoney(value, row.currency_code),
        "higher",
        label,
      ),
    ];
  }
  return [];
}
