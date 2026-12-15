import { KpiCard } from "@/components/patterns/kpi-card";
import { kpiDelta, slotDeltas } from "@/components/patterns/kpi-delta";
import { AD_POLARITY, adRatios, type AdPeriods } from "@/lib/ad-totals";
import type { ComparisonPlan, PeriodChanges } from "@/lib/comparison";
import { formatMultiple, formatPercent, formatPoints } from "@/lib/format";

/**
 * How a change in an ad measure reads. CTR is a rate, so its change is in percentage points
 * (2.00% to 2.50% is +0.50 pts), never a percent of a percent; others keep their own `format`.
 */
export function adChangeFormat<T>(measure: string, format: (value: T | null) => string): (value: T | null) => string {
  return measure === "ctr" ? (value) => formatPoints(value === null ? null : Number(value)) : format;
}

/**
 * Spend, platform ROAS, cost per conversion and CTR, each against the
 * comparison periods. The caller lays the cards out in its own KPI row.
 */
export function AdKpis({
  totals,
  plan,
  changes,
  money,
  spendLabel = "Spend",
}: {
  spendLabel?: string;
  totals: AdPeriods;
  plan?: ComparisonPlan;
  changes: readonly PeriodChanges[] | null;
  money: (value: string | number | null) => string;
}) {
  type Slot = 0 | 1 | null;
  const sums = (slot: Slot) => (slot === null ? totals.current : totals.baselines[slot]);
  const current = adRatios(totals.current);
  const baselines = [adRatios(totals.baselines[0]), adRatios(totals.baselines[1])] as const;
  const ratios = (slot: Slot) => (slot === null ? current : baselines[slot]);
  const deltas = <T extends string | number>(
    measure: keyof typeof AD_POLARITY,
    value: (slot: Slot) => T | null,
    format: (value: T | null) => string,
  ) =>
    slotDeltas(plan, changes, (label, slot) =>
      kpiDelta(value(null), value(slot), format, AD_POLARITY[measure], label, adChangeFormat(measure, format)),
    );
  return (
    <>
      <KpiCard
        label={spendLabel}
        value={money(totals.current.spend)}
        deltas={deltas("spend", (slot) => sums(slot).spend, money)}
      />
      <KpiCard
        label="Platform ROAS"
        value={formatMultiple(ratios(null).roas)}
        deltas={deltas("roas", (slot) => ratios(slot).roas, formatMultiple)}
      />
      <KpiCard
        label="Cost / conversion"
        value={money(ratios(null).cpo)}
        deltas={deltas("cpo", (slot) => ratios(slot).cpo, money)}
      />
      <KpiCard
        label="CTR"
        value={formatPercent(ratios(null).ctr)}
        deltas={deltas("ctr", (slot) => ratios(slot).ctr, formatPercent)}
      />
    </>
  );
}
