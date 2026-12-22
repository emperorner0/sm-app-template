import { assert, expect, it } from "vitest";
import { orderScope, scopeParams, scopeSummary, shareableScope } from "@/lib/attribution-scope";
import { sumDecimals } from "@/lib/data/decimal";
import { samplePaidSource } from "@/lib/sample/ad-delivery";
import type { ModelFilters } from "./queries";
import { MAX_ADS, MTA_DIMENSIONS, stillMaturing } from "./rows";
import { sampleAds, sampleCredit, sampleDays, sampleDepth } from "./sample";
import { EXAMPLES } from "./evidence";
import { sampleExamples, sampleComparison, sampleHealth, sampleHealthTags, sampleSpend } from "./health-sample";
import {
  emptyAction,
  leftOutRenewals,
  splitHealth,
  supportRequest,
  uncreditedRows,
  widerDates,
} from "./health-summary";
import { MAX_TAGS_PER_REASON, SPEND_LEVELS, UNCREDITED_REASONS } from "./health-rows";

const range = { from: "2026-09-01", to: "2026-09-28" };
const store = "sample-store-a";
const excluded = { storeId: store, range, renewals: "exclude" as const };
const included = { storeId: store, range, renewals: "include" as const };

it("keeps free text in report links and out of agent and support context", () => {
  const params = {
    purchase: "repeat",
    direct: "only",
    survey: "Podcast",
    referrer: "ref.example",
    landing: "/private",
  };
  const scope = orderScope({ ...params, cart: "invalid", subscription: "invalid" });
  expect(scopeParams(scope)).toEqual(params);
  expect(shareableScope(scope)).toEqual({
    filters: { purchase: "repeat", direct: "only" },
    omissions: ["Zero-party attribution search", "Referral domain search", "Order landing page search"],
  });
});

it("resolves order filters that contradict each other", () => {
  expect(orderScope({ subscription: "recurring", renewals: "exclude" }).renewals).toBe("include");
  expect(orderScope({ response: "missing" }).response).toBe("missing");
  expect(orderScope({ response: "missing", survey: "Podcast" })).toMatchObject({ response: "all", survey: "Podcast" });
});

it("names every applied order filter once, and always which way renewals are", () => {
  expect(scopeSummary(orderScope({}))).toEqual(["Renewals left out"]);
  expect(
    scopeSummary(orderScope({ renewals: "include", purchase: "first", none: "only", unset: "exclude", survey: "Pod" })),
  ).toEqual([
    "Renewals included",
    "Purchase: First order",
    "Only (none) / (none)",
    "Without Campaign (not set)",
    "Zero-party attribution: Pod",
  ]);
});

it("sets apart orders whose source no journey credits from real disagreements", () => {
  const groups = Map.groupBy(sampleComparison(excluded), (row) => row.bucket);
  const winners = (bucket: "different" | "outside") => new Set(groups.get(bucket)?.map((row) => row.winner));
  expect(winners("different").size).toBeGreaterThan(0);
  expect(winners("outside").size).toBeGreaterThan(0);
  expect([...winners("outside")].filter((winner) => winners("different").has(winner))).toEqual([]);
});

