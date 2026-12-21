import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { DataRegion, type RegionMissing } from "@/components/patterns/data-region";
import { EmptyState, LoadingState } from "@/components/patterns/data-states";
import { AnchoredReportBody } from "@/components/patterns/anchored-report-body";
import { JumpLinks } from "@/components/patterns/jump-links";
import { RelatedReports } from "@/components/patterns/related-reports";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SectionHeader } from "@/components/patterns/section-header";
import { planRanges, slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { relatedAttributionReports } from "@/lib/attribution-reports";
import { parseChoice, reportLink, withParams, type SearchParams } from "@/lib/filters";
import { formatCount, formatMoneyIn } from "@/lib/format";
import { orderScope, scopeParams, shareableScope } from "@/lib/attribution-scope";
import { ScopeControls } from "./scope-controls";
import { NEXT_STEP } from "./evidence";
import { EvidenceTable } from "./evidence-view";
import { getExamples, getHealth, getHealthTags, getSpend, type HealthFilters } from "./queries";
import { AD_ATTRIBUTION_RELATION, JOURNEYS_RELATION, MTA_DIMENSIONS } from "./rows";
import { UNCREDITED_REASONS, ORDERS_RELATION, type Health } from "./health-rows";
import {
  HealthCoverage,
  HealthHeadline,
  HealthReasons,
  HealthSources,
  ReasonTags,
  HealthSpend,
  HealthTrend,
  LeftOutRenewals,
} from "./health-sections";
import { emptyAction, leftOutRenewals, splitHealth, supportRequest, widerDates } from "./health-summary";

export const metadata: Metadata = { title: "Attribution health" };

const PATHNAME = "/attribution-health";
const HEADINGS = {
  trend: "Tracked orders by day",
  coverage: "What attribution can credit",
  reasons: "Why orders cannot be credited to a channel",
  sources: "Tracking sources",
  "health-spend": "Ad spend attribution can see",
} as const;

type Money = ReturnType<typeof formatMoneyIn>;
type Context = {
  params: SearchParams;
  filters: HealthFilters;
  plan: ComparisonPlan | undefined;
  money: Money;
  creditHref: (dimension: string) => string;
  /** The breakdown Multi-touch attribution was showing when the viewer came from it. */
  selected: string | undefined;
};

/** The tags behind the tagged reasons and the support request; its own boundary keeps the reasons up if it fails. */
async function ReasonTagsRegion({ filters, money }: { filters: HealthFilters; money: Money }) {
  const tags = await getHealthTags(filters);
  const context = shareableScope(filters);
  const request = supportRequest(tags, {
    extra: Object.entries(context.filters)
      .filter(([k]) => k !== "renewals")
      .map(([k, v]) => k + " = " + v)
      .concat(context.omissions)
      .join(", "),
    money,
    store: filters.storeId,
    from: filters.range.from,
    to: filters.range.to,
    renewals: filters.renewals,
  });
  return <ReasonTags tags={tags} request={request} money={money} />;
}

/** Every journeys section, each in its own boundary so one failure stays in its section. */
function JourneySections({
  timeZone,
  rows,
  params,
  filters,
  plan,
  money,
  creditHref,
  selected,
}: Context & { rows: Health[]; timeZone: string }) {
  const parts = splitHealth(rows);
  if (!parts) return null;
  const changes = plan ? slotChanges(plan, parts.total) : null;
  const reason = UNCREDITED_REASONS.find((item) => item.value === params.reason);
  const tagged = parts.total.unmatched_tags + parts.total.excluded_channel > 0n;
  return (
    <>
      <HealthHeadline total={parts.total} plan={plan} changes={changes} money={money} />
      <LeftOutRenewals
        count={leftOutRenewals(rows, filters.renewals)}
        href={withParams(PATHNAME, params, { renewals: "include" })}
      />
      <JumpLinks
        report="Attribution health"
        sections={Object.entries(HEADINGS).map(([id, title]) => ({ id, title }))}
      />
      <section id="trend">
        <SectionBoundary heading={HEADINGS.trend}>
          <HealthTrend parts={parts} range={filters.range} />
        </SectionBoundary>
      </section>
      <section id="coverage">
        <SectionBoundary heading={HEADINGS.coverage}>
          <HealthCoverage total={parts.total} money={money} creditHref={creditHref} selected={selected} />
        </SectionBoundary>
      </section>
      <section id="reasons">
        <SectionBoundary heading={HEADINGS.reasons}>
          <HealthReasons
            total={parts.total}
            money={money}
            reasonHref={(key) => withParams(PATHNAME, params, { reason: key }) + "#reason-detail"}
          >
            {reason && (
              <div id="reason-detail" className="flex scroll-mt-20 flex-col gap-2">
                <h3 className="font-medium">
                  {reason.label} · {formatCount(parts.total[reason.value])}{" "}
                  {parts.total[reason.value] === 1n ? "order" : "orders"}
                </h3>
                <p className="text-sm">{NEXT_STEP[reason.value]}</p>
                <SectionBoundary key={reason.value} heading="Affected orders">
                  <Suspense fallback={<LoadingState variant="table" label="Loading affected orders" />}>
                    <DataRegion
                      timestamp={timeZone}
                      showSampleTimestamp={false}
                      load={() => getExamples(filters, reason.value)}
                      isEmpty={(rows) => rows.length === 0}
                      emptyMessage="No matching orders under these filters."
                    >
                      {(rows) => <EvidenceTable params={params} rows={rows} money={money} />}
                    </DataRegion>
                  </Suspense>
                </SectionBoundary>
              </div>
            )}
            {tagged && (
              <SectionBoundary heading="Tags behind these reasons">
                <Suspense fallback={<LoadingState variant="table" label="Loading tags" />}>
                  <ReasonTagsRegion filters={filters} money={money} />
                </Suspense>
              </SectionBoundary>
            )}
          </HealthReasons>
        </SectionBoundary>
      </section>
      <section id="sources">
        <SectionBoundary heading={HEADINGS.sources}>
          <HealthSources parts={parts} money={money} />
        </SectionBoundary>
      </section>
    </>
  );
}

type Region = Context & {
  timeZone: string;
  missing: Promise<RegionMissing | null> | undefined;
};

/** The journeys sections: one query, keyed by the dates and both comparison periods it reads. */
function HealthRegion({ filters, plan, timeZone, missing, ...rest }: Region) {
  const emptyMessage =
    filters.renewals === "exclude"
      ? "No valid Online DTC orders match these filters with renewals excluded."
      : "No valid Online DTC orders match these dates and filters.";
  return (
    <section id="health" className="flex flex-col gap-6">
      <SectionBoundary key={JSON.stringify([filters, plan?.slots[0].mode, plan?.slots[1].mode])}>
        <Suspense fallback={<LoadingState variant="kpis" label="Loading attribution health" />}>
          <DataRegion
            timestamp={timeZone}
            showSampleTimestamp={false}
            missing={missing}
            load={() => getHealth(filters, planRanges(plan))}
            // With no orders but renewals left out, the way out is to add them back, which only the rows can say.
            isEmpty={(rows) => splitHealth(rows) === null && leftOutRenewals(rows, filters.renewals) === 0n}
            emptyMessage={emptyMessage}
            emptyAction={emptyAction(PATHNAME, rest.params)}
          >
            {(rows) =>
              splitHealth(rows) === null ? (
                <EmptyState message={emptyMessage} action={emptyAction(PATHNAME, rest.params, rows)} />
              ) : (
                <JourneySections timeZone={timeZone} rows={rows} filters={filters} plan={plan} {...rest} />
              )
            }
          </DataRegion>
        </Suspense>
      </SectionBoundary>
    </section>
  );
}

/** Ad spend, gated on the ad table on its own, so a store without it still gets the rest. */
function SpendRegion({ params, filters, money, timeZone, missing }: Region) {
  return (
    <section id="health-spend" className="flex flex-col gap-3">
      <SectionHeader
        title={HEADINGS["health-spend"]}
        description="Online DTC ad spend by the level it is reported at. Order filters do not apply."
      />
      <SectionBoundary key={JSON.stringify({ storeId: filters.storeId, range: filters.range })}>
        <Suspense fallback={<LoadingState variant="table" label="Loading ad spend" />}>
          <DataRegion
            timestamp={timeZone}
            missing={missing}
            load={() => getSpend(filters)}
            isEmpty={(rows) => rows.length === 0}
            emptyMessage="No Online DTC ad spend in these dates."
            emptyAction={widerDates(PATHNAME, params)}
          >
            {(rows) => <HealthSpend rows={rows} money={money} />}
          </DataRegion>
        </Suspense>
      </SectionBoundary>
    </section>
  );
}

/** Whether attribution can work with what was tracked: coverage, its trend, why purchases miss credit, and ad spend. */
export default async function AttributionHealthPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  // Only a link from Multi-touch attribution names a breakdown; the page itself has no such control.
  const scope = orderScope(params);
  const { renewals } = scope;
  const context = shareableScope(scope);
  const selected =
    parseChoice<string>(
      params,
      "dimension",
      MTA_DIMENSIONS.map((item) => item.value),
      "",
    ) || undefined;
  return (
    <ReportPage
      comparisons
      sources={[
        {
          relation: ORDERS_RELATION,
          scope:
            "Valid Online DTC orders by processed date, their net revenue, and which are subscription renewals (left out unless included).",
        },
        {
          relation: JOURNEYS_RELATION,
          scope: "Each order's tracked purchase journey and its touches, the reasons and tags, by purchase date.",
        },
        { relation: AD_ATTRIBUTION_RELATION, scope: "Online DTC ad spend and credit by date." },
      ]}
      title="Attribution health"
      description="How much of what you track attribution can credit."
      pathname={PATHNAME}
      params={params}
      agentFilters={{ ...context.filters, renewals, dimension: selected ?? null }}
      agentOmissions={context.omissions}
    >
      {({ filters: report, plan, params: applied, timeZone, currency, missingSection }) => {
        const filters: HealthFilters = { ...report, ...scope };
        const region = {
          params: applied,
          filters,
          plan,
          timeZone,
          money: formatMoneyIn(currency),
          creditHref: (dimension: string) =>
            reportLink("/multi-touch-attribution", applied, { ...scopeParams(scope), dimension }),
          selected,
        };
        return (
          <AnchoredReportBody>
            <RelatedReports reports={relatedAttributionReports(PATHNAME, applied, selected)} />
            <ScopeControls scope={scope} />
            <HealthRegion {...region} missing={missingSection?.("health", "Attribution health")} />
            <SpendRegion {...region} missing={missingSection?.("health-spend", HEADINGS["health-spend"])} />
          </AnchoredReportBody>
        );
      }}
    </ReportPage>
  );
}
