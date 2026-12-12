import { cohortCheckpoint } from "./checkpoint";
import { expect, it } from "vitest";
import { cohortMonths, monthIsElapsed, retentionOptions, shiftMonth } from "./filters";
import { decodeRetention } from "./rows";
import { cohortValue, retentionMatrix } from "./matrix";
import { sampleRetention, sampleRetentionSegments } from "./sample";

const row = {
  channel: "online_dtc",
  cohort_month: "2026-01-01",
  month_age: "0",
  cohort_size: "100",
  customers: "100",
  second_orders: "12",
  cumulative_revenue: "1000.123456789",
  cumulative_profit: "200",
};
it("keeps cumulative second purchase separate from monthly retention and hides immature ages", () => {
  const rows = decodeRetention([
    row,
    { ...row, month_age: "1", customers: "0", second_orders: "35" },
    { ...row, month_age: "2", second_orders: null },
  ]);
  const january = retentionMatrix(rows, "online_dtc", "second", "2026-03", null).find(
    (cohort) => cohort.id === row.cohort_month,
  );
  // Month 0 of a second purchase is a real rate, so it shades like any other age.
  expect(january?.cells.slice(0, 4)).toMatchObject([
    { display: "12.00%", state: "value", intensity: 0.12 },
    { display: "35.00%", state: "value", intensity: 0.35 },
    { display: "No data", state: "missing" },
    { state: "immature" },
  ]);
  const second = rows[1];
  if (!second) throw new Error("Missing cohort age");
  expect(cohortValue(second, "retention")).toBe(0);
  expect(cohortValue(second, "second")).toBe(0.35);
});
it("uses complete calendar months, year boundaries, and bounded URL choices", () => {
  const now = "2026-03-01";
  expect(retentionOptions({}, now).asOf).toBe("2026-02");
  expect(retentionOptions({ as_of: "2026-03", measure: "invalid" }, now)).toMatchObject({
    asOf: "2026-02",
    metric: "retention",
  });
  expect(retentionOptions({ as_of: "2026-99" }, now).asOf).toBe("2026-02");
  // A supplied month the report cannot show is reported, never silently replaced; absent or empty is not an issue.
  expect(retentionOptions({}, now).asOfIssue).toBeNull();
  expect(retentionOptions({ as_of: "" }, now)).toMatchObject({ asOf: "2026-02", asOfIssue: null });
  expect(retentionOptions({ as_of: "2026-02" }, now).asOfIssue).toBeNull();
  expect(retentionOptions({ as_of: "2026-03" }, now).asOfIssue).toMatch(/already ended/);
  expect(retentionOptions({ as_of: "2030-01" }, now).asOfIssue).toMatch(/already ended/);
  expect(retentionOptions({ as_of: "2026-99" }, now).asOfIssue).toBe("Choose a valid month.");
  expect(retentionOptions({ as_of: "nonsense" }, now).asOfIssue).toBe("Choose a valid month.");
  expect(retentionOptions({ as_of: "0001-12" }, now)).toMatchObject({
    asOf: "2026-02",
    asOfIssue: "Choose a valid month.",
  });
  expect(retentionOptions({ as_of: ["2030-01", "2026-02"] }, now).asOfIssue).toMatch(/already ended/);
  expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  expect(shiftMonth("0002-01", -11)).toBe("0001-02");
  expect(cohortMonths("2026-02")).toHaveLength(12);
  expect(monthIsElapsed("2026-01-01", 1, "2026-02")).toBe(true);
  expect(monthIsElapsed("2026-01-01", 2, "2026-02")).toBe(false);
});
it("distinguishes zero, missing data and immature periods without filling gaps", () => {
  const rows = decodeRetention([row, { ...row, month_age: "1", customers: "0" }]);
  const matrix = retentionMatrix(rows, "online_dtc", "retention", "2026-03", null);
  const january = matrix.find((item) => item.id === row.cohort_month);
  // Monthly retention's Month 0 is every customer, so it anchors the row unshaded.
  expect(january?.cells.slice(0, 4)).toMatchObject([
    { display: "100.00%", state: "value", intensity: null },
    { display: "0.00%", state: "value", intensity: 0 },
    { display: "No data", state: "missing" },
    { display: "—", state: "immature" },
  ]);
  expect(
    retentionMatrix(rows, "amazon", "retention", "2026-03", null).find((item) => item.id === row.cohort_month)?.size,
  ).toBe("No data");
});
it("keeps published decimals exact and distinguishes revenue from gross profit per customer", () => {
  const [decoded] = decodeRetention([row]);
  if (!decoded) throw new Error("Missing fixture");
  expect(decoded.cumulative_revenue).toBe("1000.123456789");
  expect(cohortValue(decoded, "revenue")).toBeCloseTo(10.00123456789);
  expect(cohortValue(decoded, "profit")).toBe(2);
  expect(cohortValue({ ...decoded, cohort_size: "0" }, "retention")).toBeNull();
  expect(cohortValue({ ...decoded, customers: null }, "retention")).toBeNull();
});
it("refuses duplicate slices and changing denominators instead of choosing an arbitrary row", () => {
  expect(() => decodeRetention([row, row])).toThrow("The data no longer matches");
  expect(() => decodeRetention([row, { ...row, month_age: "1", cohort_size: "50" }])).toThrow(
    "The data no longer matches",
  );
});
it("has deterministic store-specific sample cohorts, no future months, and a deliberate published gap", () => {
  const filters = { storeId: "sample-store-a", asOf: "2026-09" };
  const rows = sampleRetention(filters);
  expect(rows).toEqual(sampleRetention(filters));
  expect(new Set(rows.map((item) => item.channel))).toEqual(new Set(["online_dtc", "amazon"]));
  expect(rows.every((item) => monthIsElapsed(item.cohort_month, Number(item.month_age), filters.asOf))).toBe(true);
  const published = (channel: string) =>
    rows.some((item) => item.channel === channel && item.cohort_month === "2026-01-01" && item.month_age === 2n);
  expect(published("amazon")).toBe(false);
  expect(published("online_dtc")).toBe(true);
  expect(sampleRetention({ ...filters, storeId: "sample-store-b" })[0]?.cohort_size).not.toBe(rows[0]?.cohort_size);
  expect(sampleRetention({ ...filters, storeId: "unknown" })).toEqual([]);
});

