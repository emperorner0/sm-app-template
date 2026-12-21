import { journeyViews } from "./journey-view";
import { JourneyBoard } from "./journey-board";
import { ChangeBridge } from "@/components/patterns/change-bridge";
import Link from "next/link";
import { cache, Suspense } from "react";
import { AnchoredReportBody } from "@/components/patterns/anchored-report-body";
import { JumpLinks } from "@/components/patterns/jump-links";
import { RelatedReports } from "@/components/patterns/related-reports";
import { ReportPage } from "@/components/shell/report-page";
import { LoadingState } from "@/components/patterns/data-states";
import { DataRegion } from "@/components/patterns/data-region";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SectionHeader } from "@/components/patterns/section-header";
import { CommerceWorklist, worklistSummary } from "./worklist";
import { relatedAttributionReports } from "@/lib/attribution-reports";
import { withParams, type ReportFilters, type SearchParams } from "@/lib/filters";
import { modules, sectionScope, type CommerceModule, type SectionScope } from "./modules";
import { getCommerceRows } from "./queries";
import { WorklistControls } from "./worklist-controls";
import {
  AGE_BANDS,
  AGE_UNKNOWN,
  clearWorklistFilters,
  hasWorklistFilters,
  isWorklist,
  NO_WORKLIST_FILTERS,
  parseWorklistFilters,
  WORKLIST_PARAMS,
  type WorklistFilters,
} from "./worklist-filters";

import { formatCount, formatDateRange } from "@/lib/format";
import { ALL_ORDERS_TITLE, balanceChanges, CommerceVisuals } from "./visuals";
const sections = {
  subscriptions: [
    "subscriptions",
    "subscriber-movement",
    "subscriber-cohorts",
    "first-renewal",
    "cancel-reasons",
    "mrr-exposure",
    "collections",
    "billing-queue",
    "cohort-value",
    "subscription-list",
  ],
  inventory: ["inventory-totals", "renewal-stock", "inventory", "stock-cover", "inventory-locations"],
  "customer-service": [
    "service-age",
    "customer-service",
    "ticket-arrivals",
    "closed-tickets",
    "support-history",
    "service-quality",
    "first-reply",
  ],
  fulfillment: ["fulfillment-age", "fulfillment", "fulfillment-history", "shipping-speed"],
  attribution: ["journeys", "attribution"],
} as const satisfies Record<string, readonly CommerceModule[]>;
/**
 * Sections grouped by what their records cover (modules.ts sectionScope): the current state
 * first, then the selected dates, then completed signup cohorts. A report whose sections
 * share one scope shows no group headings.
 */
