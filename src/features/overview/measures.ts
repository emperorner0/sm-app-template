import { toUnits, fromUnits } from "@/lib/data/decimal";
/**
 * The six overview measures, formatted once for the KPI cards and the summary
 * table. Descriptions and sparklines stay with the card. CSV export stays raw.
 */
import "server-only";
import { overviewBindings } from "./metrics";
import type { MetricValue, Polarity } from "@/lib/comparison";
import { toChartNumber } from "@/lib/data/decode";
import { decimalToNumber, ratio } from "@/lib/data/decimal";
import { formatCount, formatMeasure, formatMetricValue, formatMoney, formatMultiple } from "@/lib/format";
import type { OverviewMeasures } from "./queries";

export const OVERVIEW_MEASURE_KEYS = ["revenue", "orders", "average", "spend", "mer", "sessions"] as const;
export type OverviewMeasureKey = (typeof OVERVIEW_MEASURE_KEYS)[number];

export type PresentedMeasure = {
  display: string;
  /** Table sort value. Unsafe integers sort as missing rather than a rounded count. */
  sort: number | null;
  /** Exact amount for kpiDelta. Money stays decimal text. */
  amount: MetricValue | null;
  format: (value: MetricValue | null) => string;
  /** Which way is good; see Polarity. Spend is neither on its own; MER says whether it paid off. */
  better: Polarity;
  /** Adds up across days. A ratio (revenue per order, MER) does not; it divides its own totals. */
  additive: boolean;
};

export type OverviewPresentation = Record<OverviewMeasureKey, PresentedMeasure>;

const measure = (value: MetricValue | null) => formatMeasure(typeof value === "bigint" ? null : value);
const multiple = (value: MetricValue | null) => formatMultiple(typeof value === "number" ? value : null);
const count = (value: MetricValue | null) =>
  formatCount(typeof value === "bigint" || typeof value === "number" ? value : null);

/** `measures` is null when the period has no rows. `currency` is the store's reporting currency (ReportContext.currency). */
export function presentOverviewMeasures(
  measures: OverviewMeasures | null,
  currency: string | null,
): OverviewPresentation {
  const money = (value: MetricValue | null) => formatMoney(typeof value === "bigint" ? null : value, currency);
  const revenue = decimalToNumber(measures?.netRevenue ?? null);
  const orders = measures?.orders ?? null;
  const spend = decimalToNumber(measures?.adSpend ?? null);
  const sessions = measures?.sessions ?? null;
  const average = ratio(revenue, orders);
  const mer = ratio(revenue, spend);
  return {
    revenue: {
      display: formatMetricValue(
        measures?.netRevenue ?? null,
        "currency",
        overviewBindings[0].canonical.value_format,
        currency,
      ),
      sort: revenue,
      amount: measures?.netRevenue ?? null,
      format: money,
      better: "higher",
      additive: true,
    },
    orders: {
      display: formatMetricValue(orders, "count", overviewBindings[1].canonical.value_format, currency),
      sort: orders,
      amount: orders,
      format: measure,
      better: "higher",
      additive: true,
    },
    average: {
      display: formatMoney(average, currency),
      sort: average,
      amount: average,
      format: money,
      better: "higher",
      additive: false,
    },
    spend: {
      display: formatMoney(measures?.adSpend ?? null, currency),
      sort: spend,
      amount: measures?.adSpend ?? null,
      format: money,
      better: "neutral",
      additive: true,
    },
    mer: {
      display: formatMultiple(mer),
      sort: mer,
      amount: mer,
      format: multiple,
      better: "higher",
      additive: false,
    },
    sessions: {
      display: formatCount(sessions),
      sort: sessions === null ? null : toChartNumber(sessions),
      amount: sessions,
      format: count,
      better: "higher",
      additive: true,
    },
  };
}

/** Hold baseline value per order constant, then assign the exact remaining difference to value. */
export function revenueBridge(now: OverviewMeasures | null, prior: OverviewMeasures | null) {
  if (
    now?.netRevenue == null ||
    prior?.netRevenue == null ||
    !now.orders ||
    !prior.orders ||
    now.orders < 0 ||
    prior.orders < 0 ||
    !Number.isSafeInteger(now.orders) ||
    !Number.isSafeInteger(prior.orders)
  )
    return null;
  const before = toUnits(prior.netRevenue);
  const volume = (before * BigInt(now.orders - prior.orders)) / BigInt(prior.orders);
  return { volume: fromUnits(volume), value: fromUnits(toUnits(now.netRevenue) - before - volume) };
}

/** Describe the signed effects, even when a negative prior order value reverses the volume effect. */
export function revenueExplanation(bridge: NonNullable<ReturnType<typeof revenueBridge>>) {
  const volume = toUnits(bridge.volume),
    value = toUnits(bridge.value);
  if (!volume && !value) return "Neither factor changed net revenue";
  if (!volume)
    return value > 0n ? "Higher revenue per order drove the gain" : "Lower revenue per order drove the decline";
  if (!value) return volume > 0n ? "Order volume drove the gain" : "Order volume drove the decline";
  if (volume > 0n && value > 0n) return "Both factors lifted revenue";
  if (volume < 0n && value < 0n) return "Both factors reduced revenue";
  if (volume + value === 0n) return "The two effects canceled out";
  const volumeDominates = volume + value > 0n === volume > 0n;
  const factor = volumeDominates ? "Order volume" : "Revenue per order";
  return (
    factor +
    (volume + value > 0n ? " outweighed the drag from " : " outweighed the gain from ") +
    (volumeDominates ? "revenue per order" : "order volume")
  );
}
