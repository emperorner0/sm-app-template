import { expect, it } from "vitest";
import { liveNeedsSource, liveStatusLine } from "./status";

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
