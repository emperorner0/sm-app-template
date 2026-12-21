import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, cache } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { ReportControls } from "@/components/shell/report-controls";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { SectionHeader } from "@/components/patterns/section-header";
import { KpiCard, KpiDeltaRows, kpiStrip, type KpiDelta } from "@/components/patterns/kpi-card";
import { SelectFilter } from "@/components/patterns/select-filter";
import type { ChartDatum } from "@/components/charts/chart-card";
import { MetricChart, MetricChartGroup, type ChartMetric } from "@/components/charts/metric-chart";
import { Disclosure } from "@/components/ui/disclosure";
import {
  formatDay,
  formatUtcObservation,
  formatLabel,
  formatHourOffset,
  formatMetricValue,
  moneyAxis,
} from "@/lib/format";
import type { Polarity } from "@/lib/comparison";
import type { ValueFormat } from "@/lib/metric-binding";
import { single, withParams, type SearchParams } from "@/lib/filters";
import { cn } from "@/lib/utils";
import { LIVE_TABLE, PACING_METRICS, liveMetrics, liveReaders, type Family } from "./sql";
import { getLiveHours, getLiveToday } from "./queries";
import type { LiveHourRow, LiveMetricRow } from "./rows";
import { requireViewer } from "@/lib/auth/require-viewer";
import { LiveRefresh } from "./refresh";
import { liveNeedsSource, livePacingEmptyMessage, liveStatusLine } from "./status";
import { comparisonDate, liveDeltas } from "./comparison";
export const metadata: Metadata = { title: "Today (Live)" };
const FAMILIES: Family[] = ["orders", "sessions", "ads"];
const headings = { orders: "Sales", sessions: "Sessions", ads: "Advertising" };

type LiveCard = { metric: string; label: string; better: Polarity };

/** The lead chart's default measure: today's sales, set large over the chart, so no card repeats it. */
const leadCard: LiveCard = {
  metric: "order_gross_revenue_after_discounts_summary",
  label: "Gross after discounts",
  better: "higher",
};

/**
 * The cards each section shows: a published Live metric, the short label a
 * card needs and which way is better. The first card's state is the section's.
 */
export const liveCards: Record<Family, LiveCard[]> = {
  orders: [
    { metric: "order_count_summary", label: "Orders", better: "higher" },
    { metric: "new_customer_order_count_summary", label: "New customer orders", better: "higher" },
    { metric: "repeat_customer_order_count_summary", label: "Repeat customer orders", better: "higher" },
    { metric: "average_order_value_gross", label: "Average order value", better: "higher" },
    { metric: "order_gross_revenue_summary", label: "Gross checkout sales", better: "higher" },
    { metric: "order_discounts_summary", label: "Discounts", better: "neutral" },
  ],
  sessions: [{ metric: "website_sessions_summary", label: "Sessions", better: "higher" }],
  ads: [
    { metric: "total_ad_spend_summary", label: "Ad spend", better: "neutral" },
    { metric: "marketing_efficiency_ratio_gross_after_discounts_summary", label: "Provisional MER", better: "higher" },
    { metric: "total_ad_impressions", label: "Impressions", better: "higher" },
    { metric: "total_ad_clicks", label: "Clicks", better: "higher" },
    { metric: "click_through_rate", label: "Click-through rate", better: "higher" },
    { metric: "cost_per_click", label: "Cost per click", better: "lower" },
  ],
};
const cardByMetric = new Map([leadCard, ...Object.values(liveCards).flat()].map((card) => [card.metric, card]));

/** A published Live value in its contract format and the row's own currency. */
const formatLive = (metricName: string, value: string | null, currency: string | null) =>
  formatMetricValue(value, liveMetrics.get(metricName)?.value_format as ValueFormat, undefined, currency);

/** A store with Live but no row today yet: its first build of the day has not landed. */
const notYetCaptured = { state: "unavailable", reason: "not_yet_captured" };

/** The lead chart's section; each card's sparkline opens its metric there. */
const LEAD_ID = "live-pacing";
const LEAD_PARAM = "live_metric";

/** One read per request answers every section: the reader returns all published metrics. */
const loadToday = cache((storeId: string | null, channel: string) =>
  getLiveToday(storeId, channel === "all" ? [] : [channel]),
);
/** Group once per request for the lead chart and every card's sparkline. */
const loadHours = cache(async (storeId: string | null, channel: string) => {
  const { rows, stores } = await getLiveHours(storeId, channel === "all" ? [] : [channel]);
  const hours = new Map<string, Map<string, LiveHourRow[]>>();
  for (const [id, storeRows] of Map.groupBy(rows, (row) => row.sm_store_id)) {
    storeRows.sort((a, b) => a.hour_start_local_datetime.localeCompare(b.hour_start_local_datetime));
    hours.set(
      id,
      Map.groupBy(storeRows, (row) => row.metric_name),
    );
  }
  return { hours, stores };
});

