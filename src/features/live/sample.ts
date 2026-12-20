import { LiveHourRow, LiveMetricRow } from "./rows";
import { calendarDate, calendarDateTime } from "@/lib/format";
import type { StoreOption } from "@/lib/data/stores.server";
import { sampleHasSource } from "@/lib/sample/stores";
import { LIVE_TABLE, PACING_METRICS, liveMetrics, liveReaders, type LiveMetric } from "./sql";

const stamp = (at: Date) => String(BigInt(at.getTime()) * 1000n);
const minutesBefore = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60000);

/** The sample day's totals by delivered column: today so far, and the same hours of each comparison day. */
const TODAY = {
  new_customer_order_count: 17,
  repeat_customer_order_count: 25,
  order_gross_revenue: 4600,
  order_discounts: -400,
  website_sessions: 2400,
  ad_spend: 600,
  ad_spend_with_delivery: 600,
  ad_impressions: 120000,
  ad_clicks: 1800,
};
const PRIOR: Record<"prior_day" | "prior_week", typeof TODAY> = {
  prior_day: {
    new_customer_order_count: 15,
    repeat_customer_order_count: 25,
    order_gross_revenue: 4380,
    order_discounts: -380,
    website_sessions: 2300,
    ad_spend: 580,
    ad_spend_with_delivery: 580,
    ad_impressions: 115000,
    ad_clicks: 1750,
  },
  prior_week: {
    new_customer_order_count: 14,
    repeat_customer_order_count: 22,
    order_gross_revenue: 3840,
    order_discounts: -360,
    website_sessions: 2150,
    ad_spend: 540,
    ad_spend_with_delivery: 540,
    ad_impressions: 108000,
    ad_clicks: 1620,
  },
};

// As in the sample executive summary, orders come from Online DTC and Amazon.
// Allocate whole orders and dollars once, leaving sessions and ads unfiltered.
function sampleTotals(channels: string[]) {
  const online = !channels.length || channels.includes("online_dtc");
  const amazon = !channels.length || channels.includes("amazon");
  function select(day: typeof TODAY) {
    const sales = (total: number, includeAmazon = amazon) => {
      const marketplace = Math.round(total / 4);
      return (online ? total - marketplace : 0) + (includeAmazon ? marketplace : 0);
    };
    const first = sales(day.new_customer_order_count);
    const repeat = sales(day.repeat_customer_order_count);
    const gross = sales(day.order_gross_revenue);
    const discounts = sales(day.order_discounts);
    return {
      ...day,
      new_customer_order_count: first,
      repeat_customer_order_count: repeat,
      order_count: first + repeat,
      onlineOrders: sales(day.new_customer_order_count, false) + sales(day.repeat_customer_order_count, false),
      order_gross_revenue: gross,
      order_discounts: discounts,
      order_gross_revenue_after_discounts: gross + discounts,
    };
  }
  return [select(TODAY), select(PRIOR.prior_day), select(PRIOR.prior_week)] as const;
}

/**
 * How a sample day's activity spreads over local hours 0 to 23: quiet overnight, building
 * through the day, peaking in the evening. The comparison days rise a little later, so the
 * dashed line is not a scaled copy of today's.
 */
const TODAY_SHAPE = [2, 1, 1, 1, 1, 2, 3, 5, 6, 7, 7, 8, 8, 7, 7, 7, 8, 9, 10, 11, 10, 8, 5, 3];
const PRIOR_SHAPE = [2, 1, 1, 1, 1, 1, 2, 3, 5, 6, 7, 7, 8, 8, 8, 8, 9, 10, 11, 11, 10, 8, 6, 3];

