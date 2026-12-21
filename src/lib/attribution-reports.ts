import { appConfig } from "@/app.config";
import { orderScope, scopeParams } from "./attribution-scope";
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

/** Health and models share order filters and breakdown. Journeys has independent cohorts. */
export function relatedAttributionReports(current: AttributionReport, params: SearchParams, dimension?: string) {
  const shared: Record<string, string> =
    current === ORDER_JOURNEYS
      ? {}
      : {
          ...scopeParams(orderScope(params)),
          ...(dimension ? { dimension } : {}),
        };
  // An app that removed one of these reports removed its sidebar link, so no report links to a missing page.
  const kept = REPORTS.filter(({ href }) => href !== current && appConfig.nav.some((item) => item.href === href));
  return kept.map(({ href, label, answers }) => ({
    label,
    answers,
    href: reportLink(href, params, href === ORDER_JOURNEYS ? {} : shared),
  }));
}
