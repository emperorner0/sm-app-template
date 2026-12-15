import { formatLabel } from "@/lib/format";
import type { Family } from "./sql";

/** What each Live family reads, shown when a store has no source for it today. */
export const liveSourceNeeds: Record<Family, string> = {
  orders: "Needs Shopify connected in SourceMedium.",
  sessions: "Needs GA4 with its BigQuery export connected in SourceMedium, or Elevar.",
  ads: "Needs Meta, Google Ads or TikTok Ads connected in SourceMedium.",
};

/** One family's status line. A family with no source says what to connect
 * rather than "Source unavailable · No source". */
export function liveStatusLine(
  family: Family,
  row: { state: string; sources: string | null; reason: string | null },
): string {
  const reasons = row.reason?.split(", ") ?? [];
  if (reasons.includes("no_source")) {
    const others = reasons.filter((reason) => reason !== "no_source").map(formatLabel);
    return [formatLabel(row.state), ...(row.sources ? [row.sources] : []), ...others, liveSourceNeeds[family]].join(
      " · ",
    );
  }
  return `${formatLabel(row.state)} · ${row.sources ?? "Source unavailable"}${row.reason ? ` · ${formatLabel(row.reason)}` : ""}`;
}
