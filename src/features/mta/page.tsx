import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { ReportControls } from "@/components/shell/report-controls";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SelectFilter } from "@/components/patterns/select-filter";
import type { SearchParams } from "@/lib/filters";
import { formatMoneyIn } from "@/lib/format";
import { getAds, getCredit, getDays, getDepth, getHealth, mtaOptions } from "./queries";
import { AD_ATTRIBUTION_RELATION, JOURNEYS_RELATION, MIN_VALUE_CHOICES, MTA_DIMENSIONS } from "./rows";
import { AdsView, DaysView, HealthView, ModelView } from "./sections";

export const metadata: Metadata = { title: "Multi-touch attribution" };

const HEADINGS = {
  "mta-health": "Attribution health",
  "mta-model": "Credit by model",
  "mta-days": "Days to conversion",
  "mta-ads": "Ad creatives",
} as const;

export default async function MultiTouchAttributionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const options = mtaOptions(params);
  const dimension = MTA_DIMENSIONS.find((item) => item.value === options.dimension) ?? MTA_DIMENSIONS[0];
  return (
    <ReportPage
      dataStatusAfterControls
      sources={[
        {
          relation: JOURNEYS_RELATION,
          scope:
            "Tracked purchases and their touches by purchase date. Model sections keep journeys the selected dimension can attribute.",
        },
        {
          relation: AD_ATTRIBUTION_RELATION,
          scope: "Ad-level, non-brand rows by the date of the credited touch.",
        },
      ]}
      title="Multi-touch attribution"
      description="How first-touch, linear and last-touch models credit your marketing for tracked purchases."
      pathname="/multi-touch-attribution"
      params={params}
      agentFilters={{ dimension: options.dimension, min_values: String(options.minValues) }}
    >
      {({ filters, timeZone, currency, dataStatus, missingSection }) => {
        const money = formatMoneyIn(currency);
        const model = { ...filters, ...options };
        const section = (key: keyof typeof HEADINGS, load: React.ReactNode) => (
          <section id={key} className="flex flex-col gap-3">
            <SectionBoundary
              key={JSON.stringify(key === "mta-health" || key === "mta-ads" ? filters : model)}
              heading={HEADINGS[key]}
            >
              <Suspense fallback={<LoadingState variant="table" label={`Loading ${HEADINGS[key].toLowerCase()}`} />}>
                {load}
              </Suspense>
            </SectionBoundary>
          </section>
        );
        return (
          <>
            <ReportControls
              summary={[
                dimension.label,
                options.minValues > 1 ? `At least ${options.minValues} distinct values` : null,
              ]}
            >
              <SelectFilter
                name="dimension"
                label="Model dimension"
                value={options.dimension}
                options={MTA_DIMENSIONS.map(({ value, label }) => ({ value, label }))}
              />
              <SelectFilter
                name="min"
                label="Minimum distinct values"
                value={String(options.minValues)}
                options={MIN_VALUE_CHOICES.map((value) => ({
                  value,
                  label: value === "1" ? "Any (1 or more)" : `${value} or more`,
                }))}
              />
            </ReportControls>
            {dataStatus}
            {section(
              "mta-health",
              <DataRegion
                timestamp={timeZone}
                heading={HEADINGS["mta-health"]}
                missing={missingSection?.("mta-health", HEADINGS["mta-health"])}
                load={() => getHealth(filters)}
                isEmpty={(rows) => rows.length === 0}
                emptyMessage="No tracked purchases for these dates."
              >
                {(rows) => <HealthView heading={HEADINGS["mta-health"]} rows={rows} money={money} />}
              </DataRegion>,
            )}
            {section(
              "mta-model",
              <DataRegion
                timestamp={timeZone}
                heading={HEADINGS["mta-model"]}
                missing={missingSection?.("mta-model", HEADINGS["mta-model"])}
                load={() => Promise.all([getDepth(model), getCredit(model)])}
                isEmpty={([depth]) => depth.length === 0}
                emptyMessage={`No purchases in these dates can be attributed by ${dimension.label.toLowerCase()}${options.minValues > 1 ? ` with at least ${options.minValues} distinct values` : ""}.`}
              >
                {([depth, credit]) => (
                  <ModelView
                    heading={HEADINGS["mta-model"]}
                    dimension={dimension.label}
                    depth={depth}
                    credit={credit}
                    money={money}
                    currency={currency}
                  />
                )}
              </DataRegion>,
            )}
            {section(
              "mta-days",
              <DataRegion
                timestamp={timeZone}
                heading={HEADINGS["mta-days"]}
                missing={missingSection?.("mta-days", HEADINGS["mta-days"])}
                load={() => getDays(model)}
                isEmpty={(rows) => rows.length === 0}
                emptyMessage={`No purchases in these dates can be attributed by ${dimension.label.toLowerCase()}.`}
              >
                {(rows) => (
                  <DaysView heading={HEADINGS["mta-days"]} dimension={dimension.label} rows={rows} money={money} />
                )}
              </DataRegion>,
            )}
            {section(
              "mta-ads",
              <DataRegion
                timestamp={timeZone}
                heading={HEADINGS["mta-ads"]}
                missing={missingSection?.("mta-ads", HEADINGS["mta-ads"])}
                load={() => getAds(filters)}
                isEmpty={(data) => data.rows.length === 0}
                emptyMessage="No ad-level, non-brand ad activity for these dates."
              >
                {(data) => <AdsView heading={HEADINGS["mta-ads"]} data={data} money={money} />}
              </DataRegion>,
            )}
          </>
        );
      }}
    </ReportPage>
  );
}
