import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { DataRegion, type RegionMissing } from "@/components/patterns/data-region";
import { EmptyState, LoadingState } from "@/components/patterns/data-states";
import { RelatedReports } from "@/components/patterns/related-reports";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SectionHeader } from "@/components/patterns/section-header";
import { planRanges, slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { relatedAttributionReports } from "@/lib/attribution-reports";
import { parseChoice, reportLink, withParams, type SearchParams } from "@/lib/filters";
import { formatMoneyIn } from "@/lib/format";
import { getHealth, getHealthTags, getSpend, type HealthFilters } from "./queries";
import { AD_ATTRIBUTION_RELATION, JOURNEYS_RELATION, MTA_DIMENSIONS } from "./rows";
import { DEFAULT_RENEWALS, ORDERS_RELATION, RENEWAL_CHOICES, type Health, type RenewalChoice } from "./health-rows";
import {
  HealthCoverage,
  HealthHeadline,
  HealthReasons,
  HealthSources,
  ReasonTags,
  HealthSpend,
  HealthSummary,
  HealthTrend,
} from "./health-sections";
import { emptyAction, leftOutRenewals, splitHealth, supportRequest, widerDates } from "./health-summary";

export const metadata: Metadata = { title: "Attribution health" };

const PATHNAME = "/attribution-health";
const HEADINGS = {
  trend: "Tracked orders by day",
  coverage: "What attribution can credit",
  reasons: "Why orders cannot be credited to a channel",
  sources: "Tracking sources",
  spend: "Ad spend attribution can see",
} as const;

type Money = ReturnType<typeof formatMoneyIn>;
type Context = {
  filters: HealthFilters;
  plan: ComparisonPlan | undefined;
  money: Money;
  creditHref: (dimension: string) => string;
  /** The breakdown Multi-touch attribution was showing when the viewer came from it. */
  selected: string | undefined;
  /** This page with renewals excluded or included, everything else kept. */
  renewalsHref: (choice: RenewalChoice) => string;
};

/** The tags behind the tagged reasons and the support request; its own boundary keeps the reasons up if it fails. */
async function ReasonTagsRegion({ filters, money }: { filters: HealthFilters; money: Money }) {
  const tags = await getHealthTags(filters);
  const request = supportRequest(tags, {
    store: filters.storeId,
    from: filters.range.from,
    to: filters.range.to,
    renewals: filters.renewals,
  });
  return <ReasonTags tags={tags} request={request} money={money} />;
}

/** Every journeys section, each in its own boundary so one failure stays in its section. */
function JourneySections({
  rows,
  filters,
  plan,
  money,
  creditHref,
  selected,
  renewalsHref,
}: Context & { rows: Health[] }) {
  const parts = splitHealth(rows);
  if (!parts) return null;
  const changes = plan ? slotChanges(plan, parts.total) : null;
  const tagged = parts.total.unmatched_tags + parts.total.excluded_channel > 0n;
  return (
    <>
      <HealthSummary total={parts.total} renewals={filters.renewals} renewalsHref={renewalsHref} />
      <HealthHeadline total={parts.total} plan={plan} changes={changes} money={money} />
      <SectionBoundary heading={HEADINGS.trend}>
        <HealthTrend parts={parts} range={filters.range} />
      </SectionBoundary>
      <SectionBoundary heading={HEADINGS.coverage}>
        <HealthCoverage total={parts.total} money={money} creditHref={creditHref} selected={selected} />
      </SectionBoundary>
      <SectionBoundary heading={HEADINGS.reasons}>
        <HealthReasons total={parts.total} money={money}>
          {tagged && (
            <SectionBoundary heading="Tags behind these reasons">
              <Suspense fallback={<LoadingState variant="table" label="Loading tags" />}>
                <ReasonTagsRegion filters={filters} money={money} />
              </Suspense>
            </SectionBoundary>
          )}
        </HealthReasons>
      </SectionBoundary>
      <SectionBoundary heading={HEADINGS.sources}>
        <HealthSources parts={parts} money={money} />
      </SectionBoundary>
    </>
  );
}

type Region = Context & {
  timeZone: string;
  missing: Promise<RegionMissing | null> | undefined;
  wider: ReturnType<typeof widerDates>;
  /** The way out of an empty selection, which can depend on the renewals it left out. */
  empty: (rows: readonly Health[]) => ReturnType<typeof emptyAction>;
};

/** The journeys sections: one query, keyed by the dates and both comparison periods it reads. */
function HealthRegion({ filters, plan, timeZone, missing, empty, ...rest }: Region) {
  const emptyMessage =
    filters.renewals === "exclude"
      ? "No valid Online DTC orders other than subscription renewals in these dates."
      : "No valid Online DTC orders in these dates.";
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
            emptyAction={rest.wider}
          >
            {(rows) =>
              splitHealth(rows) === null ? (
                <EmptyState message={emptyMessage} action={empty(rows)} />
              ) : (
                <JourneySections rows={rows} filters={filters} plan={plan} {...rest} />
              )
            }
          </DataRegion>
        </Suspense>
      </SectionBoundary>
    </section>
  );
}

/** Ad spend, gated on the ad table on its own, so a store without it still gets the rest. */
function SpendRegion({ filters, money, timeZone, missing, wider }: Region) {
  return (
    <section id="health-spend" className="flex flex-col gap-3">
      <SectionHeader title={HEADINGS.spend} description="Online DTC ad spend by the level it is reported at." />
      <SectionBoundary key={JSON.stringify({ storeId: filters.storeId, range: filters.range })}>
        <Suspense fallback={<LoadingState variant="table" label="Loading ad spend" />}>
          <DataRegion
            timestamp={timeZone}
            missing={missing}
            load={() => getSpend(filters)}
            isEmpty={(rows) => rows.length === 0}
            emptyMessage="No Online DTC ad spend in these dates."
            emptyAction={wider}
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
  const renewals = parseChoice<RenewalChoice>(params, "renewals", RENEWAL_CHOICES, DEFAULT_RENEWALS);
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
      agentFilters={selected ? { dimension: selected, renewals } : { renewals }}
    >
      {({ filters: report, plan, params: applied, timeZone, currency, missingSection }) => {
        const filters: HealthFilters = { ...report, renewals };
        const region = {
          filters,
          plan,
          timeZone,
          money: formatMoneyIn(currency),
          creditHref: (dimension: string) => reportLink("/multi-touch-attribution", applied, { dimension }),
          selected,
          wider: widerDates(PATHNAME, applied),
          empty: (rows: readonly Health[]) => emptyAction(PATHNAME, applied, renewals, rows),
          renewalsHref: (choice: RenewalChoice) =>
            withParams(PATHNAME, applied, { renewals: choice === DEFAULT_RENEWALS ? null : choice }),
        };
        return (
          <>
            <RelatedReports reports={relatedAttributionReports(PATHNAME, applied, selected)} />
            <HealthRegion {...region} missing={missingSection?.("health", "Attribution health")} />
            <SpendRegion {...region} missing={missingSection?.("health-spend", HEADINGS.spend)} />
          </>
        );
      }}
    </ReportPage>
  );
}
