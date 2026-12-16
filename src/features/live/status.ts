import { formatLabel } from "@/lib/format";
import type { Family } from "./sql";

/** What each Live family reads, shown when a store has no source for it today. */
export const liveSourceNeeds: Record<Family, string> = {
  orders: "Needs Shopify connected in SourceMedium.",
  sessions: "Needs GA4 BigQuery Export or Audiense connected in SourceMedium.",
  ads: "Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
};

/** Source systems as Live publishes them, by the name of the source the
 * customer connected in SourceMedium. */
const connectedNames: Record<string, string> = {
  shopify: "Shopify",
  ga4_streaming: "GA4 BigQuery Export",
  elevar: "Audiense",
  Facebook: "Meta Ads",
  TikTok: "TikTok Ads",
};

/** Published source systems by their SourceMedium names: "shopify, Facebook" reads "Shopify, Meta Ads". */
export function liveSourceNames(sources: string): string {
  return sources
    .split(", ")
    .map((source) => connectedNames[source] ?? source)
    .join(", ");
}

type StatusRow = { state: string; sources: string | null; reason: string | null };

/** A family with no source today: its status line is the thing to act on. */
export function liveNeedsSource(row: StatusRow): boolean {
  return row.reason?.split(", ").includes("no_source") ?? false;
}

/** One family's status line. A family with no source says what to connect
 * rather than "Source unavailable · No source". */
export function liveStatusLine(family: Family, row: StatusRow): string {
  const reasons = row.reason?.split(", ") ?? [];
  if (liveNeedsSource(row)) {
    const others = reasons.filter((reason) => reason !== "no_source").map(formatLabel);
    return [
      formatLabel(row.state),
      ...(row.sources ? [liveSourceNames(row.sources)] : []),
      ...others,
      liveSourceNeeds[family],
    ].join(" · ");
  }
  return `${formatLabel(row.state)} · ${row.sources ? liveSourceNames(row.sources) : "Source unavailable"}${row.reason ? ` · ${formatLabel(row.reason)}` : ""}`;
}
