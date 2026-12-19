import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, cache } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { ReportControls } from "@/components/shell/report-controls";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { SectionHeader } from "@/components/patterns/section-header";
import { KpiCard } from "@/components/patterns/kpi-card";
import { SelectFilter } from "@/components/patterns/select-filter";
import { ChartCard, type ChartDatum } from "@/components/charts/chart-card";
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
import { LIVE_TABLE, PACING_METRICS, liveMetrics, liveReaders, type Family } from "./sql";
import { getLiveHours, getLiveToday } from "./queries";
import type { LiveHourRow, LiveMetricRow } from "./rows";
import { requireViewer } from "@/lib/auth/require-viewer";
import { LiveRefresh } from "./refresh";
import { liveNeedsSource, livePacingEmptyMessage, liveStatusLine } from "./status";
import { comparisonDate, liveDeltas } from "./comparison";
export const metadata: Metadata = { title: "Today (Live)" };
const headings = { orders: "Sales", sessions: "Sessions", ads: "Advertising" };

/**
 * The cards each section shows: a published Live metric, the short label a
 * card needs and which way is better. The first card's state is the section's.
 */
export const liveCards: Record<Family, { metric: string; label: string; better: Polarity }[]> = {
  orders: [
    { metric: "order_count_summary", label: "Orders", better: "higher" },
    { metric: "order_gross_revenue_summary", label: "Gross checkout sales", better: "higher" },
    { metric: "order_discounts_summary", label: "Discounts", better: "neutral" },
    { metric: "order_gross_revenue_after_discounts_summary", label: "Gross after discounts", better: "higher" },
  ],
  sessions: [{ metric: "website_sessions_summary", label: "Sessions", better: "higher" }],
  ads: [
    { metric: "total_ad_spend_summary", label: "Ad spend", better: "neutral" },
    { metric: "total_ad_impressions", label: "Impressions", better: "higher" },
    { metric: "total_ad_clicks", label: "Clicks", better: "higher" },
    { metric: "marketing_efficiency_ratio_gross_after_discounts_summary", label: "Provisional MER", better: "higher" },
  ],
};

/** A published Live value in its contract format and the row's own currency. */
const formatLive = (metricName: string, value: string | null, currency: string | null) =>
  formatMetricValue(value, liveMetrics.get(metricName)?.value_format as ValueFormat, undefined, currency);

/** The comparison day, for copy written before its date is known. */
const comparisonName = (daysAgo: number) => (daysAgo === 1 ? "yesterday" : "the same weekday last week");

/** A store with Live but no row today yet: its first build of the day has not landed. */
const notYetCaptured = { state: "unavailable", reason: "not_yet_captured" };

/** One read per request answers every section: the reader returns all published metrics. */
const loadToday = cache((storeId: string | null, channel: string) =>
  getLiveToday(storeId, channel === "all" ? [] : [channel]),
);

/**
 * One point per local hour, with today's running totals and the comparison
 * day's over the same hours. The table holds one row per local hour (the
 * fall-back hour is one row), so the hour names its point.
 */
export function buildPacingCurve(rows: readonly LiveHourRow[], daysAgo: number): ChartDatum[] {
  // Ticks show the hour alone; only a day that changes offset (daylight saving) names it on each tick.
  const offsets = new Set(rows.map((row) => formatHourOffset(row.hour_start_at.iso, row.store_timezone)));
  const points = new Map<string, ChartDatum>();
  const sorted = [...rows].sort((a, b) => a.hour_start_local_datetime.localeCompare(b.hour_start_local_datetime));
  for (const row of sorted) {
    const wall = row.hour_start_local_datetime.slice(11, 16);
    let point = points.get(row.hour_start_local_datetime);
    if (!point) {
      const offset = formatHourOffset(row.hour_start_at.iso, row.store_timezone);
      point = {
        label: offset ? `${wall} (${offset})` : wall,
        ...(offsets.size > 1 ? {} : { axisLabel: wall }),
        live: null,
        core: null,
        live_orders: null,
        core_orders: null,
      };
      points.set(row.hour_start_local_datetime, point);
    }
    const [today, compared] = row.metric_name === PACING_METRICS[0] ? ["live", "core"] : ["live_orders", "core_orders"];
    const prior = daysAgo === 1 ? row.prior_day_cumulative_value : row.prior_week_cumulative_value;
    const format = (value: string | null) => formatLive(row.metric_name, value, row.store_currency_code);
    point[today] = row.cumulative_value === null ? null : Number(row.cumulative_value);
    point[`${today}__display`] = format(row.cumulative_value);
    point[compared] = prior === null ? null : Number(prior);
    point[`${compared}__display`] = format(prior);
  }
  return [...points.values()];
}

