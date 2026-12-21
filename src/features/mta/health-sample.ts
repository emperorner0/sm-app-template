/**
 * Attribution health on synthetic orders: every sample journey is a tracked order, plus orders tracking
 * missed, aggregated as healthSql, tagsSql and spendSql aggregate the warehouse, so the sample's sections
 * agree with each other and with Multi-touch attribution's.
 */
import { EXAMPLES, type Group, type Compared } from "./evidence";
import type { BaselineRanges } from "@/lib/comparison";
import { datesInRange, type DateRange, type ReportFilters } from "@/lib/filters";
import { samplePaidSource } from "@/lib/sample/ad-delivery";
import { randomInt, seededRandom } from "@/lib/sample/random";
import { SAMPLE_STORE_SCALE } from "@/lib/sample/stores";
import {
  MAX_TAGS_PER_REASON,
  SPEND_LEVELS,
  UNCREDITED_REASONS,
  type Health,
  type Spend,
  type Tag,
  type TaggedReason,
  type UncreditedReason,
} from "./health-rows";
import { tagLabel } from "./health-summary";
import { profile, matches } from "./sample-scope";
import type { HealthFilters } from "./queries";
import { MTA_DIMENSIONS } from "./rows";
import { money, sampleJourneys, type Journey } from "./sample";

/** Valid Online DTC orders per day that tracking missed, per unit of store scale, at most. */
const MAX_UNTRACKED_ORDERS_PER_DAY = 14;
const MIN_UNTRACKED_CENTS = 2_500;
const MAX_UNTRACKED_CENTS = 18_000;
/** Of the orders with touches but no channel credit and no email or SMS, the share whose tags no rule matched. */
const UNMATCHED_SHARE = 0.45;
/** Of the same orders, the share (after the unmatched ones) with only touches the models leave out. */
const EXCLUDED_SHARE = 0.1;
/** Sample tags, as raw as stores record them: unmatched ones and a left-out brand search. */
const UNMATCHED_TAGS = [
  { utm_source: "Shopify", utm_medium: "Web", referrer: null },
  { utm_source: "superfiliate", utm_medium: "PP", referrer: null },
  { utm_source: "AMZN_US_ShopDirect", utm_medium: null, referrer: null },
  { utm_source: null, utm_medium: null, referrer: "loopreturns" },
] as const;
const EXCLUDED_TAGS = [{ utm_source: "google", utm_medium: "cpc", referrer: null }] as const;
/**
 * The level each sample campaign's spend is reported at, by its place among the campaigns: most at ad
 * level, and at least one at each other level, so every row of the section shows.
 */
const CAMPAIGN_LEVELS = [0, 0, 1, 0, 2, 0, 3] as const;
/** Share of sample placements at each level that received any credit, in SPEND_LEVELS order. */
const CREDITED_SHARE = [0.85, 0.7, 0.6, 0] as const;

type Bucket = UncreditedReason | "creditable";
/** One sample order: a tracked journey's, or one tracking missed. */
type Order = {
  date: string;
  cents: bigint;
  details: ReturnType<typeof profile>;
  reason: Bucket;
  journey: Journey | null;
  tag: { utm_source: string | null; utm_medium: string | null; referrer: string | null } | null;
};

function trackedOrder(journey: Journey): Order {
  const random = seededRandom(`mta-health|${journey.seed}`);
  random(); // Keep the tag split stable for the existing sample seeds.
  const split = random();
  const pick = random();
  const base = { date: journey.date, cents: journey.cents, details: profile(journey.seed), journey, tag: null };
  if (journey.touches.marketing_channel.length > 0) return { ...base, reason: "creditable" };
  if (journey.purchaseOnly || MTA_DIMENSIONS.every(({ value }) => journey.touches[value].length === 0))
    return { ...base, reason: "purchase_only" };
  if (journey.emailSmsOnly) return { ...base, reason: "email_sms_only" };
  if (split < UNMATCHED_SHARE)
    return { ...base, reason: "unmatched_tags", tag: UNMATCHED_TAGS[Math.floor(pick * UNMATCHED_TAGS.length)] ?? null };
  if (split < UNMATCHED_SHARE + EXCLUDED_SHARE) return { ...base, reason: "excluded_channel", tag: EXCLUDED_TAGS[0] };
  return { ...base, reason: "untagged" };
}

/** The orders tracking missed on each date: never renewals, each with its own revenue. */
function untrackedOrders(storeId: string, range: DateRange): Order[] {
  const scale = SAMPLE_STORE_SCALE.get(storeId) ?? 0;
  return datesInRange(range).flatMap((date) => {
    const random = seededRandom(`mta-untracked|${storeId}|${date}`);
    const count = Math.round(random() * MAX_UNTRACKED_ORDERS_PER_DAY * scale);
    return Array.from({ length: count }, (_, i) => ({
      date,
      cents: BigInt(randomInt(random, MIN_UNTRACKED_CENTS, MAX_UNTRACKED_CENTS)),
      details: profile(`${storeId}|${date}|untracked|${i}`, false),
      reason: "not_tracked" as const,
      journey: null,
      tag: null,
    }));
  });
}