it("keeps acquisition segment populations separate and leaves unknown values empty", () => {
  const filters = { storeId: "sample-store-a", asOf: "2026-09", dimension: "campaign" as const };
  const first = sampleRetention({ ...filters, segment: "Prospecting" });
  expect(first).toEqual(sampleRetention({ ...filters, segment: "Prospecting" }));
  expect(first[0]?.cohort_size).not.toBe(sampleRetention({ ...filters, segment: "Brand search" })[0]?.cohort_size);
  expect(sampleRetention(filters)).toEqual([]);
  expect(sampleRetention({ ...filters, segment: "unknown" })).toEqual([]);
  expect(sampleRetentionSegments({ ...filters, channel: "online_dtc", search: "brand" }).values).toEqual([
    "Brand search",
  ]);
  expect(
    retentionOptions({ acquisition_dimension: "campaign", acquisition_segment: "Prospecting" }, "2026-10-12"),
  ).toMatchObject({ dimension: "campaign", segment: "Prospecting" });
  expect(
    retentionOptions({ acquisition_dimension: "no_filters", acquisition_segment: "Prospecting" }, "2026-10-12").segment,
  ).toBeNull();
  expect(retentionOptions({ acquisition_dimension: "product" }, "2026-10-12").dimension).toBe("no_filters");
});

it("plots the same values as the matrix, preserving missing and unelapsed ages and separate channels", async () => {
  const { retentionChart } = await import("./chart");
  const rows = decodeRetention([
    row,
    { ...row, month_age: "1", customers: "0", cumulative_profit: "300" },
    { ...row, month_age: "3", customers: "20", cumulative_profit: "500" },
    { ...row, channel: "amazon", customers: "50", cumulative_profit: "1000" },
  ]);
  const chart = retentionChart(rows, "online_dtc", "retention", "2026-09", "earliest", null);
  const january = chart.series.find((series) => series.label === "Jan 2026");
  if (!january) throw new Error("Missing cohort series");
  expect(chart.series).toHaveLength(6);
  expect(chart.series.filter((series) => series.emphasized)).toEqual([january]);
  expect(chart.data[0]?.[january.key]).toBe(1);
  expect(chart.data[1]?.[january.key]).toBe(0);
  expect(chart.data[2]?.[january.key]).toBeNull();
  expect(chart.data[2]?.[`${january.key}__display`]).toBe("No data");
  expect(chart.data[3]?.[january.key]).toBe(0.2);
  expect(chart.data[9]?.[january.key]).toBeNull();
  expect(chart.data[9]?.[`${january.key}__display`]).toBe("—");
  const profit = retentionChart(rows, "online_dtc", "profit", "2026-09", "earliest", null);
  expect(profit.data[1]?.[january.key]).toBe(3);
  const matrix = retentionMatrix(rows, "online_dtc", "profit", "2026-09", null).find(
    (cohort) => cohort.id === row.cohort_month,
  );
  expect(profit.data[1]?.[`${january.key}__display`]).toBe(matrix?.cells[1]?.display);
  expect(retentionChart(rows, "amazon", "profit", "2026-09", "earliest", null).data[0]?.[january.key]).toBe(10);
  // Sep 2026 has only Month 0 by the end of September, one point and no curve, so the latest six end in August.
  const recent = retentionChart(rows, "online_dtc", "profit", "2026-09", "recent", null);
  expect(recent.series.map((series) => series.label)).toEqual([
    "Mar 2026",
    "Apr 2026",
    "May 2026",
    "Jun 2026",
    "Jul 2026",
    "Aug 2026",
  ]);
  expect(recent.data).toHaveLength(7);
  expect(retentionMatrix(rows, "online_dtc", "profit", "2026-09", null).map((cohort) => cohort.label)).toContain(
    "Sep 2026",
  );
  expect(retentionOptions({ cohorts: "invalid" }, "2026-10-07").curveWindow).toBe("recent");
});

it("keeps the previous calendar cohort explicit when absent, across years and channels", () => {
  const rows = decodeRetention([
    { ...row, cohort_month: "2025-12-01", month_age: "3", customers: "0" },
    { ...row, cohort_month: "2025-11-01", channel: "amazon", month_age: "3" },
    { ...row, cohort_month: "2025-10-01", month_age: "3" },
  ]);
  const points = cohortCheckpoint(rows, "online_dtc", "2026-03", "3");
  expect(points.slice(-3).map((r) => [r.month, r.rate])).toEqual([
    ["2025-10-01", 1],
    ["2025-11-01", null],
    ["2025-12-01", 0],
  ]);
  expect(cohortCheckpoint(rows, "online_dtc", "2026-03", "9").map((r) => r.month)).toEqual([
    "2025-04-01",
    "2025-05-01",
    "2025-06-01",
  ]);
});
