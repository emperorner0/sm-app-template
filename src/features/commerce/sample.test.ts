import { expect, it } from "vitest";
import { SAMPLE_STORES } from "@/lib/sample/stores";
import { sampleOrderAttribution } from "../orders/sample";
import { LIST_ROWS, modules, type CommerceModule } from "./modules";
import { sampleCommerceRows, sampleWorklistOptions } from "./sample";
import { NO_VALUE, NO_WORKLIST_FILTERS, type Worklist, type WorklistFilters } from "./worklist-filters";
const today = "2026-11-28";
const filters = { storeId: "sample-store-a", range: { from: "2026-11-01", to: today } };
/** A worklist's sample rows under its own filters, and the index of one of its columns by header. */
const worklist = (key: Worklist, applied: Partial<WorklistFilters> = {}) =>
  sampleCommerceRows(key, filters, today, { ...NO_WORKLIST_FILTERS, ...applied });
const column = (key: Worklist, header: string) => (modules[key].headers as readonly string[]).indexOf(header);

it("reconciles active subscriptions and keeps overlapping dates stable", () => {
  const days = sampleCommerceRows("subscriptions", filters, today);
  expect(days).toHaveLength(28);
  const people = sampleCommerceRows("subscriber-movement", filters, today);
  expect(people.map((row) => row[0])).toEqual(days.map((row) => row[0]));
  people.forEach((row, i) => {
    expect(Number(row[1])).toBeLessThanOrEqual(Number(days[i]?.[1]));
    const previous = people[i + 1];
    if (previous)
      expect(Number(row[1]) - Number(previous[1])).toBe(
        Number(row[2]) + Number(row[3]) - Number(row[4]) - Number(row[5]),
      );
  });
  for (let i = 0; i < days.length - 1; i++) {
    const current = days[i] ?? [],
      previous = days[i + 1] ?? [];
    expect(current[5]).toBe(previous[1]);
    expect(Number(current[1]) - Number(previous[1])).toBe(Number(current[2]) - Number(current[3]) - Number(current[4]));
  }
  expect(sampleCommerceRows("subscriptions", { ...filters, range: { from: today, to: today } }, today)).toEqual(
    days.slice(0, 1),
  );
  expect(sampleCommerceRows("subscriptions", { ...filters, storeId: "sample-store-b" }, today)).toEqual([]);
});
it("ties stock totals and location bars to the position list", () => {
  const rows = sampleCommerceRows("inventory", filters, today);
  const [[units, zero, positions] = []] = sampleCommerceRows("inventory-totals", filters, today);
  expect(Number(positions)).toBe(rows.length);
  expect(rows.some((r) => Number(r[4]) < 0)).toBe(true);
  expect(Number(zero)).toBe(rows.filter((r) => Number(r[4]) <= 0).length);
  expect(Number(units)).toBe(
    sampleCommerceRows("inventory-locations", filters, today).reduce((n, r) => n + Number(r[1]), 0),
  );
});
it("keeps the sample queues, billing totals and close-time gaps consistent across sections", () => {
  const bands = sampleCommerceRows("fulfillment-age", filters, today);
  const queue = sampleCommerceRows("fulfillment", filters, today);
  // A few orders stay open for weeks, as in a real queue.
  expect(bands.some(([band]) => ["7–30 days", "30–90 days", "90+ days"].includes(band ?? ""))).toBe(true);
  expect(bands.reduce((n, row) => n + Number(row[1]), 0)).toBe(Number(bands[0]?.[2]));
  expect(new Set([...bands.map((row) => row[3]), ...queue.map((row) => row[5])])).toEqual(
    new Set([today + " 07:45:00 UTC"]),
  );
  const history = sampleCommerceRows("fulfillment-history", { ...filters, range: { from: today, to: today } }, today);
  expect(history[0]?.[1]).toBe(bands[0]?.[2]);

  const billing = sampleCommerceRows("billing-queue", filters, today);
  for (const state of ["Failed", "Scheduled"]) {
    const rows = billing.filter((row) => row[0] === state);
    expect(rows.length).toBeLessThanOrEqual(50);
    expect(Number(rows[0]?.[7])).toBeGreaterThanOrEqual(rows.length);
    if (rows.length === Number(rows[0]?.[7]))
      expect(rows[0]?.[8]).toBe("USD:" + rows.reduce((n, row) => n + Number(row[4]), 0));
  }
  expect(billing.filter((row) => row[0] === "Scheduled")).toHaveLength(50);

  const closed = sampleCommerceRows("closed-tickets", filters, today);
  const quality = sampleCommerceRows("service-quality", filters, today);
  expect(new Set([...closed.map((row) => row[2]), ...quality.map((row) => row[10])]).size).toBe(1);
  expect(quality.every((row) => row.length === 11)).toBe(true);
});

it("keeps every sample list within a list's length, so sample data is never partial", () => {
  for (const store of SAMPLE_STORES)
    for (const key of Object.keys(modules) as CommerceModule[])
      if ("list" in modules[key])
        expect(sampleCommerceRows(key, { ...filters, storeId: store.id }, today).length, key).toBeLessThanOrEqual(
          LIST_ROWS,
        );
});