/** A metric over sample totals, the way its contract inputs combine; null when an input has no value. */
function evaluate(metric: LiveMetric, totals: Record<string, number>): string | null {
  const [numerator, denominator] = metric.inputs.map((input) => {
    // The conversion rate counts only Online DTC orders, even with all channels selected.
    const total = input.filter === "sm_channel = 'online_dtc'" ? totals.onlineOrders : totals[input.column];
    return total === undefined ? null : total * input.multiplier;
  });
  const value =
    numerator === null || numerator === undefined
      ? null
      : metric.type === "simple"
        ? numerator
        : denominator
          ? numerator / denominator
          : null;
  return value === null ? null : String(Number(value.toFixed(9)));
}

export function sampleLiveToday(stores: StoreOption[], now: Date, channels: string[] = []) {
  const [current, yesterday, lastWeek] = sampleTotals(channels);
  return stores
    .filter((store) => sampleHasSource(store.id, LIVE_TABLE))
    .flatMap((store) =>
      liveReaders.metrics.map((metric) =>
        LiveMetricRow.parse({
          sm_store_id: store.id,
          date: calendarDate(now, store.timeZone ?? "UTC"),
          store_timezone: store.timeZone ?? "UTC",
          store_currency_code: store.currency ?? "USD",
          table_built_at: stamp(minutesBefore(now, 20)),
          metric_name: metric.name,
          value: evaluate(metric, current),
          state: "ready",
          reason: null,
          captured_through: stamp(minutesBefore(now, metric.family === "ads" ? 60 : 25)),
          prior_day_value: metric.comparisons.length ? evaluate(metric, yesterday) : null,
          prior_week_value: metric.comparisons.length ? evaluate(metric, lastWeek) : null,
        }),
      ),
    );
}

export function sampleLiveHours(stores: StoreOption[], now: Date, channels: string[] = []) {
  const [current, yesterday, lastWeek] = sampleTotals(channels);
  return stores
    .filter((store) => sampleHasSource(store.id, LIVE_TABLE))
    .flatMap((store) => {
      const zone = store.timeZone ?? "UTC";
      const date = calendarDate(now, zone);
      // Real UTC hours through now. The table has no row for the skipped spring-forward
      // hour and one row for both fall-back clock hours, so a repeated local hour folds.
      const hours = new Map<string, Date>();
      for (let index = 0; index < 60; index++) {
        const at = new Date(Date.parse(`${date}T00:00:00Z`) + (index - 18) * 3600000);
        const local = calendarDateTime(at, zone);
        if (calendarDate(at, zone) === date && at <= now && !hours.has(local)) hours.set(local, at);
      }
      const points = [...hours.entries()].sort(([a], [b]) => a.localeCompare(b));
      // Each hour's share by the day's shape, so the last hour's running total is the day's so far.
      const running = (shape: number[]) => {
        const weights = points.map(([local]) => shape[Number(local.slice(11, 13))] ?? 1);
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        let sum = 0;
        return weights.map((weight) => (sum += weight) / total);
      };
      const [todayShare, priorShare] = [running(TODAY_SHAPE), running(PRIOR_SHAPE)];
      const share = (index: number, total: string | null, shares = todayShare) =>
        total === null ? 0 : Math.round((shares[index] ?? 1) * Number(total));
      return PACING_METRICS.flatMap((name) => {
        const metric = liveMetrics.get(name);
        if (!metric) throw new Error(`The Live contract has no ${name}`);
        const [today, day, week] = [current, yesterday, lastWeek].map((totals) => evaluate(metric, totals));
        return points.map(([local, at], index) =>
          LiveHourRow.parse({
            sm_store_id: store.id,
            date,
            hour_start_local_datetime: local,
            hour_start_at: stamp(at),
            store_timezone: zone,
            store_currency_code: store.currency ?? "USD",
            metric_name: name,
            state: "ready",
            value: String(share(index, today ?? null) - (index === 0 ? 0 : share(index - 1, today ?? null))),
            cumulative_value: String(share(index, today ?? null)),
            prior_day_cumulative_value: String(share(index, day ?? null, priorShare)),
            prior_week_cumulative_value: String(share(index, week ?? null, priorShare)),
          }),
        );
      });
    });
}
