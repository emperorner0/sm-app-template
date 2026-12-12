import { expect, it } from "vitest";
import { sumDecimals } from "@/lib/data/decimal";
import { aggregateProducts, aggregateProductCoverage, sampleProducts, type ProductSource } from "./sample";
import type { ProductFilters } from "./queries";
import { aggregateOverviewWire } from "@/features/overview/sample";
import { sampleSummarySource } from "@/lib/sample/executive-summary";

const filters: ProductFilters = {
  storeId: "sample-store-a",
  range: { from: "2026-09-01", to: "2026-09-02" },
  dimension: "product",
  metric: "revenue",
};
const line: ProductSource = {
  storeId: filters.storeId,
  orderLineId: "line-1",
  date: "2026-09-01",
  valid: true,
  channel: "online_dtc",
  source: "shopify",
  productId: "p1",
  variantId: "v1",
  title: "Same title",
  variant: "Small",
  revenue: "0.1",
  units: "1.5",
  profit: "0.05",
  refunds: "0",
  refunded_units: "0",
  ordered_units: "1.5",
  cost: "0.05",
};
it("reverses signed refunds without masking reversals or mixing comparison periods", () => {
  const rows = aggregateProducts(
    [
      { ...line, refunds: "-4.01", refunded_units: "-1", cost: null },
      { ...line, refunds: "0.01", refunded_units: "0.5", cost: "0" },
      { ...line, productId: "p2", refunds: "-10", cost: "2" },
      { ...line, valid: false, refunds: "-999", cost: null },
      { ...line, date: "2026-08-31", refunds: "-2", cost: null },
    ],
    { ...filters, metric: "refunds" },
    [{ from: "2026-08-31", to: "2026-08-31" }, null],
  ).rows;
  expect(rows[0]).toMatchObject({
    refunds: "10",
    total_refunds: "14",
    total_refunded_units: "0.5",
    total_previous_refunds: "2",
  });
  expect(rows[1]).toMatchObject({ refunds: "4" });
});

it("sums exact valid-order lines without merging duplicate titles, platforms, or variants", () => {
  const source = [
    line,
    { ...line, variantId: "v2", revenue: "0.2" },
    { ...line, productId: "p2" },
    { ...line, source: "amazon" },
    { ...line, valid: false, revenue: "100" },
    { ...line, storeId: "other", revenue: "100" },
    { ...line, date: "2026-09-03", revenue: "100" },
  ];
  const data = aggregateProducts(source, filters, [null, null]);
  expect(data.rows).toHaveLength(3);
  expect(data.rows[0]).toMatchObject({
    revenue: "0.3",
    units: "3",
    total_revenue: "0.5",
    total_units: "6",
    total_profit: "0.2",
    previous_revenue: null,
  });
  expect(aggregateProducts(source, { ...filters, dimension: "variant" }, [null, null]).rows).toHaveLength(4);
});

it("keeps full totals before the page and gives both periods the same product scope", () => {
  const source = Array.from({ length: 12 }, (_, index) => ({
    ...line,
    productId: `p${index}`,
    revenue: String(index + 1),
    profit: index === 0 ? "-1" : "1",
  }));
  const data = aggregateProducts([...source, { ...line, date: "2026-08-31", revenue: "4" }], filters, [
    { from: "2026-08-30", to: "2026-08-31" },
    null,
  ]);
  expect(data).toMatchObject({ hasMore: false, matched: 12n, page: 1 });
  expect(data.rows).toHaveLength(12);
  expect(data.rows[0]?.total_revenue).toBe("78");
  expect(sumDecimals(data.rows.map((row) => row.revenue))).toBe("78");
  // A search narrows the rows, never the totals or each row's share base.
  const searched = aggregateProducts(source, { ...filters, q: "P11" }, [null, null]);
  expect(searched.rows.map((row) => row.revenue)).toEqual(["12"]);
  expect(searched).toMatchObject({ matched: 1n, hasMore: false });
  expect(searched.rows[0]?.total_revenue).toBe("78");
  expect(data.rows[0]?.total_previous_revenue).toBe("4");
  expect(aggregateProducts(source, { ...filters, metric: "profit" }, [null, null]).rows[0]?.minimum_value).toBe("-1");
});

it("provides deterministic sample rows for both stores and empty results for an unknown store", () => {
  expect(sampleProducts(filters, [null, null])).toEqual(sampleProducts(filters, [null, null]));
  expect(sampleProducts({ ...filters, storeId: "sample-store-b" }, [null, null]).rows[0]?.total_revenue).not.toBe(
    sampleProducts(filters, [null, null]).rows[0]?.total_revenue,
  );
  expect(sampleProducts({ ...filters, storeId: "unknown" }, [null, null])).toEqual({
    rows: [],
    hasMore: false,
    matched: 0n,
    page: 1,
    truncated: false,
  });
});

it("uses the latest non-empty product image independently of financial totals", () => {
  const data = aggregateProducts(
    [
      { ...line, imageUrl: "https://cdn.example.com/old.jpg" },
      { ...line, date: "2026-09-02", imageUrl: "https://cdn.example.com/new.jpg" },
      { ...line, productId: "p2", imageUrl: "javascript:alert(1)" },
    ],
    filters,
    [null, null],
  );
  expect(data.rows[0]).toMatchObject({
    image_url: "https://cdn.example.com/new.jpg",
    revenue: "0.2",
    total_revenue: "0.3",
  });
  expect(data.rows[1]?.image_url).toBeNull();
});

