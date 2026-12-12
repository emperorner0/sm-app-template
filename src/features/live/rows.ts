import { z } from "zod";
import { bq } from "@/lib/data/decode";
const context = {
  smcid: bq.string(),
  date: bq.date(),
  reporting_timezone: bq.string(),
  currency_code: bq.string().nullable(),
  state: bq.string(),
  reason: bq.string().nullable(),
  sources: bq.string().nullable(),
  source_timezones: bq.string().nullable(),
  checked_at: bq.timestamp().nullable(),
  available_from: bq.timestamp().nullable(),
  published_capture_started_at: bq.timestamp().nullable(),
  last_activity_at: bq.timestamp().nullable(),
  queried_at: bq.timestamp(),
  basis: bq.string(),
};
export const LiveRow = z.object({
  ...context,
  order_count: bq.int64().nullable().optional(),
  order_gross_revenue: bq.numeric().nullable().optional(),
  order_discounts: bq.numeric().nullable().optional(),
  order_gross_revenue_after_discounts: bq.numeric().nullable().optional(),
  website_sessions: bq.int64().nullable().optional(),
  ad_spend: bq.numeric().nullable().optional(),
  ad_impressions: bq.int64().nullable().optional(),
  ad_clicks: bq.int64().nullable().optional(),
});
export type LiveRow = z.infer<typeof LiveRow>;
export const PacingRow = z.object({
  smcid: bq.string(),
  date: bq.date(),
  hour_start_at: bq.timestamp(),
  local_hour: bq.string(),
  reporting_timezone: bq.string(),
  currency_code: bq.string().nullable(),
  cumulative_order_count: bq.int64().nullable(),
  cumulative_sales: bq.numeric().nullable(),
  basis: bq.string(),
  queried_at: bq.timestamp(),
});
export type PacingRow = z.infer<typeof PacingRow>;
export const MerRow = z.object({
  smcid: bq.string(),
  date: bq.date(),
  currency_code: bq.string().nullable(),
  provisional_mer: bq.float64().nullable(),
  published_capture_started_at: bq.timestamp().nullable(),
});
export const StatusRow = z.object({
  smcid: bq.string(),
  state: bq.string(),
  scope_revision: bq.string(),
});
export type StatusRow = z.infer<typeof StatusRow>;
