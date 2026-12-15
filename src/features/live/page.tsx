import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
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
  formatCount,
  formatDay,
  formatMoney,
  formatUtcObservation,
  formatLabel,
  formatHourOffset,
  moneyAxis,
} from "@/lib/format";
import { single, withParams, type SearchParams } from "@/lib/filters";
import { liveContract, relations, type Family } from "./sql";
import { getLiveFamily, getLivePacing, getLiveMer } from "./queries";
import type { PacingRow } from "./rows";
import { requireViewer } from "@/lib/auth/require-viewer";
import { LiveRefresh } from "./refresh";
import { liveNeedsSource, liveSourceNames, liveStatusLine } from "./status";
import { latestPacingPoints, salesDeltas } from "./comparison";
import { WarehouseError } from "@/lib/data/warehouse-error";
export const metadata: Metadata = { title: "Today (Live)" };
const headings = { orders: "Sales", sessions: "Sessions", ads: "Advertising" };

/** The comparison day, for copy written before its date is known. */
const comparisonName = (daysAgo: number) => (daysAgo === 1 ? "yesterday" : "the same weekday last week");

/** A WarehouseError leaves a part of a family out rather than failing it. */
const unlessWarehouseFails = <T,>(load: Promise<T>) =>
  load.catch((error: unknown) => {
    if (error instanceof WarehouseError) return null;
    throw error;
  });

/**
 * A family's rows; for Sales, each store's settled baseline at the same local
 * time (the charts below read the same query, which the query cache shares);
 * for Advertising, each store's provisional MER. A failed extra leaves the
 * cards without it rather than failing the family.
 */
async function loadFamily(storeId: string | null, family: Family, channels: string[], daysAgo: number) {
  const [data, baselines, mer] = await Promise.all([
    getLiveFamily(storeId, family, channels),
    family === "orders"
      ? unlessWarehouseFails(
          getLivePacing(storeId, channels, daysAgo).then((result) => latestPacingPoints(result.rows)),
        )
      : null,
    family === "ads" ? unlessWarehouseFails(getLiveMer(storeId, channels).then((result) => result.rows)) : null,
  ]);
  return { ...data, baselines, mer };
}

export function buildPacingCurve(liveRows: readonly PacingRow[], coreRows: readonly PacingRow[]): ChartDatum[] {
  const points = new Map<string, ChartDatum>();
  const usedLabels = new Set<string>();
  // Ticks show the hour alone; only a day that changes offset (daylight saving) names it on each tick.
  const offsets = new Set(
    [...liveRows, ...coreRows].map((row) => formatHourOffset(row.hour_start_at.iso, row.reporting_timezone)),
  );
  for (const [key, sourceRows] of [
    ["live", liveRows],
    ["core", coreRows],
  ] as const) {
    const repeats = new Map<string, number>();
    const rows = [...sourceRows].sort((a, b) => a.hour_start_at.iso.localeCompare(b.hour_start_at.iso));
    for (const row of rows) {
      const wall = row.local_hour.slice(11, 16);
      const repeat = repeats.get(wall) ?? 0;
      repeats.set(wall, repeat + 1);
      const id = `${wall}-${repeat}`;
      let point = points.get(id);
      if (!point) {
        const offset = formatHourOffset(row.hour_start_at.iso, row.reporting_timezone);
        const baseLabel = offset ? `${wall} (${offset})` : wall;
        let label = baseLabel;
        if (usedLabels.has(label)) {
          let suffix = repeat + 1;
          label = `${baseLabel} #${suffix}`;
          while (usedLabels.has(label)) {
            suffix += 1;
            label = `${baseLabel} #${suffix}`;
          }
        }
        usedLabels.add(label);
        point = {
          label,
          ...(offsets.size > 1 ? {} : { axisLabel: wall }),
          live: null,
          core: null,
          live_orders: null,
          core_orders: null,
        };
      }
      point[key] = row.cumulative_sales === null ? null : Number(row.cumulative_sales);
      point[`${key}__display`] = formatMoney(row.cumulative_sales, row.currency_code);
      point[`${key}_orders`] = row.cumulative_order_count === null ? null : Number(row.cumulative_order_count);
      point[`${key}_orders__display`] = formatCount(row.cumulative_order_count);
      points.set(id, point);
    }
  }
  return [...points.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, point]) => point);
}

