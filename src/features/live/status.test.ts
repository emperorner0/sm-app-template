import { expect, it } from "vitest";
import { liveStatusLine } from "./status";

it("says what to connect when a Live family has no source", () => {
  expect(liveStatusLine("sessions", { state: "unavailable", sources: null, reason: "no_source" })).toBe(
    "Unavailable · Needs GA4 with its BigQuery export connected in SourceMedium, or Elevar.",
  );
  expect(liveStatusLine("ads", { state: "unavailable", sources: null, reason: "no_source" })).toBe(
    "Unavailable · Needs Meta, Google Ads or TikTok Ads connected in SourceMedium.",
  );
  // All stores: one store has a source and another has none.
  expect(liveStatusLine("sessions", { state: "partial", sources: "elevar", reason: "activating, no_source" })).toBe(
    "Partial · elevar · Activating · Needs GA4 with its BigQuery export connected in SourceMedium, or Elevar.",
  );
});

it("keeps the source and reason for a family that has a source", () => {
  expect(liveStatusLine("orders", { state: "partial", sources: "shopify", reason: "activating" })).toBe(
    "Partial · shopify · Activating",
  );
  expect(liveStatusLine("orders", { state: "ready", sources: "shopify", reason: null })).toBe("Ready · shopify");
});
