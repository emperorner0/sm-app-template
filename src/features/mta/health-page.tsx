import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { DataRegion, type RegionMissing } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { RelatedReports } from "@/components/patterns/related-reports";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SectionHeader } from "@/components/patterns/section-header";
import { planRanges, slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { relatedAttributionReports } from "@/lib/attribution-reports";
import { parseChoice, reportLink, type ReportFilters, type SearchParams } from "@/lib/filters";
import { formatMoneyIn } from "@/lib/format";
import { getHealth, getSpend } from "./queries";
import { AD_ATTRIBUTION_RELATION, JOURNEYS_RELATION, MTA_DIMENSIONS } from "./rows";
import { ORDERS_RELATION, type Health } from "./health-rows";
import {
  HealthCoverage,
  HealthHeadline,
  HealthReasons,
  HealthSources,
  HealthSpend,
  HealthTrend,
} from "./health-sections";
import { splitHealth, widerDates } from "./health-summary";

export const metadata: Metadata = { title: "Attribution health" };

const PATHNAME = "/attribution-health";
const HEADINGS = {
  trend: "Tracked purchases by day",
  coverage: "What attribution can credit",
  reasons: "Why purchases cannot be credited to a channel",
  sources: "Tracking sources",
  spend: "Ad spend attribution can see",
} as const;

type Money = ReturnType<typeof formatMoneyIn>;
type Context = {
  filters: ReportFilters;
  plan: ComparisonPlan | undefined;
  money: Money;
  creditHref: (dimension: string) => string;
  /** The breakdown Multi-touch attribution was showing when the viewer came from it. */
  selected: string | undefined;
};

/** Every journeys section, each in its own boundary so one failure stays in its section. */
function JourneySections({ rows, filters, plan, money, creditHref, selected }: Context & { rows: Health[] }) {
  const parts = splitHealth(rows);
  if (!parts) return null;
  const changes = plan ? slotChanges(plan, parts.total) : null;
  return (
    <>
      <HealthHeadline total={parts.total} plan={plan} changes={changes} money={money} />
      <SectionBoundary heading={HEADINGS.trend}>
        <HealthTrend parts={parts} range={filters.range} />
      </SectionBoundary>
      <SectionBoundary heading={HEADINGS.coverage}>
        <HealthCoverage total={parts.total} money={money} creditHref={creditHref} selected={selected} />
      </SectionBoundary>
      <SectionBoundary heading={HEADINGS.reasons}>
        <HealthReasons total={parts.total} />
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
};

/** The journeys sections: one query, keyed by the dates and both comparison periods it reads. */
function HealthRegion({ filters, plan, timeZone, missing, wider, ...rest }: Region) {
  return (
    <section id="health" className="flex flex-col gap-6">
      <SectionBoundary key={JSON.stringify([filters, plan?.slots[0].mode, plan?.slots[1].mode])}>
        <Suspense fallback={<LoadingState variant="kpis" label="Loading attribution health" />}>
          <DataRegion
            timestamp={timeZone}
            showSampleTimestamp={false}
            missing={missing}
            load={() => getHealth(filters, planRanges(plan))}
            isEmpty={(rows) => splitHealth(rows) === null}
            emptyMessage="No tracked purchases for these dates."
            emptyAction={wider}
          >
            {(rows) => <JourneySections rows={rows} filters={filters} plan={plan} {...rest} />}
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
      <SectionBoundary key={JSON.stringify(filters)}>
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
        { relation: JOURNEYS_RELATION, scope: "Tracked purchases and their touches by purchase date." },
        { relation: ORDERS_RELATION, scope: "Valid Online DTC orders by processed date." },
        { relation: AD_ATTRIBUTION_RELATION, scope: "Online DTC ad spend and credit by date." },
      ]}
      title="Attribution health"
      description="How much of what you track attribution can credit."
      pathname={PATHNAME}
      params={params}
      agentFilters={selected ? { dimension: selected } : {}}
    >
      {({ filters, plan, params: applied, timeZone, currency, missingSection }) => {
        const region = {
          filters,
          plan,
          timeZone,
          money: formatMoneyIn(currency),
          creditHref: (dimension: string) => reportLink("/multi-touch-attribution", applied, { dimension }),
          selected,
          wider: widerDates(PATHNAME, applied),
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
