/**
 * Synthetic purchase journeys, aggregated the way the live statements aggregate them, so
 * the sample's sections agree with each other as the warehouse's do. Never customer data.
 */
import { fromUnits } from "@/lib/data/decimal";
import { datesInRange, type ReportFilters } from "@/lib/filters";
import { samplePaidSource, type PaidSourceRow } from "@/lib/sample/ad-delivery";
import { randomInt, seededRandom } from "@/lib/sample/random";
import { SAMPLE_STORE_SCALE } from "@/lib/sample/stores";
import { profile, matches } from "./sample-scope";
import { SPEND_LEVELS } from "./health-rows";
import type { ModelFilters } from "./queries";
import {
  DEPTH_CAP,
  MAX_ADS,
  MAX_NAMED_VALUES,
  MTA_DIMENSIONS,
  splitAds,
  type Ads,
  type Credit,
  type Days,
  type Depth,
  type MtaDimension,
} from "./rows";

const PURCHASES_PER_DAY = 40;
const MAX_TOUCHES = 4;
const MAX_DAYS = 21;
const MIN_ORDER_CENTS = 2_500;
const MAX_ORDER_CENTS = 18_000;
const CENTS = 100;
/** Synthetic credit: a fixed share of platform revenue per model. */
const MODEL_SHARE = { first: 0.55, linear: 0.6, last: 0.62 } as const;
/** Most sample purchases come from the first tracking source. */
const PRIMARY_SOURCE_SHARE = 0.9;
/** How likely a purchase has at least one touch of the dimension. */
const ATTRIBUTABLE_SHARE: Record<MtaDimension, number> = {
  marketing_channel: 0.6,
  ad: 0.3,
  campaign: 0.35,
  ad_group: 0.32,
  landing_page: 0.9,
  email_sms: 0.4,
};
const VALUES: Record<MtaDimension, readonly string[]> = {
  marketing_channel: ["meta", "google_search_non_brand", "organic_search", "affiliate", "email", "tiktok"],
  ad: ["UGC | evergreen", "Static | test", "Founder video", "Bundle carousel"],
  campaign: ["Prospecting – Broad", "Performance Max", "Spark Ads – Creators", "Pinterest Shopping"],
  ad_group: ["Core audience | 30d", "Expansion | 90d", "Lookalike 1%"],
  landing_page: ["/", "/products/starter-kit", "/collections/best-sellers", "/pages/quiz"],
  email_sms: ["Welcome flow", "Abandoned cart", "Weekly newsletter", "SMS promo"],
};

/** Share of sample journeys whose tracking recorded only the purchase, so no dimension can attribute them. */
const PURCHASE_ONLY_SHARE = 0.35;
/** Of the other journeys no channel can be credited for, the share whose touches are only email or SMS. */
const EMAIL_SMS_ONLY_SHARE = 0.45;
const NO_TOUCHES = Object.fromEntries(MTA_DIMENSIONS.map(({ value }) => [value, []])) as unknown as Record<
  MtaDimension,
  string[]
>;

export type Journey = {
  date: string;
  source: string;
  cents: bigint;
  touches: Record<MtaDimension, string[]>;
  days: number;
  /** Only the purchase was recorded: no touch of any kind. */
  purchaseOnly: boolean;
  /** Its other touches carry email or SMS and nothing a channel can be credited for. */
  emailSmsOnly: boolean;
  /** The journey's own seed, for draws made elsewhere (Attribution health's) that leave these as they are. */
  seed: string;
};

/**
 * The purchase-only and email-or-SMS draws use their own seed, so they leave the other draws, and the
 * Multi-touch attribution sample built from them, as they were apart from the emptied journeys.
 */
function withRecording(journey: Omit<Journey, "purchaseOnly" | "emailSmsOnly" | "seed">, seed: string): Journey {
  const random = seededRandom(`mta-recording|${seed}`);
  const purchaseOnly = random() < PURCHASE_ONLY_SHARE;
  const emailSmsOnly = random() < EMAIL_SMS_ONLY_SHARE;
  if (purchaseOnly) return { ...journey, touches: NO_TOUCHES, purchaseOnly, emailSmsOnly: false, seed };
  return {
    ...journey,
    purchaseOnly,
    emailSmsOnly: emailSmsOnly && journey.touches.marketing_channel.length === 0,
    seed,
  };
}

