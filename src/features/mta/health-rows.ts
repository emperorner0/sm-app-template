import { z } from "zod";
import { appConfig } from "@/app.config";
import { bq } from "@/lib/data/decode";
import { periodCoverageFields, periodFields } from "@/lib/data/period-sql";
import { MAX_SOURCES, MTA_DIMENSIONS, type MtaDimension } from "./rows";

export const ORDERS_RELATION = "obt_orders";

/** Whether a reason can point to a tracking or tagging problem, or is how the channel models work. */
export const REASON_GROUPS = [
  { value: "check", label: "Worth checking" },
  { value: "design", label: "Not credited by design" },
] as const;

/**
 * Why a valid Online DTC order cannot be credited to a marketing channel, in the order an order is
 * assigned one: each order not creditable falls in exactly the first that applies.
 */
export const UNCREDITED_REASONS = [
  { value: "not_tracked", group: "check", label: "No tracked journey" },
  { value: "purchase_only", group: "check", label: "No qualifying visit" },
  { value: "email_sms_only", group: "design", label: "Email or SMS, no creditable channel" },
  { value: "unmatched_tags", group: "check", label: "Tagged, but no channel rule matches" },
  { value: "excluded_channel", group: "design", label: "A channel the models never credit" },
  { value: "untagged", group: "check", label: "Only untagged visits" },
] as const;
export type UncreditedReason = (typeof UNCREDITED_REASONS)[number]["value"];
/** The reasons whose touches carry tags worth listing: what the tags table and support request read. */
export const TAGGED_REASONS = ["unmatched_tags", "excluded_channel"] as const satisfies readonly UncreditedReason[];
export type TaggedReason = (typeof TAGGED_REASONS)[number];

/** The headline counts compared across periods; each is counted as `name`, `previous_name` and `second_name`. */
export const HEALTH_PERIOD_COUNTS = ["orders", "tracked_orders", "creditable", "visited", "renewal_orders"] as const;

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
  ...Object.fromEntries(
    UNCREDITED_REASONS.flatMap(({ value }) => [
      [value, count],
      [`${value}_revenue`, money],
    ]),
  ),
  ...Object.fromEntries(
    MTA_DIMENSIONS.flatMap(({ value }) => [
      [`${value}_orders`, count],
      [`${value}_revenue`, money],
    ]),
  ),
  ...periodCoverageFields,
  ...periodFields(["tracked_latest_date"], bq.date().nullable()),
});
type PeriodName<N extends string> = N | `previous_${N}` | `second_${N}`;
export type Health = {
  kind: (typeof HEALTH_KINDS)[number];
  day: string | null;
  source_system: string | null;
  latest_date: string | null;
  previous_latest_date: string | null;
  second_latest_date: string | null;
} & Record<PeriodName<"tracked_latest_date">, string | null> &
  Record<PeriodName<(typeof HEALTH_PERIOD_COUNTS)[number]>, bigint | null> &
  Record<PeriodName<"revenue">, string | null> &
  Record<UncreditedReason, bigint> &
  Record<`${UncreditedReason}_revenue`, string | null> &
  Record<`${MtaDimension}_orders`, bigint> &
  Record<`${MtaDimension}_revenue`, string | null>;

/** Tags listed per reason, and one more read to tell a full list from a longer one. */
export const MAX_TAGS_PER_REASON = 25;
export const MAX_TAG_ROWS = TAGGED_REASONS.length * (MAX_TAGS_PER_REASON + 1);

/**
 * One tag behind orders of a tagged reason: its channel, UTM source and medium (lower-cased, with
 * `(not set)` read as none), or the referrer when the touch had no UTM. `tags` is how many distinct tags
 * the reason has in all, so the page can say how many it is not listing.
 */
export const TagRow = z.object({
  reason: z.enum(TAGGED_REASONS),
  channel: bq.string().nullable(),
  utm_source: bq.string().nullable(),
  utm_medium: bq.string().nullable(),
  referrer: bq.string().nullable(),
  orders: count,
  revenue: money,
  tags: count,
});
export type Tag = z.output<typeof TagRow>;

/** Online DTC ad spend at one waterfall level, and the part on rows that received any credit. */
export const SpendRow = z.object({
  waterfall_level: bq.string().nullable(),
  spend: money,
  credited_spend: money,
});
export type Spend = z.output<typeof SpendRow>;
