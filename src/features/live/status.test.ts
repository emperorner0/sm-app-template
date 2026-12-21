import { expect, it } from "vitest";
import { liveNeedsSource, livePacingEmptyMessage, liveStatusLine } from "./status";

it("says what to connect when a Live family has no source", () => {
  expect(liveStatusLine("sessions", { state: "unavailable", reason: "no_source" })).toBe(
    "Unavailable · Needs GA4 BigQuery Export or Audiense connected in SourceMedium.",
  );
  expect(liveStatusLine("ads", { state: "unavailable", reason: "no_source" })).toBe(
    "Unavailable · Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
  );
});

it("says what to expect for reasons that resolve on their own", () => {
  expect(liveStatusLine("orders", { state: "unavailable", reason: "not_yet_captured" })).toBe(
    "Unavailable · Today's first numbers arrive within the hour.",
  );
  expect(liveStatusLine("sessions", { state: "unavailable", reason: "not_yet_captured" })).toBe(
    "Unavailable · Today's first sessions can take several hours to arrive.",
  );
  expect(liveStatusLine("orders", { state: "unavailable", reason: "stale" })).toBe(
    "Unavailable · Live numbers are delayed. They resume with the next hourly update.",
  );
  expect(liveStatusLine("sessions", { state: "unavailable", reason: "not_captured" })).toBe(
    "Unavailable · Waiting for this source's first hourly capture.",
  );
});

it("names any other reason, and a ready family by its state alone", () => {
  expect(liveStatusLine("ads", { state: "degraded", reason: "account_timezone_unaligned" })).toBe(
    "Degraded · Account timezone unaligned",
  );
  expect(liveStatusLine("orders", { state: "ready", reason: null })).toBe("Ready");
});

it("marks only a family with no source as needing one", () => {
  expect(liveNeedsSource({ state: "unavailable", reason: "no_source" })).toBe(true);
  expect(liveNeedsSource({ state: "unavailable", reason: "not_yet_captured" })).toBe(false);
  expect(liveNeedsSource({ state: "ready", reason: null })).toBe(false);
});

it("explains empty pacing accurately for each orders state", () => {
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "no_source" })).toBe(
    "Live pacing for Store A is unavailable. Needs Shopify connected in SourceMedium.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "stale" })).toBe(
    "Live pacing for Store A is delayed. It resumes with the next hourly update.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "not_yet_captured" })).toBe(
    "Today's first hours for Store A arrive within the hour.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "not_captured" })).toBe(
    "Waiting for Store A's first hourly sales capture.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "degraded", reason: "partial_hours" })).toBe(
    "Live pacing for Store A: Degraded · Partial hours",
  );
  expect(livePacingEmptyMessage("Store A", { state: "ready", reason: null })).toBe(
    "Live pacing is unavailable for Store A right now.",
  );
});
