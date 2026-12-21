import { ChartCard, type ChartDatum } from "@/components/charts/chart-card";
import { ComparisonCaption } from "@/components/patterns/comparison-caption";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/patterns/data-table";
import { KpiCard, kpiStrip } from "@/components/patterns/kpi-card";
import { kpiDelta, slotDeltas } from "@/components/patterns/kpi-delta";
import { SectionHeader } from "@/components/patterns/section-header";
import { Disclosure } from "@/components/ui/disclosure";
import type { ComparisonPlan, PeriodChanges, Polarity } from "@/lib/comparison";
import { decimalToNumber } from "@/lib/data/decimal";
import { slotColumn } from "@/lib/data/period-sql";
import type { DateRange } from "@/lib/filters";
import { formatCount, formatDay, formatLabel, formatPoints, formatShare } from "@/lib/format";
import type { Health, Spend } from "./health-rows";
import { coverageRows, shareOf, spendSummary, trendRows, uncreditedRows, type HealthParts } from "./health-summary";

type Money = (value: string | number | null) => string;
type Count = "purchases" | "creditable" | "multi_touch" | "orders" | "tracked_orders";

/** The compared shares, each with which way is good beside its definition. */
const SHARES = [
  {
    label: "Orders tracked",
    part: "tracked_orders",
    whole: "orders",
    noun: "orders",
    better: "higher",
    description: "Valid Online DTC orders in these dates that have a tracked purchase journey.",
  },
  {
    label: "Creditable to a channel",
    part: "creditable",
    whole: "purchases",
    noun: "tracked purchases",
    better: "higher",
    description: "Tracked purchases with a touch a marketing channel can be credited for.",
  },
  {
    label: "More than one touch",
    part: "multi_touch",
    whole: "purchases",
    noun: "tracked purchases",
    better: "higher",
    description: "Tracked purchases whose journey recorded any touch besides the purchase.",
  },
] as const satisfies readonly {
  label: string;
  part: Count;
  whole: Count;
  noun: string;
  better: Polarity;
  description: string;
}[];
const REVENUE_POLARITY: Polarity = "neutral";

const right = (key: string, header: string): DataTableColumn => ({ key, header, align: "right" });
const cell = (display: string, sort: string | number | bigint | null) => ({ display, sort });
const table = { paginate: false, stackOnMobile: true, mobileSort: false } as const;

/** A share as its figure with a bar beneath, so rows compare at a glance. */
function shareCell(share: number | null) {
  const width = Math.min(1, Math.max(0, share ?? 0)) * 100;
  return {
    ...cell(formatShare(share), share),
    secondary: (
      <span aria-hidden className="block h-1.5 w-24 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-chart-1" style={{ width: width + "%" }} />
      </span>
    ),
  };
}

/**
 * A share's change against a baseline, in percentage points on the card as well as in its
 * details: 40% to 50% reads "+10.00 pts", never the relative "+25.00%".
 */
export function shareDelta(current: number | null, baseline: number | null, better: Polarity, label?: string) {
  const delta = kpiDelta(current, baseline, formatShare, better, label, formatPoints);
  if (delta.difference === null || delta.direction === "flat") return delta;
  return { ...delta, short: `${delta.direction === "up" ? "+" : ""}${formatPoints(delta.difference)}` };
}

export function HealthHeadline({
  total,
  plan,
  changes,
  money,
}: {
  total: Health;
  plan: ComparisonPlan | undefined;
  changes: readonly PeriodChanges[] | null;
  money: Money;
}) {
  return (
    <div className="flex flex-col gap-3">
      {plan && <ComparisonCaption plan={plan} issues={changes?.map((change) => change.issue)} switchable={false} />}
      <section aria-label="Attribution health totals" className={`${kpiStrip} sm:grid-cols-2 lg:grid-cols-4`}>
        {SHARES.map((share) => (
          <KpiCard
            key={share.label}
            label={share.label}
            value={formatShare(shareOf(total[share.part], total[share.whole]))}
            period={`${formatCount(total[share.part])} of ${formatCount(total[share.whole])} ${share.noun}`}
            description={share.description}
            deltas={slotDeltas(plan, changes, (label, slot) =>
              shareDelta(
                shareOf(total[share.part], total[share.whole]),
                shareOf(total[slotColumn(slot, share.part)], total[slotColumn(slot, share.whole)]),
                share.better,
                label,
              ),
            )}
          />
        ))}
        <KpiCard
          label="Tracked purchase revenue"
          value={money(total.revenue)}
          description="Order revenue of the tracked purchases."
          deltas={slotDeltas(plan, changes, (label, slot) =>
            kpiDelta(total.revenue, total[slotColumn(slot, "revenue")], money, REVENUE_POLARITY, label),
          )}
        />
      </section>
    </div>
  );
}

export function HealthTrend({ parts, range }: { parts: HealthParts; range: DateRange }) {
  const { series, data } = trendRows(parts, range);
  const label = (source: string | null) => formatLabel(source);
  const chart: ChartDatum[] = data.map((row) => ({ label: formatDay(row.date), ...row.values }));
  const rows: DataTableRow[] = data.map((row) => ({
    id: row.date,
    cells: {
      date: cell(formatDay(row.date), row.date),
      ...Object.fromEntries(
        series.map((item) => [item.key, cell(formatCount(row.values[item.key] ?? null), row.values[item.key] ?? null)]),
      ),
    },
  }));
  return (
    <ChartCard
      title="Tracked purchases by day"
      description="A drop in one source can mean its tracking stopped."
      kind="line"
      series={series.map((item, index) => ({
        key: item.key,
        label: label(item.source),
        color: `var(--chart-${index + 1})`,
      }))}
      data={chart}
      categoryHeader="Date"
      tableView={
        <DataTable
          caption="Tracked purchases by day and tracking source"
          columns={[{ key: "date", header: "Date" }, ...series.map((item) => right(item.key, label(item.source)))]}
          rows={rows}
          stackOnMobile
          defaultSortLabel="Date, earliest first"
        />
      }
    />
  );
}

