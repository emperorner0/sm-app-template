import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { AnchoredReportBody } from "@/components/patterns/anchored-report-body";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { JumpLinks } from "@/components/patterns/jump-links";
import { RelatedReports } from "@/components/patterns/related-reports";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SectionHeader } from "@/components/patterns/section-header";
import { SelectFilter } from "@/components/patterns/select-filter";
import { relatedAttributionReports } from "@/lib/attribution-reports";
import { reportLink, withParams, type SearchParams } from "@/lib/filters";
import { adPlatformKey } from "@/lib/ad-platforms";
import { formatMoneyIn } from "@/lib/format";
import Link from "next/link";
import { shareableScope, scopeParams } from "@/lib/attribution-scope";
import { ScopeControls } from "./scope-controls";
import { Comparison } from "./evidence-view";
import { getComparison, getAds, getCredit, getDays, getDepth, mtaOptions } from "./queries";
import {
  AD_ATTRIBUTION_RELATION,
  JOURNEYS_RELATION,
  MIN_VALUE_CHOICES,
  MTA_DIMENSIONS,
  MTA_LOOKBACK_DAYS,
  stillMaturing,
} from "./rows";
import { emptyAction, widerDates } from "./health-summary";
import { AdsView, DaysView, ModelView } from "./sections";

export const metadata: Metadata = { title: "Multi-touch attribution" };

const PATHNAME = "/multi-touch-attribution";
const HEADINGS = {
  "mta-model": "Credit by model",
  "mta-ads": "Ad creatives",
  "mta-days": "Days to conversion",
} as const;
type SectionKey = keyof typeof HEADINGS;
/** Breakdowns whose touches must match an ID the ad platforms report, so untagged and mistagged clicks earn none. */
const ID_NAMED: ReadonlySet<string> = new Set(["campaign", "ad_group", "ad"]);
/** Each section's loading shape, so the page does not jump when it arrives. */
const LOADING: Record<SectionKey, "kpis" | "chart" | "table"> = {
  "mta-model": "chart",
  "mta-ads": "kpis",
  "mta-days": "table",
};

