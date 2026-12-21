import { formatLabel } from "@/lib/format";
import type { Family } from "./sql";

/** What each Live family reads, shown when a store has no source for it today. */
export const liveSourceNeeds: Record<Family, string> = {
  orders: "Needs Shopify connected in SourceMedium.",
  sessions: "Needs GA4 BigQuery Export or Audiense connected in SourceMedium.",
  ads: "Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
};

/** Where one family's reason resolves on another schedule: GA4 without its export settles an hour hours later. */
const familyGuidance: Partial<Record<Family, Record<string, string>>> = {
  sessions: { not_yet_captured: "Today's first sessions can take several hours to arrive." },
};

/** What a viewer can expect, for the reasons that resolve on their own. */
const reasonGuidance: Record<string, string> = {
  not_yet_captured: "Today's first numbers arrive within the hour.",
  not_captured: "Waiting for this source's first hourly capture.",
  stale: "Live numbers are delayed. They resume with the next hourly update.",
};

type StatusRow = { state: string; reason: string | null };

/** A family with no source today: its status line is the thing to act on. */
export function liveNeedsSource(row: StatusRow): boolean {
  return row.reason === "no_source";
}

/** One family's status line: its state, then what to connect or what to expect. */
export function liveStatusLine(family: Family, row: StatusRow): string {
  const reason = liveNeedsSource(row)
    ? liveSourceNeeds[family]
    : row.reason && (familyGuidance[family]?.[row.reason] ?? reasonGuidance[row.reason] ?? formatLabel(row.reason));
  return reason ? `${formatLabel(row.state)} · ${reason}` : formatLabel(row.state);
}

/** Empty-state message for a store's pacing section when no cumulative hourly rows are available. */
export function livePacingEmptyMessage(storeLabel: string, status: StatusRow): string {
  if (liveNeedsSource(status)) return `Live pacing for ${storeLabel} is unavailable. ${liveSourceNeeds.orders}`;
  if (status.reason === "not_yet_captured") return `Today's first hours for ${storeLabel} arrive within the hour.`;
  if (status.reason === "not_captured") return `Waiting for ${storeLabel}'s first hourly sales capture.`;
  if (status.reason === "stale") {
    return `Live pacing for ${storeLabel} is delayed. It resumes with the next hourly update.`;
  }
  if (status.state !== "ready" && status.state !== "partial") {
    return `Live pacing for ${storeLabel}: ${liveStatusLine("orders", status)}`;
  }
  return `Live pacing is unavailable for ${storeLabel} right now.`;
}