/**
 * One metric's points by local hour, with today's running total and the
 * comparison day's over the same hours. The table holds one row per local
 * hour (the fall-back hour is one row), so the hour names its point.
 */
export function buildPacingCurve(rows: readonly LiveHourRow[], daysAgo: number): ChartDatum[] {
  // Ticks show the hour alone; only a day that changes offset (daylight saving) names it on each tick.
  const offsets = new Set(rows.map((row) => formatHourOffset(row.hour_start_at.iso, row.store_timezone)));
  return rows.map((row) => {
    const wall = row.hour_start_local_datetime.slice(11, 16);
    const offset = formatHourOffset(row.hour_start_at.iso, row.store_timezone);
    const prior = daysAgo === 1 ? row.prior_day_cumulative_value : row.prior_week_cumulative_value;
    const format = (value: string | null) => formatLive(row.metric_name, value, row.store_currency_code);
    return {
      label: offset ? `${wall} (${offset})` : wall,
      ...(offsets.size > 1 ? {} : { axisLabel: wall }),
      live: row.cumulative_value === null ? null : Number(row.cumulative_value),
      live__display: format(row.cumulative_value),
      core: prior === null ? null : Number(prior),
      core__display: format(prior),
    };
  });
}

/** The lead chart's number: today's value set large over the plot, with its full change. */
function LiveHeadline({ value, deltas }: { value: string; deltas: KpiDelta[] }) {
  return (
    <div className="@container/kpi flex flex-col gap-1">
      <span className="text-3xl font-semibold tracking-[-0.035em] wrap-anywhere tabular-nums @[20rem]/kpi:text-4xl">
        {value}
      </span>
      {deltas.length > 0 && <KpiDeltaRows rows={deltas.map((row) => ({ ...row, short: undefined }))} />}
    </div>
  );
}

/**
 * The lead: one chart per store of a metric's running total through the day
 * against the comparison day, with today's value and change set over it. Its
 * menu offers every metric Live has by hour. The chart needs only the hourly
 * read; a failed daily read drops the headline, not the chart.
 */
export async function Pacing({
  storeId,
  channel,
  daysAgo,
}: {
  storeId: string | null;
  channel: string;
  daysAgo: number;
}) {
  const [{ hours, stores }, today] = await Promise.all([
    loadHours(storeId, channel),
    loadToday(storeId, channel).catch(() => null),
  ]);
  const panels = stores.map((store) => {
    const todayRows = today?.rows.filter((row) => row.sm_store_id === store.id) ?? [];
    const metrics: ChartMetric[] = [];
    let date: string | undefined;
    let final = false;
    for (const metric of PACING_METRICS) {
      const card = cardByMetric.get(metric);
      const metricRows = hours.get(store.id)?.get(metric) ?? [];
      const first = metricRows[0];
      if (!card || !first) continue;
      date ??= first.date;
      const compared = formatDay(comparisonDate(first.date, daysAgo));
      final ||= metricRows.some(
        (row) => (daysAgo === 1 ? row.prior_day_cumulative_value : row.prior_week_cumulative_value) !== null,
      );
      const currency = first.store_currency_code;
      const format = (value: string | null) => formatLive(metric, value, currency);
      const todayRow = todayRows.find((row) => row.metric_name === metric);
      metrics.push({
        key: metric,
        label: card.label,
        series: [
          { key: "live", label: "Today", color: "var(--chart-1)" },
          { key: "core", label: compared, color: "var(--chart-2)", dashed: true },
        ],
        data: buildPacingCurve(metricRows, daysAgo),
        valueFormat: liveMetrics.get(metric)?.value_format === "currency" ? moneyAxis(currency) : undefined,
        headline: todayRow && (
          <LiveHeadline value={format(todayRow.value)} deltas={liveDeltas(todayRow, format, card.better, daysAgo)} />
        ),
      });
    }
    return { store, todayRows, metrics, date, final };
  });
  const sharedKeys = PACING_METRICS.filter((metric) =>
    panels.some((panel) => panel.metrics.some((item) => item.key === metric)),
  );
  const grouped = panels.filter((panel) => panel.date).length > 1 && panels.some((panel) => panel.metrics.length > 1);
  const charts = panels.map(({ store, todayRows, metrics, date, final }) => {
    if (!date) {
      const orderStatus = today
        ? (todayRows.find((row) => row.metric_name === liveCards.orders[0]?.metric) ?? notYetCaptured)
        : { state: "ready", reason: null };
      return <p key={store.id}>{livePacingEmptyMessage(store.label, orderStatus)}</p>;
    }
    return (
      <div key={store.id} className="space-y-4">
        {!final && <p>The comparison day&apos;s numbers are not available for {store.label}.</p>}
        <MetricChart
          param={LEAD_PARAM}
          // The store switcher names a single store; all stores need it in each title.
          titleSuffix={stores.length > 1 ? `so far at ${store.label}` : "so far"}
          kind="line"
          categoryHeader="Local hour"
          description={`Today against ${formatDay(comparisonDate(date, daysAgo))} at the same time of day. The latest hour is still in progress.`}
          metrics={metrics}
        />
      </div>
    );
  });
  return (
    <div className="space-y-4">
      {today && today.excluded.length > 0 && (
        <p className="text-sm">Not included in Live: {today.excluded.map((store) => store.label).join(", ")}.</p>
      )}
      {stores.length === 0 && <p>Live pacing is unavailable for this selection.</p>}
      {grouped ? (
        <MetricChartGroup param={LEAD_PARAM} keys={sharedKeys}>
          {charts}
        </MetricChartGroup>
      ) : (
        charts
      )}
    </div>
  );
}

