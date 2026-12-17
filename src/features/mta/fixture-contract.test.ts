import { expect, it } from "vitest";
import { sumDecimals } from "@/lib/data/decimal";
import { samplePaidSource } from "@/lib/sample/ad-delivery";
import type { ModelFilters } from "./queries";
import { MAX_ADS, MTA_DIMENSIONS } from "./rows";
import { sampleAds, sampleCredit, sampleDays, sampleDepth, sampleHealth } from "./sample";

const range = { from: "2026-09-01", to: "2026-09-28" };
const store = "sample-store-a";

it("models exactly the purchases each dimension can attribute, and every section agrees", () => {
  const health = sampleHealth({ storeId: store, range });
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
  expect(sampleHealth({ storeId: "sample-store-c", range })).toEqual([]);
  expect(sampleAds({ storeId: "sample-store-c", range }).rows).toEqual([]);
});
