import { z } from "zod";
import { bq } from "@/lib/data/decode";
/** reader_today: one row per store and published metric, for the store's local today. */
export const LiveMetricRow = z.object({
  sm_store_id: bq.string(),
  date: bq.date(),
  store_timezone: bq.string(),
  store_currency_code: bq.string().nullable(),
  table_built_at: bq.timestamp(),
  metric_name: bq.string(),
  value: bq.numeric().nullable(),
  state: bq.string(),
  reason: bq.string().nullable(),
  captured_through: bq.timestamp().nullable(),
  prior_day_value: bq.numeric().nullable(),
  prior_week_value: bq.numeric().nullable(),
});
export type LiveMetricRow = z.infer<typeof LiveMetricRow>;
/** reader_hourly: one row per store, metric and local hour of today, with running totals. */
export const LiveHourRow = z.object({
  sm_store_id: bq.string(),
  date: bq.date(),
  hour_start_local_datetime: bq.string(),
  hour_start_at: bq.timestamp(),
  store_timezone: bq.string(),
  store_currency_code: bq.string().nullable(),
  metric_name: bq.string(),
  state: bq.string(),
  value: bq.numeric().nullable(),
  cumulative_value: bq.numeric().nullable(),
  prior_day_cumulative_value: bq.numeric().nullable(),
  prior_week_cumulative_value: bq.numeric().nullable(),
});
export type LiveHourRow = z.infer<typeof LiveHourRow>;
export const ScopeRow = z.object({
  sm_store_id: bq.string(),
  built_at: bq.timestamp(),
});
export type ScopeRow = z.infer<typeof ScopeRow>;
