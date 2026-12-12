import { RETENTION_RELATION } from "./rows";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportControls } from "@/components/shell/report-controls";
import { ReportPage } from "@/components/shell/report-page";
import { DataRegion } from "@/components/patterns/data-region";
import { EmptyState, ErrorState, LoadingState } from "@/components/patterns/data-states";
import { CohortMatrix } from "@/components/patterns/cohort-matrix";
import { SelectFilter } from "@/components/patterns/select-filter";
import { TypedFilters } from "@/components/patterns/typed-filters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CHECKPOINTS, CohortCheckpoint } from "./checkpoint";
import { parseChoice } from "@/lib/filters";
import { formatMonth } from "@/lib/format";
import { channelName, REPORT_FILTER_FORM_ID, single, type SearchParams } from "@/lib/filters";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { defaultAcquisitionChannel, getRetention, getRetentionChannels } from "./queries";
import { RetentionCurves } from "./curves";
import {
  ACQUISITION_DIMENSIONS,
  COHORT_WINDOWS,
  COHORT_MONTHS,
  MIN_COHORT_MONTH,
  RETENTION_METRICS,
  retentionOptions,
} from "./filters";
import { retentionMatrix } from "./matrix";
import { AcquisitionDimensionFilter } from "./segmentation-controls";
import { RetentionChannelFilter, RetentionSegmentControls } from "./controls";
import { Disclosure } from "@/components/ui/disclosure";
import { SectionHeader } from "@/components/patterns/section-header";

