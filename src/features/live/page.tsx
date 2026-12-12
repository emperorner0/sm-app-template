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
import { formatCount, formatMoney, formatUtcObservation, formatLabel, formatHourOffset } from "@/lib/format";
import { single, withParams, type SearchParams } from "@/lib/filters";
import { liveContract, relations, type Family } from "./sql";
import { getLiveFamily, getLivePacing, getLiveMer } from "./queries";
import type { PacingRow } from "./rows";
import { requireViewer } from "@/lib/auth/require-viewer";
import { LiveRefresh } from "./refresh";
export const metadata: Metadata = { title: "Today (Live)" };
const headings = { orders: "Sales", sessions: "Sessions", ads: "Account-date spend" };

export function buildPacingCurve(liveRows: readonly PacingRow[], coreRows: readonly PacingRow[]): ChartDatum[] {
  const points = new Map<string, ChartDatum>();
  const usedLabels = new Set<string>();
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
      {live.status === "rejected" && <p role="alert">Live pacing is unavailable. Refresh to retry.</p>}
      {core.status === "rejected" && <p role="alert">Settled history is unavailable. Refresh to retry.</p>}
      {stores.length === 0 && <p>Live pacing is unavailable for this selection.</p>}
      {stores.map((store) => {
        const liveRows = live.status === "fulfilled" ? live.value.rows.filter((row) => row.smcid === store.id) : [];
        const coreRows = core.status === "fulfilled" ? core.value.rows.filter((row) => row.smcid === store.id) : [];
        const comparisonDate = coreRows[0]?.date;
        const curveData = buildPacingCurve(liveRows, coreRows);
        return (
          <div key={store.id} className="space-y-4">
            {core.status === "fulfilled" && !core.value.rows.some((row) => row.smcid === store.id) && (
              <p>Settled history is not yet confirmed for {store.label}.</p>
            )}
            <ChartCard
              key={store.id}
              title={`${store.label}: gross after discounts`}
              kind="line"
              categoryHeader="Local hour"
              description={`Today versus settled ${daysAgo === 1 ? "yesterday" : "same weekday last week"}${comparisonDate ? ` (${comparisonDate})` : ""}, through the current local wall-clock time. Latest hour is partial.`}
              series={[
                { key: "live", label: "Today · provisional", color: "var(--chart-1)" },
                { key: "core", label: "Settled history", color: "var(--chart-2)", dashed: true },
              ]}
              data={curveData}
            />
            <ChartCard
              title={`${store.label}: cumulative orders`}
              kind="line"
              categoryHeader="Local hour"
              description={`Same local cutoff${comparisonDate ? `; settled comparison ${comparisonDate}` : ""}.`}
              series={[
                { key: "live_orders", label: "Today · provisional", color: "var(--chart-1)" },
                { key: "core_orders", label: "Settled history", color: "var(--chart-2)", dashed: true },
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
      description="Live · provisional. Compare today's activity with settled history."
      pathname="/live"
      params={params}
      dates={false}
      allStores={all}
      showDataStatus={false}
      freshnessNote="Live freshness and source status are shown per family above."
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
              <section key={family}>
                <SectionHeader title={headings[family]} />
                <SectionBoundary heading={headings[family]} key={`${family}-${storeId}-${channels.join()}`}>
                  <Suspense fallback={<LoadingState variant="kpis" label={`Loading ${headings[family]}`} />}>
                    <DataRegion
                      load={() => getLiveFamily(storeId, family, channels)}
                      timestamp={timeZone}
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
                                      />
                                    );
                                  })}
                              </div>
                              <p className="text-sm text-muted-foreground">
                                {formatLabel(row.state)} · {row.sources ?? "Source unavailable"}
                                {row.reason ? ` · ${formatLabel(row.reason)}` : ""}
                              </p>
                              <Disclosure variant="note" summary="Source and freshness">
                                <p>
                                  Queried {formatUtcObservation(row.queried_at.iso)}. Checked{" "}
                                  {row.checked_at ? formatUtcObservation(row.checked_at.iso) : "unknown"}. Last activity{" "}
                                  {row.last_activity_at ? formatUtcObservation(row.last_activity_at.iso) : "unknown"}.
                                </p>
                                {family === "ads" && (
                                  <p>
                                    Oldest complete capture:{" "}
                                    {row.published_capture_started_at
                                      ? formatUtcObservation(row.published_capture_started_at.iso)
                                      : "unknown"}
                                    . Account timezones: {row.source_timezones ?? "unknown"}.
                                  </p>
                                )}
                                <p>
                                  A recent check means the path is available, not that all events have arrived. Sales
                                  retain Shopify checkout tax treatment; refunds and edits settle in Core. Sessions and
                                  ads are independent of the sales-channel filter.
                                </p>
                              </Disclosure>
                            </div>
                          ))}
                        </div>
                      )}
                    </DataRegion>
                  </Suspense>
                </SectionBoundary>
              </section>
            ))}
            <SectionBoundary heading="Provisional MER" key={`mer-${storeId}-${channels.join()}`}>
              <Suspense fallback={<LoadingState variant="kpis" label="Loading MER" />}>
                <DataRegion
                  load={() => getLiveMer(storeId, channels)}
                  timestamp={timeZone}
                  isEmpty={(data) => data.rows.length === 0}
                  emptyMessage="Provisional MER is unavailable for this selection."
                >
                  {({ rows, stores }) => (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {rows.map((row) => (
                        <KpiCard
                          key={row.smcid}
                          label={`${all ? (stores.find((store) => store.id === row.smcid)?.label ?? row.smcid) + ": " : ""}Provisional MER`}
                          value={row.provisional_mer === null ? "Unavailable" : `${row.provisional_mer.toFixed(2)}×`}
                          description={`Gross after discounts divided by spend. Withheld for missing money, zero spend or incompatible date boundaries. Spend capture: ${row.published_capture_started_at ? formatUtcObservation(row.published_capture_started_at.iso) : "unknown"}.`}
                        />
                      ))}
                    </div>
                  )}
                </DataRegion>
              </Suspense>
            </SectionBoundary>
            <SectionBoundary heading="Sales pacing" key={`pacing-${storeId}-${daysAgo}-${channels.join()}`}>
              <Suspense fallback={<LoadingState variant="chart" label="Loading pacing" />}>
                <Pacing storeId={storeId} channels={channels} daysAgo={daysAgo} />
              </Suspense>
            </SectionBoundary>
          </div>
        );
      }}
    </ReportPage>
  );
}
