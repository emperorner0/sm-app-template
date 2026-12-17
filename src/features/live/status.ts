import { formatLabel } from "@/lib/format";
import type { Family } from "./sql";

/** What each Live family reads, shown when a store has no source for it today. */
export const liveSourceNeeds: Record<Family, string> = {
  orders: "Needs Shopify connected in SourceMedium.",
  sessions: "Needs GA4 BigQuery Export or Audiense connected in SourceMedium.",
  ads: "Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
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
    : row.reason && (reasonGuidance[row.reason] ?? formatLabel(row.reason));
  return reason ? `${formatLabel(row.state)} · ${reason}` : formatLabel(row.state);
}