export default async function MultiTouchAttributionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const options = mtaOptions(params);
  const scope = options;
  const context = shareableScope(scope);
  const compare = params.view === "compare";
  const dimension = MTA_DIMENSIONS.find((item) => item.value === options.dimension) ?? MTA_DIMENSIONS[0];
  return (
    <ReportPage
      dataStatusAfterControls
      sources={[
        {
          relation: "obt_orders",
          scope:
            "Valid Online DTC orders by processed date, selected order attributes and net revenue. Renewals are excluded by default.",
        },
        ...(compare
          ? [
              {
                relation: "fct_order_attribution_signals",
                scope: "One priority-1 winner per order. Missing and ambiguous winners are shown separately.",
              },
            ]
          : [
              {
                relation: AD_ATTRIBUTION_RELATION,
                scope: "Ad-level, non-brand rows by the date of the credited touch.",
              },
            ]),
        {
          relation: JOURNEYS_RELATION,
          scope:
            "Tracked purchases and their touches by purchase date. Model sections keep journeys the selected dimension can attribute.",
        },
      ]}
      title="Multi-touch attribution"
      description="How each attribution model credits your marketing."
      pathname={PATHNAME}
      params={params}
      clientPresentationParams={compare ? ["group"] : undefined}
      agentOmissions={context.omissions}
      agentFilters={{
        ...context.filters,
        renewals: scope.renewals,
        ...(compare ? { view: "compare" } : { dimension: options.dimension, min_values: String(options.minValues) }),
      }}
    >
      {({ filters, params: applied, timeZone, today, currency, dataStatus, missingSection }) => {
        const money = formatMoneyIn(currency);
        const model = { ...filters, ...options };
        const name = dimension.label.toLowerCase();
        // The way out of a section the minimum emptied.
        const anyValues =
          options.minValues > 1
            ? {
                href: withParams(PATHNAME, applied, { min: null }),
                label: `Show purchases with any number of ${dimension.many}`,
              }
            : undefined;
        const wayOut = anyValues ?? emptyAction(PATHNAME, applied);
        const emptied = `No purchases in this selection can be attributed by ${name}${options.minValues > 1 ? ` with at least ${options.minValues} ${dimension.many} involved` : ""}.`;
        const titles: Record<SectionKey, string> = { ...HEADINGS, "mta-model": `${HEADINGS["mta-model"]}: ${name}` };
        const section = (key: SectionKey, load: React.ReactNode, header?: React.ReactNode) => (
          <section id={key} className="flex flex-col gap-3">
            {header}
            <SectionBoundary
              key={JSON.stringify(key === "mta-ads" ? filters : model)}
              heading={header ? undefined : HEADINGS[key]}
            >
              <Suspense
                fallback={<LoadingState variant={LOADING[key]} label={`Loading ${HEADINGS[key].toLowerCase()}`} />}
              >
                {load}
              </Suspense>
            </SectionBoundary>
          </section>
        );
        return (
          <AnchoredReportBody>
            <RelatedReports reports={relatedAttributionReports(PATHNAME, applied, options.dimension)} />
            <nav className="inline-flex gap-4 text-sm font-medium" aria-label="Attribution analysis">
              {[
                ["models", "Credit by model"],
                ["compare", "Compare order sources"],
              ].map(([key, label]) => (
                <Link
                  key={key}
                  className="border-b-2 border-transparent py-1.5 aria-current:border-primary aria-current:text-primary"
                  scroll={false}
                  prefetch={false}
                  aria-current={compare === (key === "compare") ? "true" : undefined}
                  href={withParams(PATHNAME, applied, { view: key === "compare" ? "compare" : null, group: null })}
                >
                  {label}
                </Link>
              ))}
            </nav>
            <ScopeControls scope={scope} untagged />
            {compare ? (
              <SectionBoundary heading="Compare order sources" key={JSON.stringify([filters, scope])}>
                <Suspense fallback={<LoadingState variant="table" label="Comparing orders" />}>
                  <DataRegion
                    timestamp={timeZone}
                    showSampleTimestamp={false}
                    missing={missingSection?.("mta-compare", "Compare order sources")}
                    load={() => getComparison({ ...filters, ...scope })}
                    isEmpty={(rows) => rows.length === 0}
                    emptyMessage="No valid Online DTC orders match these dates and filters."
                    emptyAction={emptyAction(PATHNAME, applied)}
                  >
                    {(rows) => <Comparison rows={rows} params={applied} money={money} />}
                  </DataRegion>
                </Suspense>
              </SectionBoundary>
            ) : (
              <>
                <JumpLinks
                  report="Multi-touch attribution"
                  sections={Object.entries(titles).map(([id, title]) => ({ id, title }))}
                />
                {dataStatus}
                {section(
                  "mta-model",
                  <DataRegion
                    timestamp={timeZone}
                    showSampleTimestamp={false}
                    missing={missingSection?.("mta-model", HEADINGS["mta-model"])}
                    load={() => Promise.all([getDepth(model), getCredit(model)])}
                    isEmpty={([depth]) => depth.length === 0}
                    emptyMessage={emptied}
                    emptyAction={wayOut}
                  >
                    {([depth, credit]) => (
                      <ModelView
                        dimension={dimension}
                        depth={depth}
                        credit={credit}
                        money={money}
                        currency={currency}
                      />
                    )}
                  </DataRegion>,
                  // Outside the region, so its controls stay when a choice empties it. They change this section and days to conversion.
                  <div className="flex flex-col gap-2">
                    <nav aria-label="Break down by" className="flex flex-wrap items-center gap-1">
                      <span className="mr-2 text-sm font-medium text-muted-foreground">Break down by</span>
                      {MTA_DIMENSIONS.map((item) => (
                        <Link
                          key={item.value}
                          scroll={false}
                          prefetch={false}
                          aria-current={item.value === options.dimension ? "true" : undefined}
                          className="rounded-md px-2.5 py-1.5 text-sm hover:bg-muted aria-current:bg-primary aria-current:text-primary-foreground"
                          href={withParams(PATHNAME, applied, { dimension: item.value })}
                        >
                          {item.value === "ad" ? "Ad creative" : item.label}
                        </Link>
                      ))}
                    </nav>
                    <SectionHeader
                      title={titles["mta-model"]}
                      description={`Eligible ${name} touches within ${MTA_LOOKBACK_DAYS} days before purchase. The minimum also applies to days to conversion.${ID_NAMED.has(dimension.value) ? ` A touch counts when its ${name} is one your ad platforms report.` : ""}`}
                      actions={
                        <SelectFilter
                          inline
                          name="min"
                          label={`${dimension.short} involved`}
                          value={String(options.minValues)}
                          options={MIN_VALUE_CHOICES.map((value) => ({
                            value,
                            label: value === "1" ? "Any (1 or more)" : `${value} or more`,
                          }))}
                        />
                      }
                    />
                  </div>,
                )}
                {section(
                  "mta-ads",
                  <DataRegion
                    timestamp={timeZone}
                    heading={HEADINGS["mta-ads"]}
                    missing={missingSection?.("mta-ads", HEADINGS["mta-ads"])}
                    load={() => getAds(filters)}
                    isEmpty={(data) => data.rows.length === 0 && !data.unmatched}
                    emptyMessage="No Online DTC ad activity outside brand campaigns for these dates."
                    emptyAction={widerDates(PATHNAME, applied)}
                  >
                    {(data) => (
                      <AdsView
                        heading={HEADINGS["mta-ads"]}
                        data={data}
                        money={money}
                        assetsHref={(platform, adId) =>
                          reportLink("/creatives", applied, {
                            view: "assets",
                            ad: adId,
                            ...(platform ? { channel: adPlatformKey(platform) } : {}),
                            back: "mta",
                            ...scopeParams(scope),
                            dimension: options.dimension,
                            min: String(options.minValues),
                          })
                        }
                        maturing={stillMaturing(filters.range.to, today)}
                      />
                    )}
                  </DataRegion>,
                )}
                {section(
                  "mta-days",
                  <DataRegion
                    timestamp={timeZone}
                    showSampleTimestamp={false}
                    heading={HEADINGS["mta-days"]}
                    missing={missingSection?.("mta-days", HEADINGS["mta-days"])}
                    load={() => getDays(model)}
                    isEmpty={(rows) => rows.length === 0}
                    emptyMessage={emptied}
                    emptyAction={wayOut}
                  >
                    {(rows) => (
                      <DaysView heading={HEADINGS["mta-days"]} dimension={dimension} rows={rows} money={money} />
                    )}
                  </DataRegion>,
                )}
              </>
            )}
          </AnchoredReportBody>
        );
      }}
    </ReportPage>
  );
}