const scopeGroups: readonly { scope: SectionScope; title: string; caption: (module: string) => string }[] = [
  {
    scope: "current",
    title: "Right now",
    caption: (module) =>
      (module === "subscriptions" ? "Current run rate and billing." : "The current queue.") +
      " The selected dates do not filter these sections.",
  },
  { scope: "period", title: "Selected period", caption: () => "These sections follow the selected dates." },
  {
    scope: "cohorts",
    title: "Signup cohorts",
    caption: () => "Signup months old enough to measure. They change as cohorts mature, whatever dates are selected.",
  },
];
/** One read per section, request and worklist filters, shared by the section and the report's whole-module empty check. */
const sectionRows = cache(
  (key: CommerceModule, storeId: string, from: string, to: string, timeZone: string, today: string, worklist: string) =>
    getCommerceRows(key, { storeId, range: { from, to } }, timeZone, today, JSON.parse(worklist) as WorklistFilters),
);
/** A section's relation as `warehouse.table()` and the dictionary take it, naming any dataset it declares. */
const relationOf = (key: CommerceModule) => {
  const section = modules[key];
  return "dataset" in section ? section.dataset + "." + section.table : section.table;
};
const rowsFor = (
  key: CommerceModule,
  { storeId, range }: ReportFilters,
  timeZone: string,
  today: string,
  worklist: WorklistFilters = NO_WORKLIST_FILTERS,
) => sectionRows(key, storeId, range.from, range.to, timeZone, today, JSON.stringify(worklist));
const descriptions = {
  subscriptions:
    "Watch the current run rate and billing, the selected period's subscription activity, and how signup cohorts retain.",
  inventory: "Find the locations carrying stock and the items that have run out.",
  "customer-service": "Triage the current open queue, then compare ticket arrivals across the selected dates.",
  attribution: "Which channels start and finish orders, and which orders have none.",
  fulfillment:
    "Triage the current Shopify backlog, then review daily observations and shipping times for the selected dates.",
};
const emptyWhenFiltered = {
  fulfillment: "No open orders match these filters.",
  "customer-service": "No open tickets match these filters.",
  inventory: "No eligible stock positions match these filters.",
};
export function CommercePage({ module, params }: { module: keyof typeof sections; params: SearchParams }) {
  const report = modules[module];
  const panels: readonly CommerceModule[] = sections[module];
  const pathname = `/${module}`;
  // The report's own worklist, if it has one, reads its filters from the URL; no other section does.
  const worklist = isWorklist(module) ? module : null;
  const applied = worklist ? parseWorklistFilters(worklist, params) : NO_WORKLIST_FILTERS;
  const filtered = hasWorklistFilters(applied);
  const worklistOf = (key: CommerceModule) => (key === worklist ? applied : NO_WORKLIST_FILTERS);
  const anchors =
    module === "subscriptions"
      ? {
          "mrr-exposure": "Revenue",
          "billing-queue": "Billing",
          subscriptions: "Balances",
          "cancel-reasons": "Cancellations",
          collections: "Collections",
          "subscriber-cohorts": "Retention",
        }
      : module === "inventory"
        ? { inventory: "Stock by item", "stock-cover": "Days of cover", "renewal-stock": "Renewal stock" }
        : module === "attribution"
          ? { journeys: modules.journeys.heading, attribution: ALL_ORDERS_TITLE }
          : undefined;
  return (
    <ReportPage
      title={report.title}
      description={descriptions[module]}
      pathname={pathname}
      params={params}
      agentFilters={
        worklist
          ? Object.fromEntries(
              Object.entries(WORKLIST_PARAMS[worklist])
                .filter(([field]) => field !== "search")
                .map(([field, key]) => [key, applied[field as keyof WorklistFilters]]),
            )
          : undefined
      }
      clientPresentationParams={module === "attribution" ? ["cohort", "focus", "primary", "paths"] : undefined}
      agentOmissions={applied.search ? ["Search text"] : undefined}
      dates={panels.some((key) => Boolean(modules[key].date))}
      sources={panels
        .filter((key, i) => panels.findIndex((k) => relationOf(k) === relationOf(key)) === i)
        .map((key) => ({ relation: relationOf(key), scope: modules[key].heading }))}
      confirmEmpty={({ filters, timeZone, today }) =>
        Promise.all(panels.map((key) => rowsFor(key, filters, timeZone, today, worklistOf(key)))).then(
          (results) => results.every(({ rows }) => !rows.length),
          () => false,
        )
      }
    >
      {({ filters, params: linkParams, timeZone, today, missingSection }) => {
        // Start every section's read now, beside the availability check the body waits on.
        for (const key of panels) rowsFor(key, filters, timeZone, today, worklistOf(key)).catch(() => undefined);
        const scoped = scopeGroups
          .map((group) => ({ ...group, keys: panels.filter((key) => sectionScope(key) === group.scope) }))
          .filter((group) => group.keys.length > 0);
        const groups: { title?: string; caption?: string; keys: readonly CommerceModule[] }[] =
          scoped.length > 1
            ? scoped.map(({ title, caption, keys }) => ({ title, caption: caption(module), keys }))
            : [{ keys: panels }];
        const last = groups.at(-1)?.keys.at(-1);
        return (
          <AnchoredReportBody>
            <div className="grid min-w-0 gap-x-5 gap-y-6 xl:grid-cols-12">
              {module === "attribution" && (
                <div className="xl:col-span-12">
                  <RelatedReports reports={relatedAttributionReports("/attribution", linkParams)} />
                </div>
              )}
              {anchors && module === "attribution" && (
                <JumpLinks
                  report={report.title}
                  className="xl:col-span-12"
                  sections={Object.entries(anchors).map(([id, title]) => ({ id, title }))}
                />
              )}
              {anchors && module !== "attribution" && (
                <nav
                  aria-label={report.title + " report sections"}
                  className="flex flex-wrap items-center gap-2 text-sm xl:col-span-12"
                >
                  <span className="text-muted-foreground">Jump to</span>
                  {Object.entries(anchors).map(([id, title]) => (
                    <a
                      className="rounded-md border bg-card px-3 py-1.5 font-medium hover:bg-accent"
                      key={id}
                      href={"#" + id}
                    >
                      {title}
                    </a>
                  ))}
                </nav>
              )}
              {module === "subscriptions" && (
                <Suspense fallback={null}>
                  <BalancePreview filters={filters} timeZone={timeZone} today={today} />
                </Suspense>
              )}
              {groups.map(({ title, caption, keys }, index) => [
                title && (
                  <div key={title} className={index ? "border-t pt-6 xl:col-span-12" : "xl:col-span-12"}>
                    <SectionHeader title={title} description={caption} />
                  </div>
                ),
                ...keys.map((key) => {
                  const section = modules[key];
                  const list = key === worklist ? worklist : null;
                  const sku = list === "inventory" ? applied.sku : null;
                  const clearHref = list
                    ? withParams(pathname, linkParams, clearWorklistFilters(list)) + "#" + key
                    : undefined;
                  return (
                    <section
                      id={key}
                      key={key}
                      className={
                        key === "ticket-arrivals" || key === "closed-tickets"
                          ? "min-w-0 xl:col-span-6"
                          : "min-w-0 xl:col-span-12"
                      }
                    >
                      {/* Keyed by the filters: Next resets a caught error only on a new pathname, not new search params.
                          The worklist's own filters key the Suspense instead, so its controls above keep focus. */}
                      <SectionBoundary key={JSON.stringify(filters)} heading={section.heading}>
                        {/* A worklist's filters sit in its header, outside the list's region, so an empty result can be refined. */}
                        {list && (
                          <div className="mb-3 space-y-3">
                            <SectionHeader title={section.heading} description={worklistSummary(key)} />
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                              <WorklistControls worklist={list} filters={filters} today={today} applied={applied} />
                            </div>
                            {sku && (
                              <p className="text-sm">
                                Stock for SKU <span className="font-medium">{sku}</span> at every location.{" "}
                                <Link
                                  prefetch={false}
                                  className="underline"
                                  href={withParams(pathname, linkParams, { sku: null }) + "#" + key}
                                >
                                  Show all SKUs
                                </Link>
                              </p>
                            )}
                          </div>
                        )}
                        <Suspense
                          key={JSON.stringify(worklistOf(key))}
                          fallback={
                            key === "journeys" ? (
                              <div className="min-h-screen space-y-6">
                                <LoadingState variant="kpis" label="Loading journey coverage" />
                                <LoadingState variant="table" label="Loading channels" rows={10} />
                              </div>
                            ) : (
                              <LoadingState variant="table" label="Loading report" />
                            )
                          }
                        >
                          <DataRegion
                            load={() => rowsFor(key, filters, timeZone, today, worklistOf(key))}
                            missing={missingSection?.(key, section.heading)}
                            heading={list ? undefined : section.heading}
                            isEmpty={({ rows }) => !rows.length}
                            emptyAction={
                              filtered && clearHref ? { href: clearHref, label: "Clear filters" } : undefined
                            }
                            emptyMessage={
                              list && filtered
                                ? emptyWhenFiltered[list]
                                : {
                                    "subscriber-movement": "No qualifying records for this view.",
                                    "subscriber-cohorts": "No completed cohort months are available.",
                                    "cancel-reasons": "No qualifying records for this view.",
                                    "mrr-exposure": "No current subscription balances with a reported currency.",
                                    collections: "No qualifying records for this view.",
                                    "billing-queue":
                                      "No failed charges from the last 30 days or with a retry ahead, and no charges scheduled in the next 30 days.",
                                    "first-renewal": "No subscribers with a completed 90-day observation window.",
                                    "cohort-value": "No qualifying records for this view.",
                                    "stock-cover": "No matched variants with eligible stock.",
                                    "renewal-stock":
                                      "No eligible subscriptions with a scheduled quantity in the next 30 days.",
                                    "service-quality": "No qualifying records for this view.",
                                    "closed-tickets": "No qualifying records for this view.",
                                    "first-reply": "No customer-initiated tickets in this period.",
                                    journeys: "No valid Online DTC orders for these dates.",
                                    "fulfillment-history":
                                      "No daily observations were recorded for these dates. History starts with the first recorded snapshot.",
                                    "support-history":
                                      "No daily observations were recorded for these dates. History starts with the first recorded snapshot.",
                                    "shipping-speed": "No qualifying records for this view.",
                                    "fulfillment-age": "No Shopify orders are awaiting fulfillment.",
                                    "service-age": "The open ticket queue is clear.",
                                    fulfillment: "No Shopify orders are awaiting fulfillment.",
                                    "customer-service": "The open ticket queue is clear.",
                                    "ticket-arrivals": "No tickets were created during these dates.",
                                    subscriptions: "No subscription balances were published for these dates.",
                                    "subscription-list": "No subscriptions were created during these dates.",
                                    inventory: "No eligible stock positions were returned.",
                                    "inventory-locations": "No locations have eligible stock positions.",
                                    "inventory-totals": "No eligible stock positions were returned.",
                                    attribution: "No orders were found for these dates.",
                                  }[key]
                            }
                            timestamp={timeZone}
                            showSampleTimestamp={key === last}
                          >
                            {({ rows, truncated }) =>
                              key === "journeys" ? (
                                <JourneyBoard views={journeyViews(rows, linkParams)} params={linkParams} />
                              ) : (
                                <CommerceVisuals
                                  ageLinks={
                                    (key === "fulfillment-age" || key === "service-age") && worklist ? (
                                      <nav aria-label="Filter queue by age" className="flex flex-wrap gap-2">
                                        {rows.map(([label, count]) => {
                                          const band = [...AGE_BANDS, AGE_UNKNOWN].find((item) => item.label === label);
                                          return (
                                            band && (
                                              <a
                                                key={band.key}
                                                aria-current={applied.age === band.key ? "true" : undefined}
                                                className="rounded-md border bg-card px-3 py-2 text-sm hover:bg-muted aria-current:bg-muted"
                                                href={
                                                  withParams(pathname, linkParams, { age: band.key }) + "#" + worklist
                                                }
                                              >
                                                {label} · {count}
                                              </a>
                                            )
                                          );
                                        })}
                                      </nav>
                                    ) : undefined
                                  }
                                  section={key}
                                  rows={rows}
                                  range={filters.range}
                                  today={today}
                                >
                                  <CommerceWorklist
                                    section={key}
                                    rows={rows}
                                    truncated={truncated}
                                    header={!list}
                                    filtered={list !== null && filtered}
                                    skuHref={
                                      list === "inventory" || key === "renewal-stock"
                                        ? (value) =>
                                            withParams(pathname, linkParams, {
                                              ...clearWorklistFilters("inventory"),
                                              sku: value,
                                            }) + "#inventory"
                                        : undefined
                                    }
                                  />
                                </CommerceVisuals>
                              )
                            }
                          </DataRegion>
                        </Suspense>
                      </SectionBoundary>
                    </section>
                  );
                }),
              ])}
            </div>
          </AnchoredReportBody>
        );
      }}
    </ReportPage>
  );
}