/** One store's section: compact cards, each simple metric with its hourly sparkline, then the section's status. */
function FamilyBlock({
  family,
  rows,
  hours,
  daysAgo,
}: {
  family: Family;
  rows: readonly LiveMetricRow[];
  hours: Map<string, LiveHourRow[]> | undefined;
  daysAgo: number;
}) {
  const shown = liveCards[family];
  const byMetric = new Map(rows.map((row) => [row.metric_name, row]));
  const lead = shown[0] && byMetric.get(shown[0].metric);
  const status = lead ?? notYetCaptured;
  return (
    <>
      {/* A family with nothing to show says why, without a card of dashes. */}
      {lead && lead.state !== "unavailable" && (
        <div className={cn(kpiStrip, shown.length > 1 && "sm:grid-cols-2 lg:grid-cols-3")}>
          {shown.map((card) => {
            const row = byMetric.get(card.metric);
            const format = (value: string | null) => formatLive(card.metric, value, lead.store_currency_code);
            const hourly = hours?.get(card.metric) ?? [];
            return (
              <KpiCard
                key={card.metric}
                compact
                label={card.label}
                value={format(row?.value ?? null)}
                description={liveMetrics.get(card.metric)?.description}
                deltas={row ? liveDeltas(row, format, card.better, daysAgo) : undefined}
                trend={
                  hourly.length > 0
                    ? {
                        grain: "hour",
                        values: hourly.map((hour) => (hour.value === null ? null : Number(hour.value))),
                        tableHref: { query: { [LEAD_PARAM]: card.metric }, fragment: LEAD_ID, presentation: true },
                      }
                    : undefined
                }
              />
            );
          })}
        </div>
      )}
      {/* On screen only when it changes how the numbers read. */}
      {(status.state !== "ready" || liveNeedsSource(status)) && (
        <p className={liveNeedsSource(status) ? "text-sm" : "text-sm text-muted-foreground"}>
          {liveStatusLine(family, status)}
        </p>
      )}
    </>
  );
}

/** Once per view: when each store's numbers were built and captured, and how Live's numbers read. */
function AboutLive({ data, all }: { data: Awaited<ReturnType<typeof loadToday>> | null; all: boolean }) {
  const staleHours = liveReaders.policy.stale_after_seconds / 3600;
  return (
    <Disclosure variant="note" summary="About these numbers">
      {data?.stores.map((store) => {
        const leads = FAMILIES.flatMap((family) => {
          const row = data.rows.find(
            (item) => item.sm_store_id === store.id && item.metric_name === liveCards[family][0]?.metric,
          );
          // A family with no source, or no row yet, has no freshness to describe.
          return row && !liveNeedsSource(row) ? [{ family, row }] : [];
        });
        const built = leads[0]?.row.table_built_at.iso;
        if (!built) return null;
        const captured = leads
          .map(
            ({ family, row }) =>
              `${headings[family]} ${row.captured_through ? formatUtcObservation(row.captured_through.iso) : "unknown"}`,
          )
          .join("; ");
        return (
          <p key={store.id}>
            {all && `${store.label}: `}Updated {formatUtcObservation(built)}. Captured through: {captured}.
          </p>
        );
      })}
      <p>
        Live rebuilds every hour; numbers older than {staleHours} hours show as delayed. Each change compares with the
        same hours of the comparison day. Sales retain Shopify checkout tax treatment; refunds and edits settle in Core.
        Sessions and ads are independent of the sales-channel filter.
      </p>
    </Disclosure>
  );
}

