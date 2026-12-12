import { LiveRow, PacingRow, MerRow } from "./rows";
import { calendarDate, calendarDateTime } from "@/lib/format";
import type { StoreOption } from "@/lib/data/stores.server";
import type { Family } from "./sql";
import { sampleHasSource } from "@/lib/sample/stores";
const stamp = (now: Date) => String(BigInt(now.getTime()) * 1000n);
export function sampleLiveFamily(stores: StoreOption[], family: Family, now: Date) {
  return stores
    .filter((store) => sampleHasSource(store.id, "rpt_live_status"))
    .map((store) =>
      LiveRow.parse({
        smcid: store.id,
        date: calendarDate(now, store.timeZone ?? "UTC"),
        reporting_timezone: store.timeZone ?? "UTC",
        currency_code: store.currency ?? "USD",
        state: "ready",
        reason: null,
        sources: { orders: "shopify", sessions: "ga4_streaming", ads: "Facebook, Google Ads, TikTok" }[family],
        source_timezones: store.timeZone ?? "UTC",
        checked_at: stamp(now),
        available_from: stamp(new Date(now.getTime() - 86400000)),
        published_capture_started_at: family === "ads" ? stamp(new Date(now.getTime() - 3600000)) : null,
        last_activity_at: stamp(now),
        queried_at: stamp(now),
        basis: "live_provisional",
        ...{
          orders: {
            order_count: "42",
            order_gross_revenue: "4600",
            order_discounts: "-400",
            order_gross_revenue_after_discounts: "4200",
          },
          sessions: { website_sessions: "2400" },
          ads: { ad_spend: "600", ad_impressions: "120000", ad_clicks: "1800" },
        }[family],
      }),
    );
}
export function sampleLivePacing(stores: StoreOption[], daysAgo: number, now: Date) {
  return stores
    .filter((store) => sampleHasSource(store.id, "rpt_live_status"))
    .flatMap((store) => {
      const zone = store.timeZone ?? "UTC";
      const localToday = calendarDate(now, zone);
      const cutoffTime = calendarDateTime(now, zone).slice(11, 19);
      const date = new Date(Date.parse(`${localToday}T12:00:00Z`) - daysAgo * 86400000).toISOString().slice(0, 10);
      // Enumerate real UTC hours: spring skips an hour; fall preserves both offsets.
      const hours = Array.from(
        { length: 60 },
        (_, index) => new Date(Date.parse(`${date}T00:00:00Z`) + (index - 18) * 3600000),
      ).filter(
        (at) =>
          calendarDate(at, zone) === date &&
          (daysAgo === 0 ? at <= now : calendarDateTime(at, zone).slice(11, 19) <= cutoffTime),
      );
      return hours.map((at, index) =>
        PacingRow.parse({
          smcid: store.id,
          date,
          hour_start_at: stamp(at),
          local_hour: calendarDateTime(at, zone),
          reporting_timezone: zone,
          currency_code: store.currency ?? "USD",
          cumulative_order_count: String(Math.round(((index + 1) * (daysAgo === 0 ? 42 : 36)) / hours.length)),
          cumulative_sales: String(Math.round(((index + 1) * (daysAgo === 0 ? 4200 : 3480)) / hours.length)),
          basis: daysAgo === 0 ? "live_provisional" : "settled_core",
          queried_at: stamp(now),
        }),
      );
    });
}

export function sampleLiveMer(stores: StoreOption[], now: Date) {
  return stores
    .filter((store) => sampleHasSource(store.id, "rpt_live_status"))
    .map((store) =>
      MerRow.parse({
        smcid: store.id,
        date: calendarDate(now, store.timeZone ?? "UTC"),
        currency_code: store.currency ?? "USD",
        provisional_mer: "7",
        published_capture_started_at: stamp(new Date(now.getTime() - 3600000)),
      }),
    );
}