/** `creditHref` links each row to that breakdown on Multi-touch attribution; `selected` is the one it was showing. */
export function HealthCoverage({
  total,
  money,
  creditHref,
  selected,
}: {
  total: Health;
  money: Money;
  creditHref: (dimension: string) => string;
  selected?: string;
}) {
  const rows: DataTableRow[] = coverageRows(total).map((row) => ({
    id: row.value,
    cells: {
      breakdown: {
        ...cell(row.label, row.label),
        href: creditHref(row.value),
        ...(row.value === selected && {
          leading: <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />,
          secondary: <span className="text-xs text-muted-foreground">Selected on Multi-touch attribution</span>,
        }),
      },
      share: shareCell(row.share),
      purchases: cell(formatCount(row.purchases), row.purchases),
      revenue: cell(money(row.revenue), decimalToNumber(row.revenue)),
    },
  }));
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader title="What attribution can credit" description="A purchase can count in more than one row." />
      <DataTable
        caption="Creditable purchases by breakdown"
        columns={[
          { key: "breakdown", header: "Credit by" },
          right("share", "Share of tracked purchases"),
          right("purchases", "Creditable purchases"),
          right("revenue", "Creditable revenue"),
        ]}
        rows={rows}
        {...table}
      />
    </div>
  );
}

export function HealthReasons({ total }: { total: Health }) {
  const rows: DataTableRow[] = uncreditedRows(total).map((row) => ({
    id: row.value,
    cells: {
      reason: cell(row.label, row.label),
      purchases: cell(formatCount(row.purchases), row.purchases),
      share: shareCell(shareOf(row.purchases, total.purchases)),
    },
  }));
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader
        title="Why purchases cannot be credited to a channel"
        description={`${formatCount((total.purchases ?? 0n) - (total.creditable ?? 0n))} tracked purchases, by first reason that applies.`}
      />
      <DataTable
        caption="Purchases not creditable to a channel by reason"
        columns={[
          { key: "reason", header: "Reason" },
          right("purchases", "Purchases"),
          right("share", "Share of tracked purchases"),
        ]}
        rows={rows}
        {...table}
      />
      <Disclosure summary="About these reasons" variant="note">
        <p data-metric-definition="Only email or SMS touches">
          Email and SMS touches do not make a purchase creditable to a channel.
        </p>
        <p data-metric-definition="No touch with a creditable channel">
          Brand search, touches with no source, and pages such as order confirmation or account pages are never credited
          to a channel.
        </p>
      </Disclosure>
    </div>
  );
}

export function HealthSources({ parts, money }: { parts: HealthParts; money: Money }) {
  const rows: DataTableRow[] = parts.sources.map((row) => ({
    id: row.source_system ?? "(none)",
    cells: {
      source: cell(formatLabel(row.source_system), row.source_system),
      purchases: cell(formatCount(row.purchases), row.purchases),
      revenue: cell(money(row.revenue), decimalToNumber(row.revenue)),
      creditable: cell(formatShare(shareOf(row.creditable, row.purchases)), shareOf(row.creditable, row.purchases)),
      multi: cell(formatShare(shareOf(row.multi_touch, row.purchases)), shareOf(row.multi_touch, row.purchases)),
    },
  }));
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader title="Tracking sources" description="The tool that recorded each purchase." />
      <DataTable
        caption="Tracked purchases by tracking source"
        columns={[
          { key: "source", header: "Tracking source" },
          right("purchases", "Tracked purchases"),
          right("revenue", "Revenue"),
          right("creditable", "Creditable to a channel"),
          right("multi", "More than one touch"),
        ]}
        rows={rows}
        {...table}
      />
    </div>
  );
}

export function HealthSpend({ rows, money }: { rows: Spend[]; money: Money }) {
  const summary = spendSummary(rows);
  const levelRows: DataTableRow[] = summary.levels.map((level) => ({
    id: level.id,
    cells: {
      level: cell(level.label ?? "—", level.label),
      spend: cell(money(level.spend), decimalToNumber(level.spend)),
      share: shareCell(level.share),
    },
  }));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        <span className="font-medium">{formatShare(summary.creditedShare)}</span> of {money(summary.total)} spend is on
        ads, ad groups, campaigns or channels that received credit.
      </p>
      <DataTable
        caption="Online DTC ad spend by reporting level"
        columns={[{ key: "level", header: "Reported at" }, right("spend", "Spend"), right("share", "Share of spend")]}
        rows={levelRows}
        {...table}
      />
      <Disclosure summary="About these numbers" variant="note">
        <p data-metric-definition="Received credit">
          Spend counts as receiving credit when its ad, ad group, campaign or channel has first-touch, linear or
          last-touch purchases above zero across these dates. Spend reported above the ad cannot be credited to one ad.
        </p>
      </Disclosure>
    </div>
  );
}
