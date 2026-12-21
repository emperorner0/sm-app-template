import { expect, it } from "vitest";
import { relatedAttributionReports } from "@/lib/attribution-reports";

const params = {
  store: "s1",
  from: "2026-09-01",
  to: "2026-09-28",
  dimension: "campaign",
  min: "2",
  cohort: "All online",
};

it("lists the group's other two reports, each with what it answers", () => {
  const related = relatedAttributionReports("/attribution-health", params);
  expect(related.map((report) => report.label)).toEqual(["Multi-touch attribution", "Order journeys"]);
  for (const report of related) {
    expect(report.answers.length).toBeGreaterThan(0);
    // A phrase, never a sentence.
    expect(report.answers).not.toMatch(/[.—]/);
  }
});

it("carries the breakdown between Multi-touch attribution and Attribution health and nothing else of the report's own", () => {
  const shared = "store=s1&from=2026-09-01&to=2026-09-28";
  const [health, journeys] = relatedAttributionReports("/multi-touch-attribution", params, "campaign");
  expect(health?.href).toBe(`/attribution-health?${shared}&dimension=campaign`);
  expect(journeys?.href).toBe(`/attribution?${shared}`);
  const [credit] = relatedAttributionReports("/attribution-health", params, "campaign");
  expect(credit?.href).toBe(`/multi-touch-attribution?${shared}&dimension=campaign`);
  // Without a breakdown to carry, and from Order journeys, the links keep only the store and dates.
  expect(relatedAttributionReports("/attribution-health", params)[0]?.href).toBe(`/multi-touch-attribution?${shared}`);
  expect(relatedAttributionReports("/attribution", params).map((report) => report.href)).toEqual([
    `/multi-touch-attribution?${shared}`,
    `/attribution-health?${shared}`,
  ]);
});