export function sampleJourneys(storeId: string, range: ReportFilters["range"]): Journey[] {
  const scale = SAMPLE_STORE_SCALE.get(storeId);
  if (scale === undefined) return [];
  return datesInRange(range).flatMap((date) =>
    Array.from({ length: Math.round(PURCHASES_PER_DAY * scale) }, (_, index) => {
      const random = seededRandom(`mta|${storeId}|${date}|${index}`);
      const touches = Object.fromEntries(
        MTA_DIMENSIONS.map(({ value }) => {
          const length = random() < ATTRIBUTABLE_SHARE[value] ? randomInt(random, 1, MAX_TOUCHES) : 0;
          const pool = VALUES[value];
          return [value, Array.from({ length }, () => pool[randomInt(random, 0, pool.length - 1)] ?? "")];
        }),
      ) as Record<MtaDimension, string[]>;
      const journey = {
        date,
        source: random() < PRIMARY_SOURCE_SHARE ? "elevar" : "ga4",
        cents: BigInt(randomInt(random, MIN_ORDER_CENTS, MAX_ORDER_CENTS)),
        touches,
        days: randomInt(random, 0, MAX_DAYS),
      };
      return withRecording(journey, `${storeId}|${date}|${index}`);
    }),
  );
}

export const money = (cents: bigint) => fromUnits(cents * 10_000_000n);
export const sumCents = (journeys: readonly Journey[]) =>
  journeys.reduce((total, journey) => total + journey.cents, 0n);
const distinctValues = (touches: readonly string[]) => new Set(touches).size;

function modeled(filters: ModelFilters): Journey[] {
  return sampleJourneys(filters.storeId, filters.range).filter((journey) => {
    const order = profile(journey.seed);
    return (
      (filters.renewals === "include" || !order.renewal) &&
      matches(filters, order) &&
      journey.touches[filters.dimension].length > 0 &&
      distinctValues(journey.touches[filters.dimension]) >= filters.minValues
    );
  });
}

export function sampleDepth(filters: ModelFilters): Depth[] {
  const journeys = modeled(filters);
  const depth = (journey: Journey) => Math.min(distinctValues(journey.touches[filters.dimension]), DEPTH_CAP);
  return [...new Set(journeys.map(depth))]
    .sort((a, b) => a - b)
    .map((value) => {
      const mine = journeys.filter((journey) => depth(journey) === value);
      const purchases = BigInt(mine.length);
      // Every sample touch counts toward its value, so the models differ only on several values.
      return {
        distinct_values: BigInt(value),
        purchases,
        can_differ: value > 1 ? purchases : 0n,
        revenue: money(sumCents(mine)),
      };
    });
}

type Tally = {
  first: bigint;
  linear: number;
  last: bigint;
  firstCount: bigint;
  linearCount: number;
  lastCount: bigint;
};

export function sampleCredit(filters: ModelFilters): Credit[] {
  const tallies = new Map<string, Tally>();
  const add = (value: string, change: Partial<Tally>) => {
    const tally = tallies.get(value) ?? {
      first: 0n,
      linear: 0,
      last: 0n,
      firstCount: 0n,
      linearCount: 0,
      lastCount: 0n,
    };
    tallies.set(value, {
      first: tally.first + (change.first ?? 0n),
      linear: tally.linear + (change.linear ?? 0),
      last: tally.last + (change.last ?? 0n),
      firstCount: tally.firstCount + (change.firstCount ?? 0n),
      linearCount: tally.linearCount + (change.linearCount ?? 0),
      lastCount: tally.lastCount + (change.lastCount ?? 0n),
    });
  };
  for (const journey of modeled(filters)) {
    const touches = journey.touches[filters.dimension];
    const share = 1 / touches.length;
    add(touches[0] ?? "", { first: journey.cents, firstCount: 1n });
    add(touches.at(-1) ?? "", { last: journey.cents, lastCount: 1n });
    for (const touch of touches) add(touch, { linear: (Number(journey.cents) * share) / CENTS, linearCount: share });
  }
  const ranked = [...tallies.entries()].sort(([a, x], [b, y]) => y.linear - x.linear || a.localeCompare(b));
  return rollUp(ranked, (value, rows) => ({
    dimension_value: value,
    first_revenue: money(rows.reduce((total, [, row]) => total + row.first, 0n)),
    linear_revenue: rows.reduce((total, [, row]) => total + row.linear, 0),
    last_revenue: money(rows.reduce((total, [, row]) => total + row.last, 0n)),
    first_conversions: rows.reduce((total, [, row]) => total + row.firstCount, 0n),
    linear_conversions: rows.reduce((total, [, row]) => total + row.linearCount, 0),
    last_conversions: rows.reduce((total, [, row]) => total + row.lastCount, 0n),
    value_count: BigInt(rows.length),
  }));
}

