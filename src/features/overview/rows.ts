/**
 * The overview query's result row, decoded exactly. Both the live query and
 * the sample produce rows in BigQuery's wire format and decode through this
 * schema, so the sample cannot drift from the live shape.
 */
import { z } from "zod";
import { bq } from "@/lib/data/decode";
import { VALID_SALES_CHANNELS } from "@/lib/sales-channels";
import type { OverviewData } from "./queries";

export const OVERVIEW_RELATION = "rpt_executive_summary_daily";
export const OverviewChannelRow = z.object({ channel: bq.string() });

const Contributions = z
  .array(
    z.object({
      channel: z.string().nullable(),
      revenue: bq.numeric().nullable(),
    }),
  )
  .max(VALID_SALES_CHANNELS.length);

export const OverviewRow = z.object({
  contributions_json: z.string().nullable().optional(),
  date: bq.date(),
  net_revenue: bq.numeric().nullable(),
  order_count: bq.float64().nullable(),
  website_sessions: bq.int64().nullable(),
  ad_spend: bq.numeric().nullable(),
  period_date: bq.date(),
  period_net_revenue: bq.numeric().nullable(),
  period_order_count: bq.float64().nullable(),
  period_website_sessions: bq.int64().nullable(),
  period_ad_spend: bq.numeric().nullable(),
  total_gross: bq.numeric().nullable(),
  total_discounts: bq.numeric().nullable(),
  total_refunds: bq.numeric().nullable(),
  total_net_revenue: bq.numeric().nullable(),
  total_order_count: bq.float64().nullable(),
  total_website_sessions: bq.int64().nullable(),
  total_ad_spend: bq.numeric().nullable(),
  total_first_revenue: bq.numeric().nullable(),
  total_first_orders: bq.float64().nullable(),
  total_repeat_revenue: bq.numeric().nullable(),
  total_repeat_orders: bq.float64().nullable(),
  /** Latest date with rows in this period. The same value on every row. */
  latest_date: bq.date().nullable(),
});

export type OverviewRowData = z.output<typeof OverviewRow>;

export function toOverviewData(rows: OverviewRowData[]): OverviewData {
  const first = rows[0];
  const parsed = first?.contributions_json ? Contributions.safeParse(JSON.parse(first.contributions_json)) : null;
  return {
    ...(first?.contributions_json ? { contributions: parsed?.success ? parsed.data : null } : {}),
    revenue: first
      ? {
          gross: first.total_gross,
          discounts: first.total_discounts,
          refunds: first.total_refunds,
          net: first.total_net_revenue,
        }
      : null,
    purchases: first
      ? {
          first: { netRevenue: first.total_first_revenue, orders: first.total_first_orders },
          repeat: { netRevenue: first.total_repeat_revenue, orders: first.total_repeat_orders },
        }
      : null,
    days: rows.map((row) => ({
      date: row.date,
      netRevenue: row.net_revenue,
      orders: row.order_count,
      sessions: row.website_sessions,
      adSpend: row.ad_spend,
    })),
    summaries: [
      ...new Map(
        rows.map((row) => [
          row.period_date,
          {
            date: row.period_date,
            netRevenue: row.period_net_revenue,
            orders: row.period_order_count,
            sessions: row.period_website_sessions,
            adSpend: row.period_ad_spend,
          },
        ]),
      ).values(),
    ],
    totals: first
      ? {
          netRevenue: first.total_net_revenue,
          orders: first.total_order_count,
          sessions: first.total_website_sessions,
          adSpend: first.total_ad_spend,
        }
      : null,
    latestDate: first?.latest_date ?? null,
    earliestDate: first?.date ?? null,
  };
}