/** A period's orders, renewals included; empty when the comparison is off. */
export function sampleOrders(filters: HealthFilters, range: DateRange | null): Order[] {
  const { storeId } = filters;
  if (!range) return [];
  return [...sampleJourneys(storeId, range).map(trackedOrder), ...untrackedOrders(storeId, range)].filter((o) =>
    matches(filters, o.details),
  );
}

export const inScope = (filters: HealthFilters) => (order: Order) =>
  filters.renewals === "include" || !order.details.renewal;
const countOf = (orders: readonly Order[], keep: (order: Order) => boolean = () => true) =>
  BigInt(orders.filter(keep).length);
const centsOf = (orders: readonly Order[]) => orders.reduce((total, order) => total + order.cents, 0n);
const revenueOf = (orders: readonly Order[]) => (orders.length ? money(centsOf(orders)) : null);
const visited = (order: Order) => order.journey !== null && order.reason !== "purchase_only";

/** One period's compared measures, under `prefix`, over that period's orders (renewals counted apart). */
function periodMeasures(all: readonly Order[], filters: HealthFilters, prefix: "" | "previous_" | "second_") {
  const orders = all.filter(inScope(filters));
  const tracked = orders.filter((order) => order.journey !== null);
  return {
    [`${prefix}orders`]: countOf(orders),
    [`${prefix}tracked_orders`]: countOf(tracked),
    [`${prefix}creditable`]: countOf(orders, (order) => order.reason === "creditable"),
    [`${prefix}visited`]: countOf(orders, visited),
    [`${prefix}renewal_orders`]: countOf(all, (order) => order.details.renewal),
    [`${prefix}revenue`]: revenueOf(orders),
    [`${prefix}latest_date`]:
      all
        .filter((order) => order.journey !== null)
        .map((order) => order.date)
        .toSorted()
        .at(-1) ?? null,
  };
}

/** The selected period's reasons and what each dimension can attribute, over in-scope orders. */
function selectedMeasures(orders: readonly Order[]) {
  const reasons = Object.fromEntries(
    UNCREDITED_REASONS.flatMap(({ value }) => {
      const mine = orders.filter((order) => order.reason === value);
      return [
        [value, BigInt(mine.length)],
        [`${value}_revenue`, revenueOf(mine)],
      ];
    }),
  );
  const dimensions = Object.fromEntries(
    MTA_DIMENSIONS.flatMap(({ value }) => {
      const mine = orders.filter((order) => (order.journey?.touches[value].length ?? 0) > 0);
      return [
        [`${value}_orders`, BigInt(mine.length)],
        [`${value}_revenue`, revenueOf(mine)],
      ];
    }),
  );
  return { ...reasons, ...dimensions };
}

const EMPTY_PERIOD = (prefix: "previous_" | "second_") => ({
  [`${prefix}orders`]: 0n,
  [`${prefix}tracked_orders`]: 0n,
  [`${prefix}creditable`]: 0n,
  [`${prefix}visited`]: 0n,
  [`${prefix}renewal_orders`]: 0n,
  [`${prefix}revenue`]: null,
  [`${prefix}latest_date`]: null,
});

function groupRow(
  kind: Health["kind"],
  day: string | null,
  source: string | null,
  orders: Order[],
  filters: HealthFilters,
): Health {
  return {
    kind,
    day,
    source_system: source,
    ...periodMeasures(orders, filters, ""),
    ...EMPTY_PERIOD("previous_"),
    ...EMPTY_PERIOD("second_"),
    ...selectedMeasures(orders.filter(inScope(filters))),
  } as Health;
}

export function sampleHealth(filters: HealthFilters, [baseline, second]: BaselineRanges): Health[] {
  const orders = sampleOrders(filters, filters.range);
  if (orders.length === 0) return [];
  const total = {
    ...groupRow("total", null, null, orders, filters),
    ...(baseline ? periodMeasures(sampleOrders(filters, baseline), filters, "previous_") : {}),
    ...(second ? periodMeasures(sampleOrders(filters, second), filters, "second_") : {}),
  } as Health;
  // Source and day rows cover tracked, in-scope orders only, as in healthSql.
  const tracked = orders.filter((order) => order.journey !== null && inScope(filters)(order));
  const bySource = Map.groupBy(tracked, (order) => order.journey?.source ?? "(none)");
  const sources = [...bySource.entries()]
    .map(([source, mine]) => groupRow("source", null, source, mine, filters))
    .toSorted((a, b) => Number((b.orders ?? 0n) - (a.orders ?? 0n)));
  const days = [...Map.groupBy(tracked, (order) => `${order.date}|${order.journey?.source}`).values()].map((mine) =>
    groupRow("day", mine[0]?.date ?? null, mine[0]?.journey?.source ?? null, mine, filters),
  );
  return [total, ...sources, ...days];
}

