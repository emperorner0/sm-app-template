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
import Link from "next/link";
import type { ReactNode } from "react";
import type { Health, RenewalChoice, Spend, Tag } from "./health-rows";
import {
  coverageRows,
  shareOf,
  spendSummary,
  tagGroups,
  tagLabel,
  trendRows,
  uncreditedOrders,
  uncreditedRows,
  type HealthParts,
} from "./health-summary";
import { SupportRequest } from "./support-request";

type Money = (value: string | number | null) => string;
type Count = "creditable" | "multi_touch" | "orders" | "tracked_orders";

/** The compared shares, each with which way is good beside its definition. */
const SHARES = [
  {
    label: "Orders tracked",
    part: "tracked_orders",
    whole: "orders",
    noun: "orders",
    better: "higher",
    description: "Orders in these dates that have a tracked purchase journey.",
  },
  {
    label: "Creditable to a channel",
    part: "creditable",
    whole: "orders",
    noun: "orders",
    better: "higher",
    description: "Orders whose journey has a touch a marketing channel can be credited for.",
  },
  {
    label: "More than one touch",
    part: "multi_touch",
    whole: "orders",
    noun: "orders",
    better: "higher",
    description: "Orders whose tracked journey recorded any touch besides the purchase.",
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

/** The Exclude / Include renewals choice, as links that keep everything else on the page. */
function RenewalScope({ renewals, href }: { renewals: RenewalChoice; href: (choice: RenewalChoice) => string }) {
  const options = [
    ["exclude", "Exclude renewals"],
    ["include", "Include renewals"],
  ] as const;
  return (
    <nav aria-label="Subscription renewals" className="inline-flex rounded-md border p-0.5 text-sm">
      {options.map(([value, label]) => (
        <Link
          key={value}
          prefetch={false}
          href={href(value)}
          aria-current={renewals === value ? "true" : undefined}
          className={
            "rounded px-2.5 py-1 " +
            (renewals === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * One sentence that ties the cards together on one population: orders, tracked, creditable, and what is left,
 * with the reasons a link away. Renewals left out are counted, with the way to add them back.
 */
export function HealthSummary({
  total,
  renewals,
  renewalsHref,
}: {
  total: Health;
  renewals: RenewalChoice;
  renewalsHref: (choice: RenewalChoice) => string;
}) {
  const uncredited = uncreditedOrders(total);
  const left = total.renewal_orders ?? 0n;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <p className="text-sm" data-metric-definition="Orders in Attribution health">
        Of {formatCount(total.orders)} orders, {formatCount(total.tracked_orders)} have a tracked journey and{" "}
        {formatCount(total.creditable)} can be credited to a channel.{" "}
        {uncredited > 0n && (
          <>
            {formatCount(uncredited)} cannot
            {total.not_tracked > 0n && <>, {formatCount(total.not_tracked)} of them with no tracked journey</>}:{" "}
            <a className="underline" href="#reasons">
              see why
            </a>
            .{" "}
          </>
        )}
        {renewals === "exclude"
          ? left > 0n && <>{formatCount(left)} subscription renewals are left out.</>
          : left > 0n && <>Includes {formatCount(left)} subscription renewals.</>}
      </p>
      <RenewalScope renewals={renewals} href={renewalsHref} />
    </div>
  );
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
          label="Order revenue"
          value={money(total.revenue)}
          description="Net revenue of the orders, tracked or not."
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
      title="Tracked orders by day"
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
          caption="Tracked orders by day and tracking source"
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
      orders: cell(formatCount(row.orders), row.orders),
      revenue: cell(money(row.revenue), decimalToNumber(row.revenue)),
    },
  }));
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader title="What attribution can credit" description="An order can count in more than one row." />
      <DataTable
        caption="Creditable orders by breakdown"
        columns={[
          { key: "breakdown", header: "Credit by" },
          right("share", "Share of orders"),
          right("orders", "Creditable orders"),
          right("revenue", "Creditable revenue"),
        ]}
        rows={rows}
        {...table}
      />
      <Disclosure summary="Why Multi-touch attribution shows other counts" variant="note">
        <p data-metric-definition="Creditable orders">
          Here every count is of valid Online DTC orders, without subscription renewals unless you include them.
          Multi-touch attribution counts every published purchase journey, renewals and other sales channels included,
          so its counts are higher.
        </p>
      </Disclosure>
    </div>
  );
}

/**
 * The tags behind the tagged reasons, each reason's largest first, with how many more it has, then the
 * request about unmatched UTM tags when there are any.
 */
export function ReasonTags({ tags, request, money }: { tags: Tag[]; request: string | null; money: Money }) {
  return (
    <>
      <TagTables tags={tags} money={money} />
      {request && <SupportRequest text={request} />}
    </>
  );
}

function TagTables({ tags, money }: { tags: Tag[]; money: Money }) {
  return tagGroups(tags).map((group) => {
    const rows: DataTableRow[] = group.tags.map((tag, index) => ({
      id: `${group.reason}|${index}`,
      cells: {
        tag: cell(tagLabel(tag), tagLabel(tag)),
        channel: cell(formatLabel(tag.channel), tag.channel),
        orders: cell(formatCount(tag.orders), tag.orders),
        revenue: cell(money(tag.revenue), decimalToNumber(tag.revenue)),
      },
    }));
    const more = group.total - BigInt(group.tags.length);
    return (
      <div key={group.reason} className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">Tags behind “{group.label}”</h4>
        <DataTable
          caption={`Tags behind ${group.label}`}
          columns={[
            { key: "tag", header: "Source / medium" },
            { key: "channel", header: "Channel" },
            right("orders", "Orders"),
            right("revenue", "Revenue"),
          ]}
          rows={rows}
          {...table}
        />
        {more > 0n && (
          <p className="text-xs text-muted-foreground">
            The {formatCount(BigInt(group.tags.length))} tags with the most orders, of {formatCount(group.total)}.
          </p>
        )}
      </div>
    );
  });
}

/** `children` is the tags region, loaded on its own beneath the reasons. */
export function HealthReasons({ total, money, children }: { total: Health; money: Money; children?: ReactNode }) {
  const rows: DataTableRow[] = uncreditedRows(total).map((row) => ({
    id: row.value,
    cells: {
      reason: cell(row.label, row.label),
      orders: cell(formatCount(row.orders), row.orders),
      revenue: cell(money(row.revenue), decimalToNumber(row.revenue)),
      share: shareCell(shareOf(row.orders, total.orders)),
    },
  }));
  return (
    <div id="reasons" className="flex scroll-mt-20 flex-col gap-3">
      <SectionHeader
        title="Why orders cannot be credited to a channel"
        description={`${formatCount(uncreditedOrders(total))} orders, each by the first reason that applies.`}
      />
      <DataTable
        caption="Orders not creditable to a channel by reason"
        columns={[
          { key: "reason", header: "Reason" },
          right("orders", "Orders"),
          right("revenue", "Revenue"),
          right("share", "Share of orders"),
        ]}
        rows={rows}
        {...table}
      />
      <Disclosure summary="About these reasons" variant="note">
        <p data-metric-definition="No tracked journey">The order has no tracked purchase journey.</p>
        <p data-metric-definition="Only the purchase was recorded">
          The journey has the purchase and no other touch. Subscription renewals usually look like this.
        </p>
        <p data-metric-definition="Email or SMS, no creditable channel">
          It has an email or SMS touch and no touch a channel can be credited for. Email and SMS do not make an order
          creditable to a channel.
        </p>
        <p data-metric-definition="Tagged, but no channel rule matches">
          A touch carries a UTM source or medium, or a referrer, that no marketing channel rule matched. It may need a
          channel mapping, or it may be intended.
        </p>
        <p data-metric-definition="A channel the models never credit">
          A touch has a channel the models never credit, such as brand search.
        </p>
        <p data-metric-definition="Only untagged visits">
          Its touches have no UTM tags and no referrer, or only (not set).
        </p>
        <p>
          An order that fits several reasons counts under the first in this list, so its later tags are not listed. An
          order with several tags is listed under each, so a reason&apos;s tags can add up to more orders.
        </p>
      </Disclosure>
      {children}
    </div>
  );
}

export function HealthSources({ parts, money }: { parts: HealthParts; money: Money }) {
  const rows: DataTableRow[] = parts.sources.map((row) => ({
    id: row.source_system ?? "(none)",
    cells: {
      source: cell(formatLabel(row.source_system), row.source_system),
      orders: cell(formatCount(row.orders), row.orders),
      revenue: cell(money(row.revenue), decimalToNumber(row.revenue)),
      creditable: cell(formatShare(shareOf(row.creditable, row.orders)), shareOf(row.creditable, row.orders)),
      multi: cell(formatShare(shareOf(row.multi_touch, row.orders)), shareOf(row.multi_touch, row.orders)),
    },
  }));
  const untracked = parts.total.not_tracked;
  const missing: DataTableRow[] =
    untracked > 0n
      ? [
          {
            id: "not_tracked",
            cells: {
              source: cell("No tracked journey", null),
              orders: cell(formatCount(untracked), untracked),
              revenue: cell(money(parts.total.not_tracked_revenue), decimalToNumber(parts.total.not_tracked_revenue)),
              creditable: cell("—", null),
              multi: cell("—", null),
            },
          },
        ]
      : [];
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader title="Tracking sources" description="The tool that recorded each order's purchase." />
      <DataTable
        caption="Orders by tracking source"
        columns={[
          { key: "source", header: "Tracking source" },
          right("orders", "Orders"),
          right("revenue", "Revenue"),
          right("creditable", "Creditable to a channel"),
          right("multi", "More than one touch"),
        ]}
        rows={[...rows, ...missing]}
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