export function sampleDays(filters: ModelFilters): Days[] {
  const groups = Map.groupBy(modeled(filters), (journey) => journey.touches[filters.dimension][0] ?? "Unknown");
  const ranked = [...groups.entries()].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
  return rollUp(ranked, (value, rows) => {
    const journeys = rows.flatMap(([, mine]) => mine);
    return {
      first_value: value,
      purchases: BigInt(journeys.length),
      total_days: BigInt(journeys.reduce((total, journey) => total + journey.days, 0)),
      revenue: money(sumCents(journeys)),
      value_count: BigInt(rows.length),
    };
  });
}

/** Named rows up to MAX_NAMED_VALUES + 1; past that, the rest share one row with a null value. */
function rollUp<T, R>(ranked: [string, T][], build: (value: string | null, rows: [string, T][]) => R): R[] {
  if (ranked.length <= MAX_NAMED_VALUES + 1) return ranked.map((row) => build(row[0], [row]));
  return [
    ...ranked.slice(0, MAX_NAMED_VALUES).map((row) => build(row[0], [row])),
    build(null, ranked.slice(MAX_NAMED_VALUES)),
  ];
}

/**
 * The level each sample campaign's spend is reported at, by its place among the campaigns: most at ad
 * level, and at least one at each other level, so every row of Attribution health's spend shows.
 */
const CAMPAIGN_LEVELS = [0, 0, 1, 0, 2, 0, 3] as const;

export function sampleLevels(rows: readonly PaidSourceRow[]) {
  const campaigns: string[] = [...new Set(rows.map((row) => row.campaign.id))].toSorted();
  return (campaignId: string) => {
    const index = CAMPAIGN_LEVELS[campaigns.indexOf(campaignId) % CAMPAIGN_LEVELS.length] ?? 0;
    return SPEND_LEVELS[index]?.value ?? "ad_level";
  };
}

/** Spend and credit from the sample's paid delivery, as adsSql reads the warehouse's: brand campaigns are left out. */
export function sampleAds(filters: ReportFilters): Ads {
  const rows = samplePaidSource(filters.storeId, filters.range);
  const levelOf = sampleLevels(rows);
  const groups = Map.groupBy(
    rows.filter((row) => row.campaign.tactic !== "Brand"),
    (row) =>
      levelOf(row.campaign.id) === "ad_level" ? `${row.source_system}|${row.campaign.id}|${row.names.ad}` : null,
  );
  const creditCents = (platform: number, share: number) => BigInt(Math.round(platform * share * CENTS));
  const ads = [...groups.entries()].map(([ad_id, mine]) => {
    const first = ad_id === null ? undefined : mine[0];
    const platformRevenue = mine.reduce((total, row) => total + row.platformRevenue, 0);
    return {
      platform: first?.source_system ?? null,
      ad_id,
      ad_name: first?.names.ad ?? null,
      campaign_name: first?.campaign.name ?? null,
      image_url: null,
      platform_revenue: platformRevenue,
      cents: {
        spend: mine.reduce((total, row) => total + row.spendCents, 0n),
        first: creditCents(platformRevenue, MODEL_SHARE.first),
        linear: creditCents(platformRevenue, MODEL_SHARE.linear),
        last: creditCents(platformRevenue, MODEL_SHARE.last),
      },
    };
  });
  const total = (key: keyof (typeof ads)[number]["cents"]) => ads.reduce((sum, ad) => sum + ad.cents[key], 0n);
  const totals = {
    total_spend: money(total("spend")),
    total_first_revenue: money(total("first")),
    total_linear_revenue: Number(total("linear")) / CENTS,
    total_last_revenue: money(total("last")),
    total_platform_revenue: ads.reduce((sum, ad) => sum + ad.platform_revenue, 0),
    ad_count: BigInt(ads.filter((ad) => ad.ad_id !== null).length),
  };
  const { rows: listed, ...rest } = splitAds(
    ads
      .toSorted((a, b) => Number(b.cents.spend - a.cents.spend) || (a.ad_id ?? "").localeCompare(b.ad_id ?? ""))
      .map(({ cents, ...ad }) => ({
        ...ad,
        spend: money(cents.spend),
        first_revenue: money(cents.first),
        linear_revenue: Number(cents.linear) / CENTS,
        last_revenue: money(cents.last),
        ...totals,
      })),
  );
  return { ...rest, rows: listed.slice(0, MAX_ADS) };
}
