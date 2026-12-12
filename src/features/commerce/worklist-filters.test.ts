import { expect, it } from "vitest";
import { clearWorklistFilters, hasWorklistFilters, NO_VALUE, parseWorklistFilters } from "./worklist-filters";

it("reads each worklist's own filters and nothing another worklist reads", () => {
  const params = {
    q: "  #1042 ",
    status: "partial",
    age: "7-30-days",
    team: NO_VALUE,
    priority: "high",
    location: "Austin",
    sku: "SM-1",
  };
  expect(parseWorklistFilters("fulfillment", params)).toMatchObject({
    search: "#1042",
    status: "partial",
    age: "7-30-days",
    team: null,
    location: null,
  });
  expect(parseWorklistFilters("customer-service", params)).toMatchObject({
    age: "7-30-days",
    team: NO_VALUE,
    priority: "high",
    status: null,
    sku: null,
  });
  expect(parseWorklistFilters("inventory", params)).toMatchObject({ location: "Austin", sku: "SM-1", age: null });
});

it("ignores choices outside the fixed lists and caps typed text", () => {
  const filters = parseWorklistFilters("fulfillment", { status: "shipped", age: "1 OR 1=1", q: "x".repeat(200) });
  expect(filters).toMatchObject({ status: null, age: null });
  expect(filters.search).toHaveLength(64);
  expect(hasWorklistFilters(parseWorklistFilters("customer-service", { q: " " }))).toBe(false);
  expect(clearWorklistFilters("inventory")).toEqual({ q: null, location: null, sku: null });
});