async function Pacing({ storeId, channels, daysAgo }: { storeId: string | null; channels: string[]; daysAgo: number }) {
  const [live, core] = await Promise.allSettled([
    getLivePacing(storeId, channels, 0),
    getLivePacing(storeId, channels, daysAgo),
  ]);
  if (live.status === "rejected" && core.status === "rejected") throw live.reason;
  const stores = live.status === "fulfilled" ? live.value.stores : core.status === "fulfilled" ? core.value.stores : [];
  return (
    <div className="space-y-4">
      {live.status === "rejected" && <p role="alert">Today's pacing is unavailable. Refresh to retry.</p>}
      {core.status === "rejected" && <p role="alert">The comparison day is unavailable. Refresh to retry.</p>}
      {stores.length === 0 && <p>Live pacing is unavailable for this selection.</p>}
      {stores.map((store) => {
        const liveRows = live.status === "fulfilled" ? live.value.rows.filter((row) => row.smcid === store.id) : [];
        const coreRows = core.status === "fulfilled" ? core.value.rows.filter((row) => row.smcid === store.id) : [];
        const comparisonDate = coreRows[0]?.date;
        const compared = comparisonDate ? formatDay(comparisonDate) : comparisonName(daysAgo);
        const comparedLegend = comparisonDate ? formatDay(comparisonDate) : "Comparison day";
        const currency = liveRows[0]?.currency_code ?? coreRows[0]?.currency_code ?? null;
        const caption = `today against ${compared} at the same time of day. The latest hour is still in progress.`;
        const curveData = buildPacingCurve(liveRows, coreRows);
        // The store switcher names a single store; all stores need it in each title.
        const titled = (measure: string) => (stores.length > 1 ? `${store.label}: ${measure}` : measure);
        return (
          <div key={store.id} className="space-y-4">
            {core.status === "fulfilled" && !core.value.rows.some((row) => row.smcid === store.id) && (
              <p>Final numbers for the comparison day are not ready yet for {store.label}.</p>
            )}
            <ChartCard
              key={store.id}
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
                {
                  key: "core_orders",
                  label: comparedLegend,
                  color: "var(--chart-2)",
                  dashed: true,
                },
              ]}
              data={curveData}
            />
          </div>
        );
      })}
    </div>
  );
}