// Read the same cached section as the full movement chart. Its boundary owns any error.
async function BalancePreview({
  filters,
  timeZone,
  today,
}: {
  filters: ReportFilters;
  timeZone: string;
  today: string;
}) {
  const result = await rowsFor("subscriptions", filters, timeZone, today).catch(() => null);
  if (!result?.rows.length) return null;
  const { opening, closing, missing, starts, active, passive, other } = balanceChanges(
    result.rows,
    filters.range,
    today,
  );
  const through = result.rows[0]?.[0];
  if (!through || opening === null || closing === null || missing) return null;
  const change = closing - opening;
  return (
    <section
      aria-label="Subscription balance"
      className="grid gap-5 rounded-xl border bg-card p-5 shadow-card lg:grid-cols-[2fr_3fr] xl:col-span-12"
    >
      <a href="#subscriptions" className="flex min-w-0 flex-col justify-center gap-2">
        <span className="text-sm text-muted-foreground">
          Active subscriptions · {formatDateRange({ from: filters.range.from, to: through })}
        </span>
        <span className="block text-2xl font-semibold tracking-tight wrap-anywhere tabular-nums">
          {formatCount(opening)} → {formatCount(closing)} ({change > 0n ? "+" : ""}
          {formatCount(change)})
        </span>
        <span className="text-sm font-medium text-primary underline underline-offset-4">
          Review starts, endings and other changes
        </span>
      </a>
      {starts !== null && active !== null && passive !== null && other !== null && (
        <ChangeBridge
          totalLabel="Net active change"
          format={formatCount}
          items={[
            { label: "Starts", value: starts },
            { label: "Active cancellations", value: -active },
            { label: "Passive endings", value: -passive },
            { label: "Other balance changes", value: other },
          ]}
        />
      )}
    </section>
  );
}