it("narrows the sample fulfillment queue by status, waiting band and order name, as the warehouse filters do", () => {
  const all = worklist("fulfillment");
  const [status, waiting, order, matching] = ["Fulfillment status", "Waiting time", "Order", "Matching records"].map(
    (header) => column("fulfillment", header),
  ) as [number, number, number, number];
  const partial = worklist("fulfillment", { status: "partial" });
  expect(partial.length).toBeGreaterThan(0);
  expect(partial.length).toBeLessThan(all.length);
  expect(partial.every((row) => row[status] === "Partially fulfilled")).toBe(true);
  const week = worklist("fulfillment", { age: "3-7-days" });
  expect(week.length).toBeGreaterThan(0);
  expect(week.every((row) => Number(row[waiting]) >= 72 && Number(row[waiting]) < 168)).toBe(true);
  // A name matches from its start, with or without the #; every row says how many matched.
  const first = all[0]?.[order] ?? "";
  const typed = first.replace(/^#/, "").slice(0, 3);
  const found = worklist("fulfillment", { search: typed });
  expect(found.map((row) => row[order])).toContain(first);
  expect(found.every((row) => (row[order] ?? "").replace(/^#/, "").toLowerCase().startsWith(typed.toLowerCase()))).toBe(
    true,
  );
  expect(found.every((row) => row[matching] === String(found.length))).toBe(true);
  // The sample holds no order without an age.
  expect(worklist("fulfillment", { age: "age-unknown" })).toEqual([]);
});

it("narrows the sample ticket queue by team, priority and subject", () => {
  const all = worklist("customer-service");
  const [team, priority, subject] = ["Team", "Priority", "Subject"].map((header) =>
    column("customer-service", header),
  ) as [number, number, number];
  const unassigned = worklist("customer-service", { team: NO_VALUE });
  expect(unassigned.length).toBeGreaterThan(0);
  expect(unassigned.every((row) => row[team] === "Unknown")).toBe(true);
  const high = worklist("customer-service", { priority: "high" });
  expect(high.length).toBeGreaterThan(0);
  expect(high.every((row) => row[priority] === "high")).toBe(true);
  const word = (all[0]?.[subject] ?? "").split(" ")[0] ?? "";
  const found = worklist("customer-service", { search: word.toUpperCase() });
  expect(found.length).toBeGreaterThan(0);
  expect(found.every((row) => (row[subject] ?? "").toLowerCase().includes(word.toLowerCase()))).toBe(true);
});

it("narrows the sample stock to one location or one SKU's positions", () => {
  const all = worklist("inventory");
  const [sku, location] = ["SKU", "Location"].map((header) => column("inventory", header)) as [number, number];
  const place = all[0]?.[location] ?? "";
  const here = worklist("inventory", { location: place });
  expect(here.length).toBeGreaterThan(0);
  expect(here.every((row) => row[location] === place)).toBe(true);
  const one = all[0]?.[sku] ?? "";
  for (const typed of [one, one.toLowerCase(), ` ${one.toLowerCase()} `]) {
    const drilldown = worklist("inventory", { sku: typed });
    expect(drilldown.length).toBeGreaterThan(0);
    expect(drilldown.every((row) => row[sku] === one)).toBe(true);
  }
});

it("counts each sample filter option as the records that filtering by it returns", () => {
  for (const key of ["customer-service", "inventory"] as const) {
    const options = sampleWorklistOptions(key, filters, today);
    expect(options.length, key).toBeGreaterThan(0);
    for (const { roster, value, records } of options) {
      const rows = worklist(key, { [roster]: value ?? NO_VALUE });
      expect(Number(rows[0]?.[column(key, "Matching records")]), `${key} ${roster} ${value}`).toBe(Number(records));
    }
  }
});

it("reconciles sample journeys to the evidence shown for each linked purchase", async () => {
  const counted = new Set<string>();
  const rows = sampleCommerceRows("journeys", filters, today);
  for (const row of rows) {
    if (row[6] !== "1") continue;
    const key = row[17] ?? "";
    expect(counted.has(key)).toBe(false);
    counted.add(key);
    const { signals, winnerCount } = await sampleOrderAttribution(filters.storeId, {
      key,
      processedLocal: row[18] ?? "",
    });
    const winner = signals.find((signal) => signal.sm_utm_final_source_priority === 1n);
    expect(row[5]).toBe(
      winnerCount > 1n
        ? "Conflicting primary channels"
        : (winner?.sm_marketing_channel ?? (signals.length ? "No primary channel" : "No signals")),
    );
    expect(row[15] === "1").toBe(signals.some((signal) => signal.evidence_source === "pps_response"));
    expect(row[16] === "1").toBe(signals.some((signal) => signal.evidence_type === "order_discount_code"));
  }
  expect(counted.size).toBeGreaterThan(0);
  expect(counted.size).toBe(new Set(rows.map((row) => row[17])).size);
});