export default async function LivePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await requireViewer();
  const params = await searchParams;
  const all = access.storeId === null && single(params, "scope") === "all";
  const channelValues = liveReaders.policy.valid_sales_channels;
  const requestedChannel = single(params, "live_channel") ?? "all";
  const selectedChannel = channelValues.includes(requestedChannel) ? requestedChannel : "all";
  const daysAgo = single(params, "live_compare") === "yesterday" ? 1 : 7;
  return (
    <ReportPage
      title="Today (Live)"
      description="Today so far, updated every hour. Figures are provisional until the day is final."
      pathname="/live"
      params={params}
      dates={false}
      allStores={all}
      showDataStatus={false}
      chartParams={[LEAD_PARAM]}
      freshnessNote="Live freshness is under About these numbers; source status shows in each section above."
      agentFilters={{
        live_channel: selectedChannel,
        comparison: daysAgo === 1 ? "yesterday" : "last_week",
        scope: all ? "all" : "store",
      }}
      sources={[
        {
          relation: LIVE_TABLE,
          scope: "Provisional activity by local hour, rebuilt every hour, with each source's own state.",
        },
      ]}
    >
      {({ filters, timeZone }) => {
        const storeId = all ? null : filters.storeId;
        return (
          <div className="space-y-6">
            <LiveRefresh />
            {requestedChannel !== selectedChannel && (
              <p role="alert">Unknown sales channel. Showing all channels; select a channel above to narrow sales.</p>
            )}
            <ReportControls
              summary={[
                all ? "Store-local today" : "Today",
                selectedChannel === "all" ? "All sales channels" : formatLabel(selectedChannel),
              ]}
            >
              <SelectFilter
                name="live_channel"
                label="Sales channel"
                value={selectedChannel}
                options={[
                  { value: "all", label: "All channels" },
                  ...channelValues.map((value) => ({ value, label: formatLabel(value) })),
                ]}
              />
              <SelectFilter
                name="live_compare"
                label="Compare with"
                value={daysAgo === 1 ? "yesterday" : "last_week"}
                options={[
                  { value: "last_week", label: "Same weekday last week" },
                  { value: "yesterday", label: "Yesterday" },
                ]}
              />
              {access.storeId === null && (
                <Link href={withParams("/live", params, { scope: all ? null : "all" })} className="text-sm underline">
                  {all ? "Selected store" : "All stores"}
                </Link>
              )}
            </ReportControls>
            <section id={LEAD_ID} className="scroll-mt-20">
              <SectionBoundary heading="Today so far" key={`pacing-${storeId}-${daysAgo}-${selectedChannel}`}>
                <Suspense fallback={<LoadingState variant="chart" label="Loading today so far" />}>
                  <Pacing storeId={storeId} channel={selectedChannel} daysAgo={daysAgo} />
                </Suspense>
              </SectionBoundary>
            </section>
            {FAMILIES.map((family) => (
              <section key={family} className="flex flex-col gap-3">
                <SectionHeader title={headings[family]} />
                <SectionBoundary heading={headings[family]} key={`${family}-${storeId}-${daysAgo}-${selectedChannel}`}>
                  <Suspense fallback={<LoadingState variant="kpis" label={`Loading ${headings[family]}`} />}>
                    <DataRegion
                      load={() =>
                        Promise.all([
                          loadToday(storeId, selectedChannel),
                          // Sparklines are extra: without the hourly read, the cards still show.
                          loadHours(storeId, selectedChannel).catch(() => null),
                        ])
                      }
                      // One load time per view, under About these numbers, the last region.
                      timestamp={false}
                      isEmpty={([data]) => data.stores.length === 0}
                      emptyMessage="Live is not enabled for this selection."
                    >
                      {([data, hourly]) => (
                        <div className="space-y-4">
                          {data.stores.map((store) => {
                            const rows = data.rows.filter((row) => row.sm_store_id === store.id);
                            const first = rows[0];
                            return (
                              <div key={store.id} className="space-y-2">
                                {all && (
                                  <h3 className="font-medium">
                                    {store.label}
                                    {first && ` · ${first.date} · ${first.store_currency_code ?? "Currency unknown"}`}
                                  </h3>
                                )}
                                <FamilyBlock
                                  family={family}
                                  rows={rows}
                                  hours={hourly?.hours.get(store.id)}
                                  daysAgo={daysAgo}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </DataRegion>
                  </Suspense>
                </SectionBoundary>
              </section>
            ))}
            <SectionBoundary heading="About these numbers" key={`about-${storeId}-${selectedChannel}`}>
              <Suspense fallback={null}>
                <DataRegion
                  // Each section above already reports a failed read; this note keeps its explanation.
                  load={() => loadToday(storeId, selectedChannel).catch(() => null)}
                  // Sample data says so in the shell, so it shows none.
                  timestamp={timeZone}
                  showSampleTimestamp={false}
                  isEmpty={() => false}
                  emptyMessage=""
                >
                  {(data) => <AboutLive data={data} all={all} />}
                </DataRegion>
              </Suspense>
            </SectionBoundary>
          </div>
        );
      }}
    </ReportPage>
  );
}
