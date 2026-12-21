import { z } from "zod";
import { appConfig } from "@/app.config";
import { bq } from "@/lib/data/decode";
import { periodCoverageFields, periodFields } from "@/lib/data/period-sql";
import { MAX_SOURCES, MTA_DIMENSIONS, type MtaDimension } from "./rows";

export const ORDERS_RELATION = "obt_orders";

/**
 * Why a tracked purchase cannot be credited to a marketing channel, in the order a purchase is
 * assigned one: each purchase not creditable falls in exactly the first that applies.
 */
export const UNCREDITED_REASONS = [
  { value: "purchase_only", label: "Only the purchase was recorded" },
  { value: "email_sms_only", label: "Only email or SMS touches" },
  { value: "no_channel", label: "No touch with a creditable channel" },
] as const;
export type UncreditedReason = (typeof UNCREDITED_REASONS)[number]["value"];

/** The headline measures compared across periods; each is summed as `name`, `previous_name` and `second_name`. */
export const HEALTH_PERIOD_COUNTS = ["purchases", "creditable", "multi_touch", "orders", "tracked_orders"] as const;

/** The health statement's rows: the whole period, each tracking source, and each source's day. */
export const HEALTH_KINDS = ["total", "source", "day"] as const;

/** One total row, one per source and one per source and selected day. More fails as result_too_large. */
export const MAX_HEALTH_ROWS = 1 + MAX_SOURCES + MAX_SOURCES * appConfig.dateRange.maxDays;

/** Waterfall levels the ad table reports spend at; another value is shown as stored. */
export const SPEND_LEVELS = [
  { value: "ad_level", label: "Ad" },
  { value: "ad_group_level", label: "Ad group" },
  { value: "campaign_level", label: "Campaign" },
  { value: "channel_level", label: "Channel only" },
] as const;
/** The four known levels, plus room for a few stored values the app does not name. */
export const MAX_SPEND_LEVELS = 8;

const count = bq.int64();
const money = bq.numeric().nullable();

export const HealthRow = z.object({
  kind: z.enum(HEALTH_KINDS),
  day: bq.date().nullable(),
  source_system: bq.string().nullable(),
  ...periodFields(HEALTH_PERIOD_COUNTS, bq.int64().nullable()),
  ...periodFields(["revenue"], money),
  ...Object.fromEntries(UNCREDITED_REASONS.map(({ value }) => [value, count])),
  ...Object.fromEntries(
    MTA_DIMENSIONS.flatMap(({ value }) => [
      [`${value}_purchases`, count],
      [`${value}_revenue`, money],
    ]),
  ),
  ...periodCoverageFields,
});
type PeriodName<N extends string> = N | `previous_${N}` | `second_${N}`;
export type Health = {
  kind: (typeof HEALTH_KINDS)[number];
  day: string | null;
  source_system: string | null;
  latest_date: string | null;
  previous_latest_date: string | null;
  second_latest_date: string | null;
} & Record<PeriodName<(typeof HEALTH_PERIOD_COUNTS)[number]>, bigint | null> &
  Record<PeriodName<"revenue">, string | null> &
  Record<UncreditedReason, bigint> &
  Record<`${MtaDimension}_purchases`, bigint> &
  Record<`${MtaDimension}_revenue`, string | null>;

/** Online DTC ad spend at one waterfall level, and the part on rows that received any credit. */
export const SpendRow = z.object({
  waterfall_level: bq.string().nullable(),
  spend: money,
  credited_spend: money,
});
export type Spend = z.output<typeof SpendRow>;
