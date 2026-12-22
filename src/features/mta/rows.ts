import { z } from "zod";
import { bq } from "@/lib/data/decode";
import { safeImageUrl } from "@/lib/image-url";
import { addDays } from "@/lib/filters";

export const JOURNEYS_RELATION = "obt_purchase_journeys_with_mta_models";
export const AD_ATTRIBUTION_RELATION = "rpt_ad_attribution_performance_daily";
/** The two as a report source names them, so the data dictionary finds the dataset they are published in. */
export const JOURNEYS_SOURCE = `experimental.${JOURNEYS_RELATION}`;
export const AD_ATTRIBUTION_SOURCE = `experimental.${AD_ATTRIBUTION_RELATION}`;

/**
 * The six dimensions the journeys table models. `field` names the per-dimension struct field
 * (dimension_value, *_impact, days_to_conversion); `plural` names the field in
 * sm_is_purchase_attributable_by and unique_dimension_value_count. `one`, `many` and `short` are the
 * store owner's words for a journey's count of values. Code picks one; the URL only names it.
 */
export const MTA_DIMENSIONS = [
  {
    value: "marketing_channel",
    label: "Marketing channel",
    field: "marketing_channel",
    plural: "marketing_channels",
    one: "marketing channel",
    many: "marketing channels",
    short: "Channels",
  },
  { value: "ad", label: "Ad", field: "ad", plural: "ads", one: "ad", many: "ads", short: "Ads" },
  {
    value: "campaign",
    label: "Campaign",
    field: "campaign",
    plural: "campaigns",
    one: "campaign",
    many: "campaigns",
    short: "Campaigns",
  },
  {
    value: "ad_group",
    label: "Ad group",
    field: "ad_group",
    plural: "ad_groups",
    one: "ad group",
    many: "ad groups",
    short: "Ad groups",
  },
  {
    value: "landing_page",
    label: "Landing page",
    field: "landing_page",
    plural: "landing_pages",
    one: "landing page",
    many: "landing pages",
    short: "Landing pages",
  },
  {
    value: "email_sms",
    label: "Email and SMS",
    field: "email_sms",
    plural: "email_sms",
    one: "email or SMS message",
    many: "email and SMS messages",
    short: "Messages",
  },
] as const;
export type MtaDimension = (typeof MTA_DIMENSIONS)[number]["value"];

/** Journeys need at least this many distinct values of the dimension; 1 keeps every attributable journey. */
export const MIN_VALUE_CHOICES = ["1", "2", "3", "4", "5"] as const;
export type MinValues = (typeof MIN_VALUE_CHOICES)[number];
/** Journeys with this many distinct values or more share one depth bucket. */
export const DEPTH_CAP = 10;
/** Depth buckets run from 0 (an attributable journey with no counted value) to DEPTH_CAP. */
export const DEPTH_BUCKETS = DEPTH_CAP + 1;
/** A ranked list of up to MAX_NAMED_VALUES + 1 values shows them all; a longer one shows this many and sums the rest into one row. */
export const MAX_NAMED_VALUES = 99;
/** SourceMedium's default attribution window: a touch can be credited for purchases up to this many days later. */
export const MTA_LOOKBACK_DAYS = 120;
/** The ad list shows the ads with the most spend, at most this many. */
export const MAX_ADS = 200;

/**
 * Whether dates ending on `to` end inside the attribution window before `today`, so purchases still to come can
 * credit their touches. A range ending exactly MTA_LOOKBACK_DAYS ago is complete.
 */
export function stillMaturing(to: string, today: string) {
  return to > addDays(today, -MTA_LOOKBACK_DAYS);
}
/** More tracking sources than this fails Attribution health as result_too_large rather than totalling a partial list. */
export const MAX_SOURCES = 20;

const count = bq.int64();
const money = bq.numeric().nullable();
/** Linear credit and platform revenue are FLOAT64 in the warehouse. */
const approximate = bq.float64().nullable();

/**
 * Modeled journeys by how many distinct values of the dimension they touched. `can_differ` counts those the
 * models can credit differently: more than one value, or a last touch on another value than the first, because
 * last touch also credits visits that count leaves out (brand search).
 */
export const DepthRow = z.object({ distinct_values: count, purchases: count, can_differ: count, revenue: money });
export type Depth = z.output<typeof DepthRow>;

/** Credit per dimension value; a null value is the "All other values" rollup. */
export const CreditRow = z.object({
  dimension_value: bq.string().nullable(),
  first_revenue: money,
  linear_revenue: approximate,
  last_revenue: money,
  first_conversions: bq.int64().nullable(),
  linear_conversions: approximate,
  last_conversions: bq.int64().nullable(),
  value_count: count,
});
export type Credit = z.output<typeof CreditRow>;

/** Modeled journeys by their first-touch value; a null value is the rollup. */
export const DaysRow = z.object({
  first_value: bq.string().nullable(),
  purchases: count,
  total_days: count,
  revenue: money,
  value_count: count,
});
export type Days = z.output<typeof DaysRow>;

/**
 * Online DTC, non-brand spend and credit per ad, and one row with a null ad_id for the rest: visits matched
 * only to a campaign or ad group, and spend reported above the ad. The table holds no credit for a visit that
 * matches none of the three. Totals cover every row before the ads are cut to MAX_ADS.
 */
export const AdRow = z.object({
  platform: bq.string().nullable(),
  ad_id: bq.string().nullable(),
  ad_name: bq.string().nullable(),
  campaign_name: bq.string().nullable(),
  image_url: bq.string().nullable().transform(safeImageUrl),
  spend: money,
  first_revenue: money,
  linear_revenue: approximate,
  last_revenue: money,
  platform_revenue: approximate,
  total_spend: money,
  total_first_revenue: money,
  total_linear_revenue: approximate,
  total_last_revenue: money,
  total_platform_revenue: approximate,
  ad_count: count,
});
export type AdCredit = z.output<typeof AdRow>;
export type Ad = AdCredit & { ad_id: string };
export type Ads = { rows: Ad[]; unmatched: AdCredit | null; truncated: boolean };

/** The listed ads apart from what matched no ad; `truncated` says more ads had credit or spend. */
export function splitAds(rows: readonly AdCredit[]): Ads {
  return {
    rows: rows.filter((row): row is Ad => row.ad_id !== null),
    unmatched: rows.find((row) => row.ad_id === null) ?? null,
    truncated: (rows[0]?.ad_count ?? 0n) > BigInt(MAX_ADS),
  };
}
