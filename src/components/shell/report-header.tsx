import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { MetricBinding } from "@/lib/metric-binding";
/**
 * The report's title row: About this data, refresh, and Share (a link that
 * pins the applied dates, or a view saved in this browser), with the page's
 * context for agent prompts on the element itself.
 */
import type { AgentReportContext } from "@/lib/agent-prompt";
import type { ViewerAccess } from "@/lib/auth/require-viewer";
import type { ComparisonPlan } from "@/lib/comparison";
import { withDates, withParams, type DateParams, type DateRange, type SearchParams } from "@/lib/filters";
import type { ReportSource } from "@/lib/report-data";
import { AboutData } from "./about-data";
import { RefreshReport } from "./refresh-report";
import { ShareReport } from "./share-report";
import { ReportPendingStatus } from "./report-navigation";

/** The applied report state, once the store's date is known. */
export type ReportView = {
  range: DateRange;
  issue: string | null;
  plan?: ComparisonPlan;
  /** The view's date-derived defaults, which apply like URL parameters. */
  derived: Record<string, string>;
  /** The applied dates, pinned with the preset they are. */
  fixed: DateParams;
  /** Saved views preserve rolling presets rather than pinning today's dates. */
  live: DateParams;
};

export function ReportHeader({
  title,
  description,
  back,
  pathname,
  params,
  dates,
  agentFilters,
  agentOmissions,
  sources,
  bindings = [],
  clientPresentationParams = [],
  timeZone,
  mode,
  storeId,
  currency = null,
  allStores = false,
  view,
  canRefresh = true,
}: {
  title: string;
  description: string;
  /** The way back to the report this view was opened from, above the title. */
  back?: { href: string; label: string };
  pathname: string;
  params: SearchParams;
  dates: boolean;
  agentFilters: Record<string, string | null>;
  agentOmissions: string[];
  sources: readonly ReportSource[];
  bindings?: readonly MetricBinding[];
  clientPresentationParams?: readonly string[];
  timeZone?: string;
  mode: ViewerAccess["mode"];
  /** Absent when no store can be shown; then the report is not loaded. */
  storeId?: string;
  /** The selected store's reporting currency (dim_stores or an app.config.ts override), or null when unknown. */
  currency?: string | null;
  allStores?: boolean;
  /** Absent when the store's date is unknown; then the report is not loaded. */
  view?: ReportView;
  /** False for a public demo visitor, who never bypasses the shared cache. */
  canRefresh?: boolean;
}) {
  // Shared links pin the applied dates and both comparisons, defaults included, so a colleague sees exactly
  // this period and its comparisons. Other links leave a default second comparison out (planParams).
  const pinned: Record<string, string> = view?.plan
    ? { compare: view.plan.slots[0].mode, compare2: view.plan.slots[1].mode }
    : {};
  const shareHref =
    storeId && view
      ? withParams(pathname, dates ? withDates(params, view.fixed) : params, { store: storeId, ...pinned })
      : null;
  // Saved views keep rolling presets rolling, and only a view that loads is worth saving.
  const saveHref =
    storeId && view && !view.issue
      ? withParams(pathname, dates ? withDates(params, view.live) : params, { store: storeId })
      : undefined;
  const agentContext: AgentReportContext = {
    pathname,
    title,
    filters: {
      ...agentFilters,
      ...view?.derived,
      ...(storeId ? { store: storeId } : {}),
      ...(view && dates && !view.issue ? view.range : {}),
      ...(view?.plan && !view.issue ? { compare: view.plan.slots[0].mode, compare2: view.plan.slots[1].mode } : {}),
    },
    currency,
    ...(allStores ? { storeScope: "all" as const } : {}),
    sources: sources.map((source) => source.relation),
    status: view?.issue
      ? `Report not loaded: ${view.issue}`
      : storeId && view
        ? undefined
        : "Store context is unavailable; report not loaded.",
    omitted: agentOmissions,
  };
  return (
    <header data-agent-page={JSON.stringify(agentContext)} className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        {back && (
          <Button asChild variant="outline" size="sm" className="mb-2 w-fit">
            <Link prefetch={false} href={back.href}>
              <ArrowLeft aria-hidden />
              {back.label}
            </Link>
          </Button>
        )}
        <h1 className="text-[1.625rem] leading-tight font-semibold tracking-[-0.035em] sm:text-3xl">{title}</h1>
        <p className="max-w-prose text-sm text-muted-foreground max-sm:sr-only">{description}</p>
        {/* It changes how every amount reads, so it stays here; a known currency sits in the footer. */}
        {storeId && !allStores && !currency && (
          <p data-slot="report-trust" className="text-xs text-warning">
            Currency unknown; amounts are unlabeled
          </p>
        )}
      </div>
      <div className="-ml-2 flex flex-wrap items-center gap-1 max-sm:ml-auto sm:ml-0">
        <ReportPendingStatus />
        {sources.length > 0 && (
          <AboutData
            key={JSON.stringify(agentContext)}
            context={agentContext}
            sources={sources}
            mode={mode}
            bindings={bindings}
            timeZone={timeZone}
          />
        )}
        {canRefresh && <RefreshReport />}
        {shareHref && (
          <ShareReport
            key={shareHref}
            shareHref={shareHref}
            saveHref={saveHref}
            clientPresentationParams={clientPresentationParams}
          />
        )}
      </div>
    </header>
  );
}
