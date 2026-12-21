import { assert, expect, it } from "vitest";
import { sumDecimals } from "@/lib/data/decimal";
import { samplePaidSource } from "@/lib/sample/ad-delivery";
import type { ModelFilters } from "./queries";
import { MAX_ADS, MTA_DIMENSIONS } from "./rows";
import { sampleAds, sampleCredit, sampleDays, sampleDepth } from "./sample";
import { sampleHealth, sampleSpend } from "./health-sample";
import { splitHealth, uncreditedRows, widerDates } from "./health-summary";
import { SPEND_LEVELS, UNCREDITED_REASONS } from "./health-rows";

const range = { from: "2026-09-01", to: "2026-09-28" };
const store = "sample-store-a";

it("models exactly the purchases each dimension can attribute, and every section agrees", () => {
  const health = sampleHealth({ storeId: store, range }, [null, null]).filter((row) => row.kind === "total");
  for (const { value } of MTA_DIMENSIONS) {
    const filters: ModelFilters = { storeId: store, range, dimension: value, minValues: 1 };
    const attributable = health.reduce((total, row) => total + row[`${value}_purchases`], 0n);
    const depth = sampleDepth(filters);
    const credit = sampleCredit(filters);
    const days = sampleDays(filters);
    const modeled = depth.reduce((total, row) => total + row.purchases, 0n);
    expect(modeled, value).toBe(attributable);
    expect(sumDecimals(depth.map((row) => row.revenue))).toBe(
      sumDecimals(health.map((row) => row[`${value}_revenue`])),
    );
    // One first-touch and one last-touch credit per modeled purchase; linear splits one across its touches.
    expect(credit.reduce((total, row) => total + (row.first_conversions ?? 0n), 0n)).toBe(modeled);
    expect(credit.reduce((total, row) => total + (row.last_conversions ?? 0n), 0n)).toBe(modeled);
    expect(credit.reduce((total, row) => total + (row.linear_conversions ?? 0), 0)).toBeCloseTo(Number(modeled), 6);
    expect(days.reduce((total, row) => total + row.purchases, 0n)).toBe(modeled);
  }
});

it("narrows to journeys with at least the minimum of distinct values", () => {
  const all = sampleDepth({ storeId: store, range, dimension: "marketing_channel", minValues: 1 });
  const deep = sampleDepth({ storeId: store, range, dimension: "marketing_channel", minValues: 2 });
  expect(deep.every((row) => row.distinct_values >= 2n)).toBe(true);
  expect(deep).toEqual(all.filter((row) => row.distinct_values >= 2n));
});

it("gives brand campaigns no ad credit and totals every ad before the list is cut", () => {
  const { rows, truncated } = sampleAds({ storeId: store, range });
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(MAX_ADS);
  expect(truncated).toBe(false);
  const brandAds = new Set(
    samplePaidSource(store, range)
      .filter((row) => row.campaign.tactic === "Brand")
      .map((row) => `${row.source_system}|${row.campaign.id}|${row.names.ad}`),
  );
  expect(brandAds.size).toBeGreaterThan(0);
  expect(rows.some((row) => brandAds.has(row.ad_id))).toBe(false);
  expect(rows[0]?.total_spend).toBe(sumDecimals(rows.map((row) => row.spend)));
  expect(rows[0]?.ad_count).toBe(BigInt(rows.length));
});

it("has no journeys for a store without published sample data", () => {
  expect(sampleHealth({ storeId: "sample-store-c", range }, [null, null])).toEqual([]);
  expect(sampleAds({ storeId: "sample-store-c", range }).rows).toEqual([]);
});

it("splits the purchases no channel can be credited for into reasons that add up with the creditable ones", () => {
  const rows = sampleHealth({ storeId: store, range }, [null, null]);
  const health = splitHealth(rows);
  assert(health);
  const { total } = health;
  const reasons = uncreditedRows(total);
  // Every reason is present, largest first, and with the creditable purchases they make every tracked purchase.
  expect(reasons.map((row) => row.value).toSorted()).toEqual(UNCREDITED_REASONS.map((row) => row.value).toSorted());
  expect(reasons.every((row) => row.purchases > 0n)).toBe(true);
  expect(reasons.map((row) => row.purchases)).toEqual(
    reasons.map((row) => row.purchases).toSorted((a, b) => Number(b - a)),
  );
  expect(reasons.reduce((sum, row) => sum + row.purchases, 0n) + (total.creditable ?? 0n)).toBe(total.purchases);
  // Creditable to a channel is the marketing channel row of the coverage table.
  expect(total.creditable).toBe(total.marketing_channel_purchases);
  // Every purchase with more than the purchase recorded is a multi-touch one.
  expect((total.multi_touch ?? 0n) + total.purchase_only).toBe(total.purchases);
  // Sources and days add up to the total, and the sample has more than one source.
  expect(health.sources.length).toBeGreaterThan(1);
  expect(health.sources.reduce((sum, row) => sum + (row.purchases ?? 0n), 0n)).toBe(total.purchases);
  expect(health.days.reduce((sum, row) => sum + (row.purchases ?? 0n), 0n)).toBe(total.purchases);
  expect((total.tracked_orders ?? 0n) <= (total.orders ?? 0n)).toBe(true);
});

it("fills each comparison period that is on, and only those", () => {
  const previous = { from: "2026-08-04", to: "2026-08-31" };
  const [total] = sampleHealth({ storeId: store, range }, [previous, null]);
  expect(total?.previous_purchases).toBeGreaterThan(0n);
  expect(total?.previous_orders).toBeGreaterThan(0n);
  expect(total?.previous_latest_date).toBe(previous.to);
  expect(total?.second_purchases).toBe(0n);
  expect(total?.second_latest_date).toBeNull();
});

it("reports spend at several levels, with part of it credited", () => {
  const spend = sampleSpend({ storeId: store, range });
  const known = new Set<string>(SPEND_LEVELS.map((level) => level.value));
  expect(spend.length).toBeGreaterThan(1);
  expect(spend.every((row) => known.has(row.waterfall_level ?? ""))).toBe(true);
  const total = sumDecimals(spend.map((row) => row.spend));
  const credited = sumDecimals(spend.map((row) => row.credited_spend));
  expect(Number(credited)).toBeGreaterThan(0);
  expect(Number(credited)).toBeLessThan(Number(total));
  expect(sampleSpend({ storeId: "sample-store-c", range })).toEqual([]);
});

it("offers an empty selection the last 90 days, keeping the store and dropping fixed dates", () => {
  const action = widerDates("/attribution-health", {
    store: "a",
    from: "2026-09-01",
    to: "2026-09-28",
    compare: "year",
  });
  expect(action?.href).toBe("/attribution-health?store=a&compare=year&range=last-90-days");
  expect(widerDates("/attribution-health", { range: "last-90-days" })).toBeUndefined();
});