it.each(["gainers", "decliners"] as const)(
  "%s exclude flat, opposite and one-period changes without altering totals",
  (ranking) => {
    const baseline = { from: "2026-08-01", to: "2026-08-01" };
    const second = { from: "2025-09-01", to: "2025-09-01" };
    const data = aggregateProducts(
      [
        ...Array.from({ length: 11 }, (_, index) => ({
          ...line,
          productId: `a${index}`,
          date: baseline.from,
          revenue: "1",
        })),
        { ...line, productId: "last-year", date: second.from, revenue: "3" },
        { ...line, productId: "z-current", revenue: "32" },
        { ...line, productId: "up", revenue: "10" },
        { ...line, productId: "up", date: baseline.from, revenue: "0" },
        { ...line, productId: "down", revenue: "0" },
        { ...line, productId: "down", date: baseline.from, revenue: "5" },
        { ...line, productId: "flat", revenue: "1" },
        { ...line, productId: "flat", date: baseline.from, revenue: "1" },
      ],
      { ...filters, ranking },
      [baseline, second],
    );
    expect(data.hasMore).toBe(false);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({
      label: line.title,
      revenue: ranking === "gainers" ? "10" : "0",
      previous_revenue: ranking === "gainers" ? "0" : "5",
      total_revenue: "43",
      total_previous_revenue: "17",
      total_second_revenue: "3",
    });
  },
);

it("filters channels before both period totals and leaves unknown channels empty", () => {
  const baseline = { from: "2026-08-01", to: "2026-08-31" };
  const source = [
    line,
    { ...line, date: "2026-08-01", revenue: "0.2" },
    { ...line, channel: "amazon", revenue: "100" },
    { ...line, channel: "amazon", date: "2026-08-01", revenue: "200" },
    { ...line, channel: null, revenue: "4" },
  ];
  expect(aggregateProducts(source, { ...filters, channel: "online_dtc" }, [baseline, null]).rows[0]).toMatchObject({
    total_revenue: "0.1",
    total_previous_revenue: "0.2",
  });
  expect(aggregateProducts(source, { ...filters, channel: "(none)" }, [baseline, null]).rows[0]?.total_revenue).toBe(
    "4",
  );
  expect(aggregateProducts(source, { ...filters, channel: "unknown" }, [baseline, null]).rows).toEqual([]);
});

it("returns each period's latest date with valid lines, for comparison coverage", () => {
  const source = [
    line,
    { ...line, productId: "p2", date: "2026-09-02", valid: false },
    { ...line, date: "2026-08-30" },
    { ...line, date: "2026-08-31", productId: "p3" },
  ];
  const data = aggregateProducts(source, filters, [{ from: "2026-08-30", to: "2026-08-31" }, null]);
  expect(data.rows[0]).toMatchObject({ latest_date: line.date, previous_latest_date: "2026-08-31" });
  expect(aggregateProducts(source, filters, [null, null]).rows[0]).toMatchObject({ previous_latest_date: null });
});

it("counts costs only on real lines while retaining summary adjustments in unit totals", () => {
  expect(
    aggregateProductCoverage(
      [
        { ...line, cost: null, refunded_units: "-1" },
        { ...line, cost: "0" },
        { ...line, orderLineId: null, cost: "0", ordered_units: "0", refunded_units: "-0.5" },
        { ...line, orderLineId: null, cost: null, ordered_units: "0", refunded_units: "0" },
        { ...line, valid: false, cost: null },
        { ...line, channel: "amazon", cost: null },
        { ...line, date: "2026-08-31", cost: null },
        { ...line, storeId: "other", cost: null },
      ],
      { ...filters, channel: "online_dtc" },
    ),
  ).toEqual({ lines: 2n, missing_cost_lines: 1n, zero_cost_lines: 1n, ordered_units: "3", refunded_units: "1.5" });
});

it("splits the summary sample's order net revenue across product lines, per sales channel", () => {
  const range = { from: "2026-09-01", to: "2026-09-14" };
  for (const storeId of ["sample-store-a", "sample-store-b"]) {
    for (const channel of [null, "amazon", "online_dtc"]) {
      const overview = aggregateOverviewWire(sampleSummarySource(storeId, range), storeId, range, "day", channel);
      const products = sampleProducts({ ...filters, storeId, range, channel }, [null, null]);
      expect(products.rows[0]?.total_revenue).toBe(overview[0]?.total_net_revenue);
    }
  }
});

it("separates one-period products without converting a missing amount to zero", () => {
  const baseline = { from: "2026-08-01", to: "2026-08-01" };
  const rows = [
    { ...line, productId: "now", revenue: "2" },
    { ...line, productId: "then", date: baseline.from, revenue: "4" },
  ];
  expect(aggregateProducts(rows, { ...filters, ranking: "prior" }, [baseline, null]).rows).toMatchObject([
    { revenue: null, previous_revenue: "4" },
  ]);
  expect(aggregateProducts(rows, { ...filters, ranking: "current" }, [baseline, null]).rows).toMatchObject([
    { revenue: "2", previous_revenue: null },
  ]);
});