export default async function LivePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await requireViewer();
  const params = await searchParams;
  const all = access.storeId === null && single(params, "scope") === "all";
  const requestedChannel = single(params, "live_channel") ?? "all";
  const selectedChannel = liveContract.policy.valid_sales_channels.includes(requestedChannel)
    ? requestedChannel
    : "all";
  const channels =
    selectedChannel === "all"
      ? []
      : liveContract.policy.valid_sales_channels.includes(selectedChannel)
        ? [selectedChannel]
        : [];
  const daysAgo = single(params, "live_compare") === "yesterday" ? 1 : 7;
  return (
    <ReportPage
      title="Today (Live)"
      description="Today so far, updated within minutes. Figures are provisional until the day is final."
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
      sources={Object.values(relations).map((relation) => ({
        relation,
        scope: "Provisional activity; independent source availability and freshness.",
      }))}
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
                  ...liveContract.policy.valid_sales_channels.map((value) => ({ value, label: formatLabel(value) })),
                ]}
              />
              <SelectFilter
                name="live_compare"
                label="Compare sales with"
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
                  description={
                    family === "orders"
                      ? `Provisional. Orders and gross after discounts compare with this time ${daysAgo === 1 ? "yesterday" : "last week"}.`
                      : undefined
                  }
                />
                <SectionBoundary heading={headings[family]} key={`${family}-${storeId}-${daysAgo}-${channels.join()}`}>
                  <Suspense fallback={<LoadingState variant="kpis" label={`Loading ${headings[family]}`} />}>
                    <DataRegion
                      load={() => loadFamily(storeId, family, channels, daysAgo)}
                      // One load time per view, under Advertising, the last region; each
                      // family's own query time is in its Source and freshness note.
                      // Sample data says so in the shell, so it shows none.
                      timestamp={family === "ads" ? timeZone : false}
                      showSampleTimestamp={false}
                      isEmpty={(data) => data.rows.length === 0}
                      emptyMessage="Live is not enabled or publication is not available for this selection."
                    >
                      {(data) => (
                        <div className="space-y-4">
                          {data.excluded.length > 0 && (
                            <p className="text-sm">
                              Not included in Live: {data.excluded.map((store) => store.label).join(", ")}. Entitlement
                              or publication is unavailable.
                            </p>
                          )}
                          {data.rows.map((row) => (
                            <div key={row.smcid} className="space-y-2">
                              {all && (
                                <h3 className="font-medium">
                                  {data.stores.find((store) => store.id === row.smcid)?.label ?? row.smcid} · {row.date}{" "}
                                  · {row.currency_code ?? "Currency unknown"}
                                </h3>
                              )}
                              {/* A family with nothing to show says why, without a card of dashes. */}
                              {row.state !== "unavailable" && (
                                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                                  {liveContract.metrics
                                    .filter((metric) => metric.family === family)
                                    .map((metric) => {
                                      const value = row[metric.column as keyof typeof row];
                                      return (
                                        <KpiCard
                                          key={metric.name}
                                          label={metric.label}
                                          value={
                                            metric.money
                                              ? formatMoney(typeof value === "string" ? value : null, row.currency_code)
                                              : formatCount(typeof value === "bigint" ? value : null)
                                          }
                                          deltas={
                                            family === "orders"
                                              ? salesDeltas(metric.column, row, data.baselines?.get(row.smcid), daysAgo)
                                              : undefined
                                          }
                                        />
                                      );
                                    })}
                                  {family === "ads" &&
                                    data.mer
                                      ?.filter((mer) => mer.smcid === row.smcid)
                                      .map((mer) => (
                                        <KpiCard
                                          key="mer"
                                          label="Provisional MER"
                                          value={
                                            mer.provisional_mer === null
                                              ? "Unavailable"
                                              : `${mer.provisional_mer.toFixed(2)}×`
                                          }
                                          description="Gross after discounts divided by ad spend. Unavailable when either is missing, spend is zero, or the ad accounts' days do not line up with the store's."
                                        />
                                      ))}
                                </div>
                              )}
                              {/* On screen only when it changes how the numbers read; a ready family's sources are in its note. */}
                              {(row.state !== "ready" || liveNeedsSource(row)) && (
                                <p className={liveNeedsSource(row) ? "text-sm" : "text-sm text-muted-foreground"}>
                                  {liveStatusLine(family, row)}
                                </p>
                              )}
                              {/* A family with no source has no source or freshness to describe. */}
                              {!(row.state === "unavailable" && liveNeedsSource(row)) && (
                                <Disclosure variant="note" summary="Source and freshness">
                                  {row.state === "ready" && row.sources && (
                                    <p>Sources: {liveSourceNames(row.sources)}.</p>
                                  )}
                                  <p>
                                    Queried {formatUtcObservation(row.queried_at.iso)}. Checked{" "}
                                    {row.checked_at ? formatUtcObservation(row.checked_at.iso) : "unknown"}. Last
                                    activity{" "}
                                    {row.last_activity_at ? formatUtcObservation(row.last_activity_at.iso) : "unknown"}.
                                  </p>
                                  {family === "ads" && (
                                    <p>
                                      Oldest complete capture:{" "}
                                      {row.published_capture_started_at
                                        ? formatUtcObservation(row.published_capture_started_at.iso)
                                        : "unknown"}
                                      . Account timezones: {row.source_timezones ?? "unknown"}. Ad spend counts each ad
                                      account&apos;s own day, which can start at a different hour than the store&apos;s.
                                    </p>
                                  )}
                                  <p>
                                    A recent check means the path is available, not that all events have arrived. Sales
                                    retain Shopify checkout tax treatment; refunds and edits settle in Core. Sessions
                                    and ads are independent of the sales-channel filter.
                                  </p>
                                </Disclosure>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </DataRegion>
                  </Suspense>
                </SectionBoundary>
              </section>
            ))}
            <section className="flex flex-col gap-3">
              <SectionHeader title="Sales through the day" />
              <SectionBoundary heading="Sales through the day" key={`pacing-${storeId}-${daysAgo}-${channels.join()}`}>
                <Suspense fallback={<LoadingState variant="chart" label="Loading sales through the day" />}>
                  <Pacing storeId={storeId} channels={channels} daysAgo={daysAgo} />
                </Suspense>
              </SectionBoundary>
            </section>
          </div>
        );
      }}
    </ReportPage>
  );
}
