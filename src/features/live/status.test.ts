import { expect, it } from "vitest";
import { liveNeedsSource, liveStatusLine } from "./status";

it("says what to connect when a Live family has no source", () => {
  expect(liveStatusLine("sessions", { state: "unavailable", sources: null, reason: "no_source" })).toBe(
    "Unavailable · Needs GA4 BigQuery Export or Audiense connected in SourceMedium.",
  );
  expect(liveStatusLine("ads", { state: "unavailable", sources: null, reason: "no_source" })).toBe(
    "Unavailable · Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
  );
  // All stores: one store has a source and another has none.
  expect(liveStatusLine("sessions", { state: "partial", sources: "elevar", reason: "activating, no_source" })).toBe(
    "Partial · Audiense · Activating · Needs GA4 BigQuery Export or Audiense connected in SourceMedium.",
  );
});

it("keeps the source and reason for a family that has a source", () => {
  expect(liveStatusLine("orders", { state: "partial", sources: "shopify", reason: "activating" })).toBe(
    "Partial · Shopify · Activating",
  );
  expect(liveStatusLine("orders", { state: "ready", sources: "shopify", reason: null })).toBe("Ready · Shopify");
});

it("names each source the way the customer connected it", () => {
  expect(liveStatusLine("sessions", { state: "ready", sources: "elevar, ga4_streaming", reason: null })).toBe(
    "Ready · Audiense, GA4 BigQuery Export",
  );
  expect(liveStatusLine("ads", { state: "ready", sources: "Facebook, Google Ads, TikTok", reason: null })).toBe(
    "Ready · Meta Ads, Google Ads, TikTok Ads",
  );
});

it("marks only a family with no source as needing one", () => {
  expect(liveNeedsSource({ state: "unavailable", sources: null, reason: "no_source" })).toBe(true);
  expect(liveNeedsSource({ state: "partial", sources: "elevar", reason: "activating, no_source" })).toBe(true);
  expect(liveNeedsSource({ state: "partial", sources: "shopify", reason: "activating" })).toBe(false);
  expect(liveNeedsSource({ state: "ready", sources: "shopify", reason: null })).toBe(false);
});