export async function Pacing({
  storeId,
  channel,
  daysAgo,
}: {
  storeId: string | null;
  channel: string;
  daysAgo: number;
}) {
  const channels = channel === "all" ? [] : [channel];
  const { rows, stores } = await getLiveHours(storeId, channels);
  const storeRowsById = new Map(
    stores.map((store) => [
      store.id,
      rows.filter((row) => row.sm_store_id === store.id && row.cumulative_value !== null),
    ]),
  );
  const needsToday = stores.some((store) => (storeRowsById.get(store.id)?.length ?? 0) === 0);
  const today = needsToday ? await loadToday(storeId, channel).catch(() => null) : null;
  return (
    <div className="space-y-4">
      {stores.length === 0 && <p>Live pacing is unavailable for this selection.</p>}
      {stores.map((store) => {
        const storeRows = storeRowsById.get(store.id) ?? [];
        const date = storeRows[0]?.date;
        const compared = date ? formatDay(comparisonDate(date, daysAgo)) : comparisonName(daysAgo);
        const comparedLegend = date ? compared : "Comparison day";
        const currency = storeRows[0]?.store_currency_code ?? null;
        const caption = `today against ${compared} at the same time of day. The latest hour is still in progress.`;
        const curveData = buildPacingCurve(storeRows, daysAgo);
        const final = storeRows.some(
          (row) => (daysAgo === 1 ? row.prior_day_cumulative_value : row.prior_week_cumulative_value) !== null,
        );
        // The store switcher names a single store; all stores need it in each title.
        const titled = (measure: string) => (stores.length > 1 ? `${store.label}: ${measure}` : measure);
        if (storeRows.length === 0) {
          const orderStatus = today
            ? (today.rows.find(
                (row) => row.sm_store_id === store.id && row.metric_name === liveCards.orders[0]?.metric,
              ) ?? notYetCaptured)
            : { state: "ready", reason: null };
          return <p key={store.id}>{livePacingEmptyMessage(store.label, orderStatus)}</p>;
        }
        return (
          <div key={store.id} className="space-y-4">
            {!final && <p>The comparison day&apos;s numbers are not available for {store.label}.</p>}
            <ChartCard
              title={titled("Sales so far")}
              kind="line"
              categoryHeader="Local hour"
              description={`Gross after discounts, ${caption}`}
              valueFormat={moneyAxis(currency)}
              series={[
                { key: "live", label: "Today", color: "var(--chart-1)" },
                { key: "core", label: comparedLegend, color: "var(--chart-2)", dashed: true },
              ]}
              data={curveData}
            />
            <ChartCard
              title={titled("Orders so far")}
              kind="line"
              categoryHeader="Local hour"
              description={`Orders, ${caption}`}
              series={[
                { key: "live_orders", label: "Today", color: "var(--chart-1)" },
                { key: "core_orders", label: comparedLegend, color: "var(--chart-2)", dashed: true },
              ]}
              data={curveData}
            />
          </div>
        );
      })}
    </div>
  );
}

/** One store's section: its cards, then its status and freshness. */
function FamilyBlock({ family, rows, daysAgo }: { family: Family; rows: readonly LiveMetricRow[]; daysAgo: number }) {
  const shown = liveCards[family];
  const byMetric = new Map(rows.map((row) => [row.metric_name, row]));
  const lead = shown[0] && byMetric.get(shown[0].metric);
  const status = lead ?? notYetCaptured;
  const staleHours = liveReaders.policy.stale_after_seconds / 3600;
  return (
    <>
      {/* A family with nothing to show says why, without a card of dashes. */}
      {lead && lead.state !== "unavailable" && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {shown.map((card) => {
            const row = byMetric.get(card.metric);
            const format = (value: string | null) => formatLive(card.metric, value, lead.store_currency_code);
            return (
              <KpiCard
                key={card.metric}
                label={card.label}
                value={format(row?.value ?? null)}
                description={liveMetrics.get(card.metric)?.description}
                deltas={row ? liveDeltas(row, format, card.better, daysAgo) : undefined}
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
      {/* A family with no source, or no row yet, has no freshness to describe. */}
      {lead && !liveNeedsSource(lead) && (
        <Disclosure variant="note" summary="Source and freshness">
          <p>
            Updated {formatUtcObservation(lead.table_built_at.iso)}. Captured through{" "}
            {lead.captured_through ? formatUtcObservation(lead.captured_through.iso) : "unknown"}.
          </p>
          <p>
            Live rebuilds every hour; numbers older than {staleHours} hours show as delayed. Sales retain Shopify
            checkout tax treatment; refunds and edits settle in Core. Sessions and ads are independent of the
            sales-channel filter.
          </p>
        </Disclosure>
      )}
    </>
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
      freshnessNote="Live freshness and source status are shown in each section above."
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
            {(["orders", "sessions", "ads"] as Family[]).map((family) => (
              <section key={family} className="flex flex-col gap-3">
                <SectionHeader
                  title={headings[family]}
                  description={`Provisional. Compared with the same hours ${daysAgo === 1 ? "yesterday" : "last week"}.`}
                />
                <SectionBoundary heading={headings[family]} key={`${family}-${storeId}-${daysAgo}-${selectedChannel}`}>
                  <Suspense fallback={<LoadingState variant="kpis" label={`Loading ${headings[family]}`} />}>
                    <DataRegion
                      load={() => loadToday(storeId, selectedChannel)}
                      // One load time per view, under Advertising, the last region; each
                      // family's build time is in its Source and freshness note.
                      // Sample data says so in the shell, so it shows none.
                      timestamp={family === "ads" ? timeZone : false}
                      showSampleTimestamp={false}
                      isEmpty={(data) => data.stores.length === 0}
                      emptyMessage="Live is not enabled for this selection."
                    >
                      {(data) => (
                        <div className="space-y-4">
                          {data.excluded.length > 0 && (
                            <p className="text-sm">
                              Not included in Live: {data.excluded.map((store) => store.label).join(", ")}.
                            </p>
                          )}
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
                                <FamilyBlock family={family} rows={rows} daysAgo={daysAgo} />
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
            <section className="flex flex-col gap-3">
              <SectionHeader title="Sales through the day" />
              <SectionBoundary heading="Sales through the day" key={`pacing-${storeId}-${daysAgo}-${selectedChannel}`}>
                <Suspense fallback={<LoadingState variant="chart" label="Loading sales through the day" />}>
                  <Pacing storeId={storeId} channel={selectedChannel} daysAgo={daysAgo} />
                </Suspense>
              </SectionBoundary>
            </section>
          </div>
        );
      }}
    </ReportPage>
  );
}
