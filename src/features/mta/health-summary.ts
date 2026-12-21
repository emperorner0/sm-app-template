/** Attribution health's rows arranged for its sections. Pure, so the sample's and the warehouse's read alike. */
import { decimalToNumber, ratio, sumDecimals } from "@/lib/data/decimal";
import { datesInRange, single, withParams, type DateRange, type SearchParams } from "@/lib/filters";
import { SPEND_LEVELS, UNCREDITED_REASONS, type Health, type Spend } from "./health-rows";
import { MTA_DIMENSIONS } from "./rows";

/** Chart colors run --chart-1 to --chart-8: past that many sources, the rest share one series. */
export const MAX_CHARTED_SOURCES = 8;
export const OTHER_SOURCES = "Other sources";

export type HealthParts = { total: Health; sources: Health[]; days: Health[] };

/** The total row, the source rows by purchases, and the day rows; null when nothing was tracked. */
export function splitHealth(rows: readonly Health[]): HealthParts | null {
  const total = rows.find((row) => row.kind === "total");
  if (!total || !total.purchases) return null;
  return {
    total,
    sources: rows
      .filter((row) => row.kind === "source")
      .toSorted((a, b) => Number((b.purchases ?? 0n) - (a.purchases ?? 0n))),
    days: rows.filter((row) => row.kind === "day"),
  };
}

/** A count's share of the tracked purchases. */
export const shareOf = (part: bigint | null, whole: bigint | null) =>
  ratio(part === null ? null : Number(part), whole === null ? null : Number(whole));

/** The reasons purchases cannot be credited to a channel, largest first. */
export function uncreditedRows(total: Health) {
  return UNCREDITED_REASONS.map(({ value, label }) => ({ value, label, purchases: total[value] })).toSorted(
    (a, b) => Number(b.purchases - a.purchases) || a.label.localeCompare(b.label),
  );
}

/** What each dimension can credit, largest share first. */
export function coverageRows(total: Health) {
  return MTA_DIMENSIONS.map(({ value, label }) => ({
    value,
    label,
    purchases: total[`${value}_purchases`],
    revenue: total[`${value}_revenue`],
    share: shareOf(total[`${value}_purchases`], total.purchases),
  })).toSorted((a, b) => (b.share ?? 0) - (a.share ?? 0) || a.label.localeCompare(b.label));
}

type TrendSeries = { key: string; source: string | null; sources: (string | null)[] };

/** One series per source by purchases, the smallest past MAX_CHARTED_SOURCES - 1 summed into one. */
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
 * Tracked purchases per day and series. A source with no purchases on a day that has some is 0, which is
 * how an outage shows; a day with none at all is a gap, since it may not have loaded.
 */
export function trendRows(parts: HealthParts, range: DateRange) {
  const series = trendSeries(parts.sources);
  const byDay = Map.groupBy(parts.days, (row) => row.day ?? "");
  const data = datesInRange(range).map((date) => {
    const rows = byDay.get(date);
    const values = series.map((item) => {
      if (!rows) return [item.key, null] as const;
      const mine = rows.filter((row) => item.sources.includes(row.source_system));
      return [item.key, Number(mine.reduce((sum, row) => sum + (row.purchases ?? 0n), 0n))] as const;
    });
    return { date, values: Object.fromEntries(values) as Record<string, number | null> };
  });
  return { series, data };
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

/** The way out of an empty selection: the last 90 days, unless that is already the selection. */
export function widerDates(pathname: string, params: SearchParams) {
  if (single(params, "range") === WIDER_RANGE) return undefined;
  return {
    href: withParams(pathname, params, { range: WIDER_RANGE, from: null, to: null }),
    label: "Show the last 90 days",
  };
}
