/**
 * Attribution health on the synthetic journeys, aggregated as healthSql and spendSql aggregate the
 * warehouse, so the sample's sections agree with each other and with Multi-touch attribution's.
 */
import type { BaselineRanges } from "@/lib/comparison";
import { datesInRange, type DateRange, type ReportFilters } from "@/lib/filters";
import { samplePaidSource } from "@/lib/sample/ad-delivery";
import { seededRandom } from "@/lib/sample/random";
import { SAMPLE_STORE_SCALE } from "@/lib/sample/stores";
import { SPEND_LEVELS, UNCREDITED_REASONS, type Health, type Spend, type UncreditedReason } from "./health-rows";
import { MTA_DIMENSIONS } from "./rows";
import { money, sampleJourneys, sumCents, type Journey } from "./sample";

/** Valid Online DTC orders per day that tracking missed, per unit of store scale, at most. */
const MAX_UNTRACKED_ORDERS_PER_DAY = 14;
/**
 * The level each sample campaign's spend is reported at, by its place among the campaigns: most at ad
 * level, and at least one at each other level, so every row of the section shows.
 */
const CAMPAIGN_LEVELS = [0, 0, 1, 0, 2, 0, 3] as const;
/** Share of sample placements at each level that received any credit, in SPEND_LEVELS order. */
const CREDITED_SHARE = [0.85, 0.7, 0.6, 0] as const;

type Bucket = UncreditedReason | "creditable";

function reasonOf(journey: Journey): Bucket {
  if (journey.touches.marketing_channel.length > 0) return "creditable";
  if (journey.purchaseOnly || MTA_DIMENSIONS.every(({ value }) => journey.touches[value].length === 0))
    return "purchase_only";
  return journey.emailSmsOnly ? "email_sms_only" : "no_channel";
}

const countOf = (journeys: readonly Journey[], keep: (journey: Journey) => boolean) =>
  BigInt(journeys.filter(keep).length);

/** The selected period's measures over some journeys: reasons and what each dimension can attribute. */
function selectedMeasures(journeys: readonly Journey[]) {
  const reasons = Object.fromEntries(
    UNCREDITED_REASONS.map(({ value }) => [value, countOf(journeys, (journey) => reasonOf(journey) === value)]),
  );
  const dimensions = Object.fromEntries(
    MTA_DIMENSIONS.flatMap(({ value }) => {
      const attributable = journeys.filter((journey) => journey.touches[value].length > 0);
      return [
        [`${value}_purchases`, BigInt(attributable.length)],
        [`${value}_revenue`, money(sumCents(attributable))],
      ];
    }),
  );
  return { ...reasons, ...dimensions };
}

/** One period's compared purchase measures, under `prefix`; null columns for a comparison that is off. */
function periodMeasures(journeys: readonly Journey[] | null, prefix: "" | "previous_" | "second_") {
  const latest =
    journeys
      ?.map((journey) => journey.date)
      .toSorted()
      .at(-1) ?? null;
  return {
    [`${prefix}purchases`]: journeys ? BigInt(journeys.length) : 0n,
    [`${prefix}creditable`]: journeys ? countOf(journeys, (journey) => reasonOf(journey) === "creditable") : 0n,
    [`${prefix}multi_touch`]: journeys ? countOf(journeys, (journey) => reasonOf(journey) !== "purchase_only") : 0n,
    [`${prefix}revenue`]: journeys?.length ? money(sumCents(journeys)) : null,
    [`${prefix}latest_date`]: latest,
  };
}

/** Each period's valid Online DTC orders: every tracked purchase is one, plus the orders tracking missed. */
function orderMeasures(storeId: string, range: DateRange | null, prefix: "" | "previous_" | "second_") {
  const scale = SAMPLE_STORE_SCALE.get(storeId) ?? 0;
  const tracked = range ? BigInt(sampleJourneys(storeId, range).length) : 0n;
  const missed = (range ? datesInRange(range) : []).reduce((total, date) => {
    const draw = seededRandom(`mta-untracked|${storeId}|${date}`)();
    return total + BigInt(Math.round(draw * MAX_UNTRACKED_ORDERS_PER_DAY * scale));
  }, 0n);
  return { [`${prefix}orders`]: tracked + missed, [`${prefix}tracked_orders`]: tracked };
}

const EMPTY_ORDERS = { orders: null, previous_orders: null, second_orders: null };
const EMPTY_TRACKED = { tracked_orders: null, previous_tracked_orders: null, second_tracked_orders: null };

function groupRow(kind: Health["kind"], day: string | null, source: string | null, journeys: Journey[]): Health {
  return {
    kind,
    day,
    source_system: source,
    ...periodMeasures(journeys, ""),
    ...periodMeasures(null, "previous_"),
    ...periodMeasures(null, "second_"),
    ...selectedMeasures(journeys),
    ...EMPTY_ORDERS,
    ...EMPTY_TRACKED,
  } as Health;
}

export function sampleHealth(filters: ReportFilters, [baseline, second]: BaselineRanges): Health[] {
  const journeys = sampleJourneys(filters.storeId, filters.range);
  if (journeys.length === 0) return [];
  const prior = (range: DateRange | null) => (range ? sampleJourneys(filters.storeId, range) : null);
  const total = {
    ...groupRow("total", null, null, journeys),
    ...periodMeasures(prior(baseline), "previous_"),
    ...periodMeasures(prior(second), "second_"),
    ...orderMeasures(filters.storeId, filters.range, ""),
    ...orderMeasures(filters.storeId, baseline, "previous_"),
    ...orderMeasures(filters.storeId, second, "second_"),
  } as Health;
  const bySource = Map.groupBy(journeys, (journey) => journey.source);
  const sources = [...bySource.entries()]
    .map(([source, mine]) => groupRow("source", null, source, mine))
    .toSorted((a, b) => Number((b.purchases ?? 0n) - (a.purchases ?? 0n)));
  const days = [...Map.groupBy(journeys, (journey) => `${journey.date}|${journey.source}`).values()].map((mine) =>
    groupRow("day", mine[0]?.date ?? null, mine[0]?.source ?? null, mine),
  );
  return [total, ...sources, ...days];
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
