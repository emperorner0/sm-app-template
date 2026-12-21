import { reportLink, type SearchParams } from "@/lib/filters";

const ORDER_JOURNEYS = "/attribution";
/** The Attribution sidebar group, each report with the few words that say what it answers. */
const REPORTS = [
  {
    href: "/multi-touch-attribution",
    label: "Multi-touch attribution",
    answers: "model credit by channel, campaign or ad",
  },
  { href: "/attribution-health", label: "Attribution health", answers: "how much attribution can credit" },
  { href: ORDER_JOURNEYS, label: "Order journeys", answers: "channel paths and order evidence" },
] as const;
export type AttributionReport = (typeof REPORTS)[number]["href"];

/**
 * The group's other reports for a report's Related row, keeping the store and dates. A `dimension`
 * is carried between Multi-touch attribution and Attribution health, the two reports that break
 * down by it; Order journeys has no such breakdown.
 */
export function relatedAttributionReports(current: AttributionReport, params: SearchParams, dimension?: string) {
  return REPORTS.filter((report) => report.href !== current).map(({ href, label, answers }) => ({
    label,
    answers,
    href: reportLink(href, params, dimension && href !== ORDER_JOURNEYS ? { dimension } : {}),
  }));
}