export const metadata: Metadata = { title: "Retention" };
export default async function RetentionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const age = parseChoice(params, "age", CHECKPOINTS, "1");
  return (
    <ReportPage
      dataStatusAfterControls
      sources={[
        {
          relation: RETENTION_RELATION,
          scope:
            "Monthly acquisition cohorts at each month of age, using exactly one acquisition dimension/value slice and one acquisition sales channel. Incomplete months are hidden.",
        },
      ]}
      title="Retention"
      description="How each month's new customers come back over time."
      pathname="/retention"
      params={params}
      chartParams={["rate_curve", "value_curve"]}
      // The latest complete month depends on the store's date, so the shell applies these once it knows it.
      defaults={async (today, storeId) => {
        const options = retentionOptions(params, today);
        return {
          as_of: options.asOf,
          age,
          channel: options.channel ?? (await startingChannel(storeId, options.asOf)),
          measure: options.metric,
          cohorts: options.curveWindow,
          acquisition_dimension: options.dimension,
        };
      }}
      agentOmissions={[
        ...(params.acquisition_segment ? ["acquisition segment"] : []),
        ...(params.segment_search ? ["segment search"] : []),
      ]}
      dates={false}
    >
      {({ filters, params: applied, today, timeZone, currency, dataStatus }) => {
        const options = retentionOptions(params, today);
        // The link's channel, or the one the shell resolved from the store's cohorts (defaults above).
        const channel = options.channel ?? single(applied, "channel") ?? "online_dtc";
        const metricLabel =
          RETENTION_METRICS.find((item) => item.value === options.metric)?.label ?? "Monthly retention";
        const needsSegment = options.dimension !== "no_filters" && !options.segment;
        return (
          <>
            <ReportControls
              keepOpen={Boolean(options.asOfIssue) || needsSegment}
              summary={[
                channelName(channel),
                options.dimension !== "no_filters" &&
                  options.segment &&
                  `${ACQUISITION_DIMENSIONS.find((item) => item.value === options.dimension)?.label}: ${options.segment}`,
                `Through ${formatMonth(`${options.asOf}-01`)}`,
                metricLabel,
              ]}
            >
              <TypedFilters
                role="group"
                aria-label="Cohort observation window"
                className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-end"
              >
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor="cohort-as-of" className="text-xs font-medium text-muted-foreground">
                    Through completed month
                  </label>
                  <Input
                    id="cohort-as-of"
                    type="month"
                    name="as_of"
                    form={REPORT_FILTER_FORM_ID}
                    defaultValue={options.asOf}
                    min={MIN_COHORT_MONTH}
                    max={options.maxMonth}
                    required
                  />
                </div>
                <Button type="submit" form={REPORT_FILTER_FORM_ID} variant="secondary">
                  Apply month
                </Button>
              </TypedFilters>
              <RetentionChannelFilter storeId={filters.storeId} asOf={options.asOf} channel={channel} />
              <AcquisitionDimensionFilter dimension={options.dimension} />
              {/* Segment options are scoped to the month, so an unusable month runs no options query either. */}
              {options.dimension !== "no_filters" && !options.asOfIssue && (
                <RetentionSegmentControls
                  filters={{
                    storeId: filters.storeId,
                    asOf: options.asOf,
                    dimension: options.dimension,
                    segment: options.segment,
                    channel,
                    search: options.segmentSearch,
                  }}
                />
              )}
              <SelectFilter
                name="cohorts"
                label="Chart cohorts"
                value={options.curveWindow}
                options={[...COHORT_WINDOWS]}
              />
              <SelectFilter
                name="measure"
                label="Matrix measure"
                value={options.metric}
                options={[...RETENTION_METRICS]}
              />
            </ReportControls>
            {dataStatus}
            {options.asOfIssue ? (
              // A supplied month the report cannot show: say so instead of quietly showing another month.
              <ErrorState
                tone="warning"
                title="Check the month"
                remedy={`${options.asOfIssue} ${formatMonth(`${options.asOf}-01`)} is the latest complete month and is selected above. Apply it or pick another month to load the report.`}
              />
            ) : needsSegment ? (
              // A choice the report still needs, not an empty query result.
              <EmptyState
                title="Choose a segment to load its cohorts"
                message="Pick one under Acquisition segment above, or search for part of its name."
              />
            ) : (
              <Suspense
                key={`${filters.storeId}|${options.asOf}|${channel}|${options.metric}|${options.curveWindow}|${options.dimension}|${options.segment}`}
                fallback={<LoadingState variant="table" label="Loading retention cohorts" />}
              >
                <DataRegion
                  timestamp={timeZone}
                  load={() =>
                    getRetention({
                      storeId: filters.storeId,
                      asOf: options.asOf,
                      dimension: options.dimension,
                      segment: options.segment,
                    })
                  }
                  isEmpty={(rows) => rows.length === 0}
                  emptyMessage={
                    options.dimension === "no_filters"
                      ? "No published acquisition cohorts for this store and observation window."
                      : "No published cohorts match this acquisition segment and observation window. Choose another segment."
                  }
                >
                  {(rows) => {
                    return (
                      <div className="flex flex-col gap-4">
                        {rows.some((row) => row.channel === channel) && (
                          <>
                            <CohortCheckpoint
                              rows={rows}
                              asOf={options.asOf}
                              age={age}
                              channel={channel}
                              currency={currency}
                              params={applied}
                            />
                            <RetentionCurves
                              rows={rows}
                              channel={channel}
                              asOf={options.asOf}
                              window={options.curveWindow}
                              currency={currency}
                            />
                          </>
                        )}
                        <div className="border-t pt-6">
                          <SectionHeader
                            title={`${metricLabel}, all twelve cohorts`}
                            description="A dash is a month that has not elapsed yet; No data is an elapsed month with no published value."
                          />
                        </div>
                        {rows.some((row) => row.channel === channel) ? (
                          <CohortMatrix
                            caption={metricLabel}
                            columns={Array.from({ length: COHORT_MONTHS }, (_, index) => `Month ${index}`)}
                            rows={retentionMatrix(rows, channel, options.metric, options.asOf, currency)}
                          />
                        ) : (
                          <EmptyState message="No cohorts for this channel. Choose another acquisition sales channel." />
                        )}
                        <Disclosure summary="About these cohorts" variant="note">
                          <div className="max-w-prose space-y-2">
                            <p data-metric-definition={metricLabel}>
                              {options.metric === "retention"
                                ? "Monthly retention is customers who purchased in that month divided by the original cohort size. Month 0 includes the acquisition purchase. A customer may return after skipping a month."
                                : options.metric === "second"
                                  ? "Customers who have placed a second order by this calendar month of age / original cohort size. Cumulative, including second orders in Month 0; this is different from purchasing again in a particular month. Ages are calendar months, not rolling 30-day windows."
                                  : options.metric === "revenue"
                                    ? "LTR is cumulative net revenue divided by the original cohort size. It includes the acquisition month and all subsequent months through the displayed age."
                                    : "LTV here is cumulative gross profit divided by the original cohort size. It includes published product, shipping, fulfillment and payment costs; missing cost inputs can overstate profit."}
                            </p>
                            <p>
                              Read across a row to follow one acquisition cohort; read down a column to compare cohorts
                              at the same calendar-month age. Stronger shading means higher values within this measure.
                              “No data” means a published value is missing; “—” means the month has not elapsed.
                            </p>
                            <p>
                              Twelve acquisition cohorts through {formatMonth(`${options.asOf}-01`)}. Month 0 is the
                              acquisition calendar month, followed by calendar months 1–11. Only fully elapsed months
                              are shown; elapsed time does not prove the warehouse is complete. Segments describe the
                              first valid acquisition order, not subsequent orders. Only one dimension and one segment
                              are read at a time; overlapping segment populations are never added together. Product and
                              SKU segments are not published in this report. Eligible channels include Online DTC,
                              Amazon, Walmart.com, Target.com, eBay, Etsy and unknown Shopify Marketplace Connect
                              marketplaces. There is no cross-channel or cross-store total.
                            </p>
                          </div>
                        </Disclosure>
                      </div>
                    );
                  }}
                </DataRegion>
              </Suspense>
            )}
          </>
        );
      }}
    </ReportPage>
  );
}

/** The channel cohorts start on: the default the store has cohorts for (defaultAcquisitionChannel). */
async function startingChannel(storeId: string, asOf: string): Promise<string> {
  try {
    return defaultAcquisitionChannel(await getRetentionChannels(storeId, asOf));
  } catch (error) {
    // The cohort region reports the same failure; the controls still need a value.
    if (error instanceof WarehouseError) return defaultAcquisitionChannel([]);
    throw error;
  }
}
