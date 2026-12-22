/** Attribution health's rows arranged for its sections. Pure, so the sample's and the warehouse's read alike. */
import { slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { decimalToNumber, ratio, sumDecimals } from "@/lib/data/decimal";
import { narrowed, orderScope } from "@/lib/attribution-scope";
import { datesInRange, single, withParams, type DateRange, type SearchParams } from "@/lib/filters";
import {
  MAX_TAGS_PER_REASON,
  SPEND_LEVELS,
  TAGGED_REASONS,
  UNCREDITED_REASONS,
  type Health,
  type Spend,
  type Tag,
} from "./health-rows";
import { MTA_DIMENSIONS } from "./rows";

/** Chart colors run --chart-1 to --chart-8: past that many sources, the rest share one series. */
export const MAX_CHARTED_SOURCES = 8;
export const OTHER_SOURCES = "Other sources";

export type HealthParts = { total: Health; sources: Health[]; days: Health[] };

/**
 * The total row, the source rows by tracked orders, and the day rows; null when there were no orders.
 * Orders with nothing tracked still return their total, since that is when tracking matters most.
 */
export function splitHealth(rows: readonly Health[]): HealthParts | null {
  const total = rows.find((row) => row.kind === "total");
  if (!total || !total.orders) return null;
  return {
    total,
    sources: rows
      .filter((row) => row.kind === "source")
      .toSorted((a, b) => Number((b.orders ?? 0n) - (a.orders ?? 0n))),
    days: rows.filter((row) => row.kind === "day"),
  };
}

/** A count's share of the orders. */
export const shareOf = (part: bigint | null, whole: bigint | null) =>
  ratio(part === null ? null : Number(part), whole === null ? null : Number(whole));

/** The reasons orders cannot be credited to a channel, largest first. */
export function uncreditedRows(total: Health) {
  return UNCREDITED_REASONS.map(({ value, group, label }) => ({
    value,
    group,
    label,
    orders: total[value],
    revenue: total[`${value}_revenue`],
  })).toSorted((a, b) => Number(b.orders - a.orders) || a.label.localeCompare(b.label));
}

/** Orders that cannot be credited to a channel: every order not creditable, untracked ones included. */
export const uncreditedOrders = (total: Health) => (total.orders ?? 0n) - (total.creditable ?? 0n);

/** How a tag reads: source / medium, or the referrer when the touch had no UTM. */
export function tagLabel(tag: Pick<Tag, "utm_source" | "utm_medium" | "referrer">) {
  if (tag.utm_source === null && tag.utm_medium === null)
    return tag.referrer === null ? "(none)" : `Referrer ${tag.referrer}, no UTM`;
  return `${tag.utm_source ?? "(none)"} / ${tag.utm_medium ?? "(none)"}`;
}

/** Each tagged reason's listed tags (at most MAX_TAGS_PER_REASON), and how many it has in all. */
export function tagGroups(rows: readonly Tag[]) {
  return TAGGED_REASONS.map((reason) => {
    const mine = rows.filter((row) => row.reason === reason);
    return {
      reason,
      label: UNCREDITED_REASONS.find((item) => item.value === reason)?.label ?? reason,
      tags: mine.slice(0, MAX_TAGS_PER_REASON),
      total: mine[0]?.tags ?? 0n,
    };
  }).filter((group) => group.tags.length > 0);
}

/**
 * The text a viewer copies to ask SourceMedium about unmatched tags: only UTM tags, since a referrer with no
 * UTM is often a post-purchase or subscription app rather than a merchant's tag. Null when there are none.
 */
export function supportRequest(
  rows: readonly Tag[],
  context: {
    extra?: string;
    money?: (value: string | null) => string;
    store: string;
    from: string;
    to: string;
    renewals: "exclude" | "include";
  },
) {
  const read = rows.filter((row) => row.reason === "unmatched_tags").slice(0, MAX_TAGS_PER_REASON);
  const tags = read.filter((row) => row.utm_source !== null || row.utm_medium !== null);
  if (tags.length === 0) return null;
  const scope = context.renewals === "include" ? "including" : "excluding";
  // Each row carries its reason's count of tags, so a list cut at the bound can say so.
  const all = read[0]?.tags ?? 0n;
  const partial =
    all > BigInt(read.length)
      ? [`This list is partial: these are the tags with the most orders, of ${all} unmatched tags in all.`]
      : [];
  return [
    `Attribution health for store ${context.store}, ${context.from} to ${context.to}, valid Online DTC orders ${scope} subscription renewals.`,
    ...(context.extra ? [`Order filters: ${context.extra}`] : []),
    "These UTM tags reached orders, but no marketing channel rule matched them, so those orders get no channel credit. Please review whether they need a channel mapping:",
    ...tags.map(
      (tag) =>
        `- ${tagLabel(tag)}: ${tag.orders} ${tag.orders === 1n ? "order" : "orders"}${context.money ? " · " + context.money(tag.revenue) : ""}`,
    ),
    ...partial,
  ].join("\n");
}

/** What each dimension can credit, largest share first. */
export function coverageRows(total: Health) {
  return MTA_DIMENSIONS.map(({ value, label }) => ({
    value,
    label,
    orders: total[`${value}_orders`],
    revenue: total[`${value}_revenue`],
    share: shareOf(total[`${value}_orders`], total.orders),
  })).toSorted((a, b) => (b.share ?? 0) - (a.share ?? 0) || a.label.localeCompare(b.label));
}

type TrendSeries = { key: string; source: string | null; sources: (string | null)[] };

/** One series per source by tracked orders, the smallest past MAX_CHARTED_SOURCES - 1 summed into one. */
function trendSeries(sources: readonly Health[]): TrendSeries[] {
  const named = sources.length > MAX_CHARTED_SOURCES ? sources.slice(0, MAX_CHARTED_SOURCES - 1) : sources;
  const rest = sources.slice(named.length);
  const series = named.map((row, index) => ({
    key: `source_${index}`,
    source: row.source_system,
    sources: [row.source_system],
  }));
  if (rest.length === 0) return series;
  return [...series, { key: "source_other", source: OTHER_SOURCES, sources: rest.map((row) => row.source_system) }];
}

/**
 * Tracked orders per day and series. A source with no orders on a day that has some is 0, which is how an
 * outage shows; a day with none at all is a gap, since it may not have loaded.
 */
export function trendRows(parts: HealthParts, range: DateRange) {
  const series = trendSeries(parts.sources);
  const byDay = Map.groupBy(parts.days, (row) => row.day ?? "");
  const data = datesInRange(range).map((date) => {
    const rows = byDay.get(date);
    const values = series.map((item) => {
      if (!rows) return [item.key, null] as const;
      const mine = rows.filter((row) => item.sources.includes(row.source_system));
      return [item.key, Number(mine.reduce((sum, row) => sum + (row.orders ?? 0n), 0n))] as const;
    });
    return { date, values: Object.fromEntries(values) as Record<string, number | null> };
  });
  return { series, data };
}

/**
 * Whether each comparison's changes can show: order revenue where the orders reach, and the tracking shares only
 * where the tracked orders do too. Tracking that stopped, or has not loaded, hides the shares' changes and says so.
 */
export function healthChanges(plan: ComparisonPlan, total: Health) {
  const revenue = slotChanges(plan, total);
  const tracked = slotChanges(plan, {
    latest_date: total.tracked_latest_date,
    previous_latest_date: total.previous_tracked_latest_date,
    second_latest_date: total.second_tracked_latest_date,
    rows: "tracked orders",
  });
  return { revenue, shares: revenue.map((change, slot) => (change.show ? tracked[slot as 0 | 1] : change)) };
}

/** Spend by reporting level, largest first, with the part on rows that received credit. */
export function spendSummary(rows: readonly Spend[]) {
  const total = sumDecimals(rows.map((row) => row.spend));
  const credited = sumDecimals(rows.map((row) => row.credited_spend));
  const amount = (value: string | null) => decimalToNumber(value);
  const levels = rows.map((row) => ({
    id: row.waterfall_level ?? "(none)",
    label: SPEND_LEVELS.find((level) => level.value === row.waterfall_level)?.label ?? row.waterfall_level,
    spend: row.spend,
    share: ratio(amount(row.spend), amount(total)),
  }));
  return { total, credited, creditedShare: ratio(amount(credited) ?? 0, amount(total)), levels };
}

/** The wider preset an empty selection is offered. */
export const WIDER_RANGE = "last-90-days";

/** Subscription renewals the selection leaves out: none when they are included. */
export function leftOutRenewals(rows: readonly Health[], renewals: "exclude" | "include") {
  if (renewals === "include") return 0n;
  return rows.find((row) => row.kind === "total")?.renewal_orders ?? 0n;
}

/**
 * The way out of an empty selection: adding back the renewals it left out, when `rows` counted any; then
 * dropping the order filters that narrow it; then wider dates.
 */
export function emptyAction(pathname: string, params: SearchParams, rows: readonly Health[] = []) {
  const scope = orderScope(params);
  if (leftOutRenewals(rows, scope.renewals) > 0n)
    return { href: withParams(pathname, params, { renewals: "include" }), label: "Include subscription renewals" };
  const active = narrowed(scope);
  if (active.length > 0)
    return {
      href: withParams(pathname, params, { ...Object.fromEntries(active.map((key) => [key, null])), reason: null }),
      label: "Reset order filters",
    };
  return widerDates(pathname, params);
}

/** The way out of an empty selection: the last 90 days, unless that is already the selection. */
export function widerDates(pathname: string, params: SearchParams) {
  if (single(params, "range") === WIDER_RANGE) return undefined;
  return {
    href: withParams(pathname, params, { range: WIDER_RANGE, from: null, to: null }),
    label: "Show the last 90 days",
  };
}