/** The sample's tags per tagged reason, each reason's largest first plus one, as tagsSql returns them. */
export function sampleHealthTags(filters: HealthFilters): Tag[] {
  const orders = sampleOrders(filters, filters.range).filter(inScope(filters));
  const reasons: TaggedReason[] = ["excluded_channel", "unmatched_tags"];
  return reasons.flatMap((reason) => {
    const mine = orders.filter((order) => order.reason === reason && order.tag);
    const groups = [...Map.groupBy(mine, (order) => JSON.stringify(order.tag)).values()].map((group) => {
      const tag = group[0]?.tag ?? { utm_source: null, utm_medium: null, referrer: null };
      return {
        reason,
        channel: reason === "excluded_channel" ? "brand_search" : "(other)",
        ...tag,
        orders: BigInt(group.length),
        revenue: money(centsOf(group)),
        cents: centsOf(group),
      };
    });
    const ranked = groups.toSorted((a, b) => Number(b.orders - a.orders) || Number(b.cents - a.cents));
    return ranked
      .slice(0, MAX_TAGS_PER_REASON + 1)
      .map(({ cents: _cents, ...row }) => ({ ...row, tags: BigInt(ranked.length) }));
  });
}

/** The sample campaign's reporting level, fixed per campaign. */
function levelOf(campaignId: string, campaigns: readonly string[]): (typeof SPEND_LEVELS)[number]["value"] {
  const index = CAMPAIGN_LEVELS[campaigns.indexOf(campaignId) % CAMPAIGN_LEVELS.length] ?? 0;
  return SPEND_LEVELS[index]?.value ?? "ad_level";
}

/** Online DTC spend by level from the sample's paid delivery; each placement is credited or not over the dates. */
export function sampleSpend(filters: ReportFilters): Spend[] {
  const rows = samplePaidSource(filters.storeId, filters.range);
  const placements = Map.groupBy(rows, (row) => `${row.source_system}|${row.campaign.id}|${row.names.ad}`);
  const campaigns = [...new Set(rows.map((row) => row.campaign.id))].toSorted();
  const levels = [...placements.entries()].map(([key, mine]) => {
    const level = levelOf(mine[0]?.campaign.id ?? key, campaigns);
    const index = SPEND_LEVELS.findIndex((item) => item.value === level);
    const credited = seededRandom(`mta-credited|${key}`)() < (CREDITED_SHARE[index] ?? 0);
    const cents = mine.reduce((total, row) => total + row.spendCents, 0n);
    return { level, cents, credited };
  });
  const byLevel = SPEND_LEVELS.flatMap(({ value }) => {
    const mine = levels.filter((item) => item.level === value);
    const spend = mine.reduce((total, item) => total + item.cents, 0n);
    const credited = mine.filter((item) => item.credited).reduce((total, item) => total + item.cents, 0n);
    return mine.length ? [{ value, spend, credited }] : [];
  });
  return byLevel
    .toSorted((a, b) => Number(b.spend - a.spend))
    .map(({ value, spend, credited }) => ({
      waterfall_level: value,
      spend: money(spend),
      credited_spend: credited > 0n ? money(credited) : null,
    }));
}

function evidence(order: Order) {
  const { pair, campaign, referrer, landing } = order.details;
  return {
    sample: true,
    visit: order.reason === "excluded_channel" ? "Brand search" : order.tag ? tagLabel(order.tag) : null,
    order_key: order.details.id,
    order_name: order.details.id,
    processed: order.date + "T12:00:00",
    revenue: money(order.cents),
    source_system: order.journey?.source ?? null,
    pair,
    campaign,
    landing,
    referrer,
  };
}
function selectedOrders(filters: HealthFilters) {
  return sampleOrders(filters, filters.range)
    .filter(inScope(filters))
    .sort((a, b) => b.date.localeCompare(a.date) || a.details.id.localeCompare(b.details.id));
}
export function sampleExamples(filters: HealthFilters, reason: UncreditedReason) {
  return selectedOrders(filters)
    .filter((order) => order.reason === reason)
    .slice(0, EXAMPLES)
    .map(evidence);
}
export function sampleComparison(filters: HealthFilters): Compared[] {
  const credited = new Set(
    sampleJourneys(filters.storeId, filters.range).map((journey) => journey.touches.marketing_channel.at(-1)),
  );
  const rows = selectedOrders(filters).map((order) => {
    const channel = order.journey?.touches.marketing_channel ?? [];
    const last_channel = channel.at(-1) ?? null;
    const winner =
      order.details.signal < 0.09
        ? null
        : order.details.signal < 0.32
          ? order.details.source
          : (last_channel ?? "email");
    const bucket: Group = !last_channel
      ? "uncredited"
      : !winner
        ? "missing"
        : last_channel === winner
          ? "same"
          : credited.has(winner)
            ? "different"
            : "outside";
    return {
      ...evidence(order),
      first_channel: channel[0] ?? null,
      last_channel,
      winner,
      bucket,
      cents: order.cents,
    };
  });
  return [...Map.groupBy(rows, (r) => r.bucket).values()].flatMap((group) => {
    const amount = money(group.reduce((sum, r) => sum + r.cents, 0n));
    return group.slice(0, EXAMPLES).map((row) => ({ ...row, orders: BigInt(group.length), amount }));
  });
}