it.each([excluded, included, { ...excluded, purchase: "repeat" as const, none: "exclude" as const, survey: "pod" }])(
  "reconciles each model and Compare with Health for %o",
  (scope) => {
    const health = sampleHealth(scope, [null, null]).filter((row) => row.kind === "total");
    const [total] = health;
    assert(total && total.orders);
    const groups = Map.groupBy(sampleComparison(scope), (row) => row.bucket);
    const counts = [...groups.values()].flatMap((rows) => rows.slice(0, 1));
    expect(counts.reduce((sum, row) => sum + row.orders, 0n)).toBe(total.orders);
    expect(sumDecimals(counts.map((row) => row.amount))).toBe(total.revenue);
    expect(groups.get("uncredited")?.[0]?.orders ?? 0n).toBe(total.orders - (total.creditable ?? 0n));
    for (const rows of groups.values()) expect(rows.length).toBeLessThanOrEqual(EXAMPLES);
    const examples = sampleExamples(scope, "not_tracked");
    expect(examples).toHaveLength(Math.min(Number(total.not_tracked), EXAMPLES));
    expect(examples.every((row) => row.source_system === null)).toBe(true);
    for (const { value } of MTA_DIMENSIONS) {
      const filters: ModelFilters = { ...scope, dimension: value, minValues: 1 };
      const attributable = health.reduce((total, row) => total + row[`${value}_orders`], 0n);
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
  },
);

it("narrows to journeys with at least the minimum of distinct values", () => {
  const all = sampleDepth({ ...included, dimension: "marketing_channel", minValues: 1 });
  const deep = sampleDepth({ ...included, dimension: "marketing_channel", minValues: 2 });
  expect(deep.every((row) => row.distinct_values >= 2n)).toBe(true);
  expect(deep).toEqual(all.filter((row) => row.distinct_values >= 2n));
});

it("leaves brand campaigns out and totals the ads and what matched none", () => {
  const { rows, unmatched, truncated } = sampleAds({ storeId: store, range });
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
  assert.isNotNull(unmatched);
  for (const key of ["spend", "first_revenue", "last_revenue"] as const)
    expect(unmatched[`total_${key}`], key).toBe(sumDecimals([...rows, unmatched].map((row) => row[key])));
  expect(rows[0]?.ad_count).toBe(BigInt(rows.length));
});

it("has no journeys for a store without published sample data", () => {
  expect(sampleHealth({ ...excluded, storeId: "sample-store-c" }, [null, null])).toEqual([]);
  expect(sampleAds({ storeId: "sample-store-c", range })).toEqual({ rows: [], unmatched: null, truncated: false });
});

it("splits the orders no channel can be credited for into reasons that add up with the creditable ones", () => {
  for (const filters of [excluded, included]) {
    const health = splitHealth(sampleHealth(filters, [null, null]));
    assert(health);
    const { total } = health;
    const reasons = uncreditedRows(total);
    // Every reason is present, largest first, and with the creditable orders they make every order.
    expect(reasons.map((row) => row.value).toSorted()).toEqual(UNCREDITED_REASONS.map((row) => row.value).toSorted());
    expect(reasons.every((row) => row.orders > 0n)).toBe(true);
    expect(reasons.map((row) => row.orders)).toEqual(
      reasons.map((row) => row.orders).toSorted((a, b) => Number(b - a)),
    );
    expect(reasons.reduce((sum, row) => sum + row.orders, 0n) + (total.creditable ?? 0n)).toBe(total.orders);
    // Their revenue and the creditable revenue make the orders' revenue.
    expect(sumDecimals([...reasons.map((row) => row.revenue), total.marketing_channel_revenue])).toBe(total.revenue);
    // Creditable to a channel is the marketing channel row of the coverage table.
    expect(total.creditable).toBe(total.marketing_channel_orders);
    // A tracked order either has a visit before the purchase or is only the purchase.
    expect(total.tracked_orders).toBe((total.orders ?? 0n) - total.not_tracked);
    expect((total.visited ?? 0n) + total.purchase_only + total.not_tracked).toBe(total.orders);
    // Sources and days cover the tracked orders only, and the sample has more than one source.
    expect(health.sources.length).toBeGreaterThan(1);
    expect(health.sources.reduce((sum, row) => sum + (row.orders ?? 0n), 0n)).toBe(total.tracked_orders);
    expect(health.days.reduce((sum, row) => sum + (row.orders ?? 0n), 0n)).toBe(total.tracked_orders);
  }
});

it("leaves renewals out by default, counts them apart, and adds them back when included", () => {
  const [out] = sampleHealth(excluded, [null, null]);
  const [all] = sampleHealth(included, [null, null]);
  assert(out && all);
  expect(out.renewal_orders).toBeGreaterThan(0n);
  expect(out.renewal_orders).toBe(all.renewal_orders);
  expect((out.orders ?? 0n) + (out.renewal_orders ?? 0n)).toBe(all.orders);
});

it("keeps the total when orders exist but nothing was tracked", () => {
  const [total] = sampleHealth(excluded, [null, null]);
  assert(total);
  const health = splitHealth([{ ...total, tracked_orders: 0n, creditable: 0n }]);
  assert(health);
  expect(health.sources).toEqual([]);
  expect(health.days).toEqual([]);
});

it("lists the tags behind the tagged reasons, tied to their reasons, and asks only about UTM tags", () => {
  const [total] = sampleHealth(excluded, [null, null]);
  const tags = sampleHealthTags(excluded);
  assert(total);
  for (const reason of ["unmatched_tags", "excluded_channel"] as const) {
    const mine = tags.filter((tag) => tag.reason === reason);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThanOrEqual(MAX_TAGS_PER_REASON + 1);
    // An order with several tags is listed under each, so a reason's tags add up to at least its orders.
    expect(mine.reduce((sum, tag) => sum + tag.orders, 0n)).toBeGreaterThanOrEqual(total[reason]);
  }
  const request = supportRequest(tags, { store, from: range.from, to: range.to, renewals: "exclude" });
  assert(request);
  expect(request).toContain("Shopify / Web");
  expect(request).toContain("excluding subscription renewals");
  expect(request).not.toContain("loopreturns");
  expect(request).not.toContain("google / cpc");
  expect(request).not.toContain("partial");
  expect(supportRequest([], { store, from: range.from, to: range.to, renewals: "exclude" })).toBeNull();
  // More tags than the list holds: the request says it is partial and how many there are.
  const [utm] = tags.filter((tag) => tag.reason === "unmatched_tags" && tag.utm_source !== null);
  assert(utm);
  const many = Array.from({ length: MAX_TAGS_PER_REASON + 1 }, (_, index) => ({
    ...utm,
    utm_source: `source-${index}`,
    tags: 40n,
  }));
  const cut = supportRequest(many, { store, from: range.from, to: range.to, renewals: "exclude" });
  expect(cut?.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(MAX_TAGS_PER_REASON);
  expect(cut).toContain("of 40 unmatched tags in all");
});

it("fills each comparison period that is on, and only those", () => {
  const previous = { from: "2026-08-04", to: "2026-08-31" };
  const [total] = sampleHealth(excluded, [previous, null]);
  expect(total?.previous_orders).toBeGreaterThan(0n);
  expect(total?.previous_creditable).toBeGreaterThan(0n);
  expect([total?.previous_latest_date, total?.previous_tracked_latest_date]).toEqual([previous.to, previous.to]);
  expect(total?.second_orders).toBe(0n);
  expect([total?.second_latest_date, total?.second_tracked_latest_date]).toEqual([null, null]);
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

it("offers an empty selection with renewals left out the way to add them back, only when there are some", () => {
  const params = { store: "a", from: "2026-09-01", to: "2026-09-28" };
  const [total] = sampleHealth(excluded, [null, null]);
  assert.isDefined(total);
  const withRenewals = [{ ...total, kind: "total" as const, orders: 0n, renewal_orders: 3n }];
  const without = [{ ...total, kind: "total" as const, orders: 0n, renewal_orders: 0n }];
  expect(emptyAction("/attribution-health", params, withRenewals)).toEqual({
    href: "/attribution-health?store=a&from=2026-09-01&to=2026-09-28&renewals=include",
    label: "Include subscription renewals",
  });
  expect(leftOutRenewals(withRenewals, "exclude")).toBe(3n);
  expect(leftOutRenewals(withRenewals, "include")).toBe(0n);
  // Nothing left out: adding renewals back would only show another empty page.
  expect(emptyAction("/attribution-health", params, without)).toEqual(widerDates("/attribution-health", params));
  const all = { ...params, renewals: "include" };
  expect(emptyAction("/attribution-health", all, withRenewals)).toEqual(widerDates("/attribution-health", all));
});

it("offers to drop the order filters that emptied a selection before wider dates", () => {
  const params = { store: "a", subscription: "once", cart: "mixed", renewals: "include", reason: "untagged" };
  expect(emptyAction("/attribution-health", params)).toEqual({
    href: "/attribution-health?store=a&renewals=include",
    label: "Reset order filters",
  });
});

it("says ad ROAS may still grow only while the dates end inside the 120-day attribution window", () => {
  const today = "2026-12-21";
  expect(stillMaturing("2026-12-21", today)).toBe(true);
  expect(stillMaturing("2026-08-24", today)).toBe(true); // 119 days ago
  expect(stillMaturing("2026-08-23", today)).toBe(false); // 120 days ago: complete
  expect(stillMaturing("2026-08-22", today)).toBe(false);
});
