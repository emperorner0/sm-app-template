import Link from "next/link";
import { parseChoice } from "@/lib/filters";
import { MOVEMENTS, campaignKey, campaignMovement, selectedMovement, type Movement } from "./movement";
import { drillDown } from "@/lib/drill-down";
import type { Metadata } from "next";
import { Suspense } from "react";
import { appConfig } from "@/app.config";
import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { MetricChart } from "@/components/charts/metric-chart";
import { buildChartData, type PointValue } from "@/components/charts/chart-data";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { DataTable } from "@/components/patterns/data-table";
import { ChannelRosterFilter } from "@/components/patterns/channel-filter";
import { SelectFilter } from "@/components/patterns/select-filter";
import { AdNameFilter } from "@/components/patterns/ad-name-filter";
import { AdNameMatchesRegion } from "@/components/patterns/ad-name-matches";
import { serializeAdNameFilters } from "@/lib/ad-name-filters";
import { adPlatformLabel } from "@/lib/ad-platforms";
import { PlatformMark } from "@/components/patterns/platform-mark";
import { ReportControls } from "@/components/shell/report-controls";
import { ReportPage } from "@/components/shell/report-page";
import { toChartNumber } from "@/lib/data/decode";
import { decimalToNumber, fromUnits } from "@/lib/data/decimal";
import { periodStart, periodRange, TIME_GRAINS, type TimeGrain } from "@/lib/time-grain";
import { planRanges, slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { kpiPhonePairs, kpiStrip } from "@/components/patterns/kpi-card";
import { AdKpis } from "@/components/patterns/ad-kpis";
import { ComparisonCaption } from "@/components/patterns/comparison-caption";
import { datesInRange, withParams, type ReportDates, type SearchParams } from "@/lib/filters";
import {
  EMPTY_VALUE,
  formatCount,
  formatDay,
  formatDateRange,
  formatAttributedConversions,
  formatMoney,
  formatMoneyIn,
  moneyAxis,
  formatMultiple,
  formatPercent,
} from "@/lib/format";
import { MAX_NAMED_CHANNELS, channelChart, metricValue, type MetricValue } from "./chart";
import {
  PAID_METRICS,
  getSpendBreakdown,
  getPaidTrend,
  getPaidCampaigns,
  getPaidNames,
  getPaidSummary,
  campaignRatios,
  type CampaignRow,
  type CampaignData,
  type ChannelDay,
  type PaidMarketingFilters,
  type PaidMetric,
  type PaidSummary,
} from "./queries";
import { SpendBreakdownView } from "./breakdown";
import { BREAKDOWN_DIMENSIONS, paidMarketingOptions } from "./filters";
import { AD_RELATION, MAX_CAMPAIGNS } from "./rows";
import { Disclosure } from "@/components/ui/disclosure";
import { SectionHeader } from "@/components/patterns/section-header";

export const metadata: Metadata = { title: "Paid marketing" };

const PATHNAME = "/paid-marketing";
const METRIC_LABELS: Record<PaidMetric, string> = {
  spend: "Spend",
  impressions: "Impressions",
  clicks: "Clicks",
  conversions: "Platform-reported conversions",
  revenue: "Platform-reported revenue",
  roas: "Platform ROAS",
  cpo: "Cost / conversion",
};

export default async function PaidMarketingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { channel, grain, breakdown, names } = paidMarketingOptions(params);
  const nameKey = serializeAdNameFilters(names.rules);
  const movement = parseChoice(params, "movement", Object.keys(MOVEMENTS) as Movement[], "auto");

  return (
    <ReportPage
      dataStatusAfterControls
      sources={[
        {
          relation: AD_RELATION,
          scope:
            "Daily ad delivery aggregated by ad platform (source_system), campaign, or the selected spend dimension. Conversions and revenue use ad-platform attribution.",
        },
      ]}
      title="Paid marketing"
      description="Ad spend and results by platform and campaign."
      pathname={PATHNAME}
      params={params}
      chartParams={["metric"]}
      agentFilters={{
        channel,
        grain,
        breakdown,
        names: nameKey,
        movement,
      }}
      comparisons="deferred"
      agentOmissions={names.error ? ["Invalid name filters prevented this report from loading."] : []}
      comparisonLabel="Compare paid marketing with"
    >
      {({ filters, plan, planWithCoverage, params: applied, dates, timeZone, currency, dataStatus }) => {
        const paidFilters: PaidMarketingFilters = { ...filters, channel, names: names.rules };
        const priorRange = plan?.slots[0].range;
        const creativeLink = (campaign: CampaignRow) => creativeHref(campaign, paidFilters, dates, plan);
        const trend = names.error ? null : getPaidTrend(paidFilters);
        const campaigns = names.error ? null : getPaidCampaigns(paidFilters);
        const totals = names.error ? null : getPaidSummary(paidFilters, planRanges(plan));
        const spend = names.error ? null : getSpendBreakdown(paidFilters, breakdown, planRanges(plan));
        // Start independent reads together. Each region handles its own rejection when it renders.
        for (const read of [trend, campaigns, totals, spend]) read?.catch(() => undefined);
        // The two primary regions own their errors. Only request a baseline when we can use it.
        const prior =
          planWithCoverage && priorRange && campaigns && totals
            ? Promise.all([campaigns, totals, planWithCoverage]).then(
                ([data, summary, covered]) =>
                  data.campaigns.length && slotChanges(covered, summary.coverage)[0].show
                    ? getPaidCampaigns({ ...paidFilters, range: priorRange })
                    : null,
                () => null,
              )
            : null;
        prior?.catch(() => undefined); // The review region owns a failed baseline query.
        return (
          <>
            <ReportControls
              keepOpen={Boolean(names.error)}
              summary={[
                channel ? adPlatformLabel(channel) : "All ad platforms",
                TIME_GRAINS.find((item) => item.value === grain)?.label,
                names.rules.length > 0 &&
                  `${names.rules.length} name ${names.rules.length === 1 ? "filter" : "filters"}`,
              ]}
            >
              <div className="flex w-full flex-col gap-3">
                <AdNameFilter pathname={PATHNAME} params={applied} rules={names.rules} error={names.error} />
                {trend && (
                  <div className="flex flex-wrap items-end gap-4">
                    <SelectFilter name="grain" label="Trend interval" value={grain} options={[...TIME_GRAINS]} />
                    <ChannelRosterFilter
                      load={async () => [...new Set((await trend).map((day) => day.channel))].sort()}
                      value={channel}
                      name="channel"
                      label="Ad platform"
                      allLabel="All ad platforms"
                      loadingLabel="Loading ad platforms"
                      optionLabel={adPlatformLabel}
                    />
                  </div>
                )}
              </div>
            </ReportControls>
            {trend && campaigns && totals && spend && (
              <>
                {dataStatus}
                {names.rules.length > 0 && (
                  <Disclosure summary="Matching names">
                    <AdNameMatchesRegion
                      key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${channel}|${nameKey}`}
                      load={() => getPaidNames(paidFilters)}
                      rules={names.rules}
                    />
                  </Disclosure>
                )}
                <Suspense
                  key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${channel}|${plan?.slots[0].mode}|${plan?.slots[1].mode}|${nameKey}`}
                  fallback={<LoadingState variant="kpis" label="Loading paid marketing totals" />}
                >
                  <DataRegion
                    timestamp={timeZone}
                    showSampleTimestamp={false}
                    load={() => totals}
                    isEmpty={() => false}
                    emptyMessage="This store has no ad delivery in the selected dates."
                  >
                    {async (summary) => (
                      <PaidTotals summary={summary} plan={await planWithCoverage} currency={currency} />
                    )}
                  </DataRegion>
                </Suspense>
                <Suspense
                  key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${channel}|${nameKey}`}
                  fallback={<LoadingState variant="chart" label="Loading paid marketing" />}
                >
                  <DataRegion
                    timestamp={timeZone}
                    showSampleTimestamp={false}
                    load={() => trend}
                    isEmpty={(days) => !days.some((day) => !channel || day.channel === channel)}
                    emptyMessage={
                      names.rules.length
                        ? "No ad delivery matches these filters. Try editing or clearing a filter."
                        : "No ad delivery matches this ad platform and date range."
                    }
                    emptyAction={
                      names.rules.length
                        ? { href: withParams(PATHNAME, applied, { names: null }), label: "Clear name filters" }
                        : channel
                          ? { href: withParams(PATHNAME, applied, { channel: null }), label: "Show all ad platforms" }
                          : undefined
                    }
                    heading="Ad platform trend"
                  >
                    {(days) => <PaidTrend days={days} filters={paidFilters} grain={grain} currency={currency} />}
                  </DataRegion>
                </Suspense>
                <Suspense
                  key={`campaigns|${filters.storeId}|${filters.range.from}|${filters.range.to}|${channel}|${nameKey}`}
                  fallback={<LoadingState variant="table" label="Loading campaigns" />}
                >
                  <DataRegion
                    timestamp={timeZone}
                    showSampleTimestamp={false}
                    heading="Campaigns"
                    load={() => campaigns}
                    isEmpty={(data) => data.campaigns.length === 0}
                    emptyMessage="No campaign IDs match these filters."
                  >
                    {(data) => (
                      <>
                        {prior && priorRange && (
                          <Suspense fallback={<LoadingState variant="table" label="Checking campaign changes" />}>
                            <DataRegion
                              timestamp={timeZone}
                              showSampleTimestamp={false}
                              load={() => prior}
                              isEmpty={() => false}
                              emptyMessage="No matched campaigns."
                            >
                              {(baseline) => {
                                if (!baseline)
                                  return (
                                    <p className="text-sm text-muted-foreground">
                                      Campaign changes need comparable dates in both periods.
                                    </p>
                                  );
                                return (
                                  <CampaignReview
                                    matches={campaignMovement(data.campaigns, baseline.campaigns)}
                                    partial={baseline.campaignsTruncated || data.campaignsTruncated}
                                    movement={movement}
                                    comparedTo={formatDateRange(priorRange)}
                                    displayed={data.campaigns.length}
                                    creativeLink={creativeLink}
                                    applied={applied}
                                    currency={currency}
                                  />
                                );
                              }}
                            </DataRegion>
                          </Suspense>
                        )}
                        <CampaignTable
                          params={applied}
                          data={data}
                          filters={paidFilters}
                          dates={dates}
                          creativeLink={creativeLink}
                          currency={currency}
                        />
                      </>
                    )}
                  </DataRegion>
                </Suspense>
                {/* The breakdown's own control sits in its header, so it reads as scoped to this section. */}
                <section aria-labelledby="spend-breakdown-heading" className="mt-4 flex flex-col gap-3">
                  <SectionHeader
                    id="spend-breakdown-heading"
                    title="Spend breakdown"
                    actions={
                      <SelectFilter
                        name="breakdown"
                        label="Break down by"
                        value={breakdown}
                        options={[...BREAKDOWN_DIMENSIONS]}
                        inline
                      />
                    }
                  />
                  <Suspense
                    key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${channel}|${plan?.slots[0].mode}|${plan?.slots[1].mode}|${breakdown}|${nameKey}`}
                    fallback={<LoadingState variant="chart" label="Loading spend breakdown" />}
                  >
                    <DataRegion
                      timestamp={timeZone}
                      load={() => spend}
                      isEmpty={(data) => data.rows.length === 0}
                      emptyMessage="No spend rows match these filters."
                    >
                      {async (data) => (
                        <SpendBreakdownView
                          data={data}
                          filters={paidFilters}
                          dimension={breakdown}
                          plan={await planWithCoverage}
                          params={applied}
                          currency={currency}
                        />
                      )}
                    </DataRegion>
                  </Suspense>
                </section>
              </>
            )}
          </>
        );
      }}
    </ReportPage>
  );
}

/** The scope's KPIs against each comparison, both shown as numbers; the breakdown's switch picks the one its chart draws. */
function PaidTotals({
  summary,
  plan,
  currency,
}: {
  summary: PaidSummary;
  plan?: ComparisonPlan;
  currency: string | null;
}) {
  if (!summary.totals) return null;
  const changes = plan ? slotChanges(plan, summary.coverage) : null;
  return (
    <div className="flex flex-col gap-4">
      {plan && <ComparisonCaption plan={plan} issues={changes?.map((change) => change.issue)} switchable={false} />}
      <section aria-label="Paid marketing totals" className={`${kpiStrip} ${kpiPhonePairs} xl:grid-cols-4`}>
        <AdKpis totals={summary.totals} plan={plan} changes={changes} money={formatMoneyIn(currency)} />
      </section>
    </div>
  );
}

/** Each measure's unit: how its values read, and whether its chart axis carries the currency symbol. */
const METRIC_UNITS: Record<PaidMetric, "money" | "multiple" | "conversions" | "count"> = {
  spend: "money",
  impressions: "count",
  clicks: "count",
  conversions: "conversions",
  revenue: "money",
  roas: "multiple",
  cpo: "money",
};

function point(value: MetricValue, currency: string | null, metric: PaidMetric): PointValue {
  const number = typeof value === "number" ? value : null;
  switch (METRIC_UNITS[metric]) {
    case "money":
      // Spend arrives as exact NUMERIC text; revenue and cost per conversion as numbers.
      return typeof value === "string"
        ? { value: decimalToNumber(value), display: formatMoney(value, currency) }
        : { value: number, display: formatMoney(number, currency) };
    case "multiple":
      return { value: number, display: formatMultiple(number) };
    case "conversions":
      return { value: number, display: formatAttributedConversions(number) };
    case "count": {
      const count = typeof value === "bigint" ? value : number;
      return { value: count, display: count === null ? EMPTY_VALUE : formatCount(count) };
    }
  }
}

function CampaignReview({
  matches,
  partial,
  movement: requested,
  comparedTo,
  displayed,
  creativeLink,
  applied,
  currency,
}: {
  matches: ReturnType<typeof campaignMovement>;
  partial: boolean;
  movement: Movement | "auto";
  comparedTo: string;
  displayed: number;
  creativeLink: CreativeLink;
  applied: SearchParams;
  currency: string | null;
}) {
  const movement = selectedMovement(requested, matches);
  const selected = matches.filter((m) => m.group === movement);
  const groups = (Object.keys(MOVEMENTS) as Movement[]).map((key) => {
    const entries = matches.filter((m) => m.group === key);
    return { key, count: entries.length, spend: partial ? null : entries.reduce((sum, entry) => sum + entry.now, 0n) };
  });
  const largest = groups.reduce((max, { spend }) => (spend !== null && spend > max ? spend : max), 0n);
  return (
    <section id="campaign-movement" className="scroll-mt-20 space-y-4 rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <SectionHeader
        title="How did campaign spend and ROAS change?"
        description={
          <>
            {matches.length} of {displayed} displayed campaigns had positive spend and reported ROAS in both periods.
            Baseline {comparedTo}. {partial && "One or both lists are capped. Counts reflect displayed matches only."}
          </>
        }
      />
      {matches.length > 0 && (
        <nav
          aria-label="Campaign movement"
          className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:auto-cols-fr xl:grid-flow-col xl:grid-cols-none"
        >
          {groups.map(({ key, count, spend }) => {
            if (key === "steady" && !count && movement !== key) return null;
            const active = movement === key;
            return (
              <Link
                key={key}
                prefetch={false}
                aria-current={active ? "true" : undefined}
                href={withParams(PATHNAME, applied, { movement: key }) + "#campaign-movement"}
                className="min-w-0 rounded-lg border p-3 text-sm transition-colors hover:bg-muted aria-current:border-primary aria-current:bg-accent aria-current:text-accent-foreground"
              >
                <span className="block font-medium">{MOVEMENTS[key]}</span>
                <strong className="my-1 block text-xl tracking-tight wrap-anywhere tabular-nums">
                  {spend === null ? count : count ? formatMoney(fromUnits(spend), currency) : "—"}
                </strong>
                {spend !== null && largest > 0n && (
                  <span aria-hidden className="my-2 block h-1.5 rounded-full bg-muted-foreground/15">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: Number((spend * 10000n) / largest) / 100 + "%" }}
                    />
                  </span>
                )}
                <span className="text-xs">
                  {partial ? "Displayed " : count + " "}
                  {count === 1 ? "campaign" : "campaigns"}
                  {!partial && " · current spend"}
                </span>
              </Link>
            );
          })}
        </nav>
      )}
      {selected.length ? (
        <DataTable
          key={movement}
          stackOnMobile
          caption={MOVEMENTS[movement]}
          pageSize={5}
          columns={[
            { key: "campaign", header: "Campaign" },
            { key: "spend", header: "Spend change", align: "right" },
            { key: "roas", header: "ROAS change", align: "right" },
            { key: "current", header: "Platform ROAS", align: "right" },
            { key: "conversions", header: "Conversions", align: "right" },
          ]}
          rows={selected.map(({ id, row, spendChange, roasChange, roas }) => ({
            id,
            cells: {
              campaign: {
                display: row.campaignName ?? row.campaignId,
                leading: <PlatformMark platform={row.channel} />,
                secondary: adPlatformLabel(row.channel),
                href: creativeLink(row),
              },
              spend: {
                display: (spendChange > 0n ? "+" : "") + formatMoney(fromUnits(spendChange), currency),
                sort: spendChange,
              },
              roas: {
                display: (roasChange > 0 ? "+" : "") + formatMultiple(roasChange),
                sort: roasChange,
                tone: roasChange > 0 ? "good" : roasChange < 0 ? "bad" : undefined,
              },
              current: { display: formatMultiple(roas), sort: roas },
              conversions: {
                display: formatAttributedConversions(row.conversions),
                sort: row.conversions,
              },
            },
          }))}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          {matches.length
            ? "No displayed matches in this group."
            : "No comparable campaigns in the displayed lists. Check the dates and filters."}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Matched by platform and campaign ID. Changes use platform attribution. Check conversion volume and the reporting
        window before reallocating spend.
      </p>
    </section>
  );
}

type CreativeLink = (campaign: CampaignRow) => string | undefined;

function creativeHref(campaign: CampaignRow, filters: PaidMarketingFilters, dates: ReportDates, plan?: ComparisonPlan) {
  const hasCreatives = appConfig.nav.some((item) => item.href === "/creatives");
  return hasCreatives
    ? (drillDown(
        {
          store: filters.storeId,
          dates: dates.live,
          comparison: plan?.slots[0].mode,
          comparison2: plan?.slots[1].mode,
          dateBasis: "ad-date",
          population: "platform delivery",
          filters: {
            channel: campaign.channel,
            campaign: campaign.campaignId,
            names: serializeAdNameFilters(filters.names ?? []),
          },
        },
        {
          pathname: "/creatives",
          supportsComparison: true,
          dateBasis: "ad-date",
          population: "platform delivery",
          filters: { channel: "channel", campaign: "campaign", names: "names" },
          required: { view: "returns" },
        },
      ).href ?? undefined)
    : undefined;
}

function PaidTrend({
  days,
  filters,
  grain,
  currency,
}: {
  days: ChannelDay[];
  filters: PaidMarketingFilters;
  grain: TimeGrain;
  currency: string | null;
}) {
  const { series, byDate, folded } = channelChart(days, filters.channel, grain);
  const periods = [...new Set(datesInRange(filters.range).map((date) => periodStart(date, grain)))];
  // Every measure travels with the page, so the chart's menu switches without a request.
  const metrics = PAID_METRICS.map((metric) => ({
    key: metric,
    label: METRIC_LABELS[metric],
    valueFormat: METRIC_UNITS[metric] === "money" ? moneyAxis(currency) : ("number" as const),
    series,
    ...buildChartData(
      periods.map((date) => {
        const values: Record<string, PointValue> = {};
        for (const item of series)
          values[item.key] = point(metricValue(byDate.get(date)?.get(item.key), metric), currency, metric);
        return {
          label: grain === "day" ? formatDay(date) : formatDateRange(periodRange(date, grain, filters.range)),
          values,
        };
      }),
    ),
  }));

  return (
    <MetricChart
      param="metric"
      metrics={metrics}
      titleSuffix="by ad platform over time"
      description={
        folded && !filters.channel
          ? `The ${MAX_NAMED_CHANNELS} largest ad platforms by impressions are named; the rest are combined as Other.`
          : undefined
      }
      kind="line"
      categoryHeader="Date"
    />
  );
}

function CampaignTable({
  params,
  data,
  filters,
  dates,
  creativeLink,
  currency,
}: {
  params: SearchParams;
  data: CampaignData;
  filters: PaidMarketingFilters;
  dates: ReportDates;
  creativeLink: CreativeLink;
  currency: string | null;
}) {
  const money = formatMoneyIn(currency);
  const hasCreatives = appConfig.nav.some((item) => item.href === "/creatives");
  return (
    <section aria-labelledby="campaigns-heading" className="flex flex-col gap-3">
      <SectionHeader
        id="campaigns-heading"
        title={`Campaigns${filters.channel ? ` in ${adPlatformLabel(filters.channel)}` : ""}`}
        actions={
          <a
            href={withParams(
              `${PATHNAME}/export`,
              {},
              {
                store: filters.storeId,
                ...dates.fixed,
                channel: filters.channel,
                names: serializeAdNameFilters(filters.names ?? []),
              },
            )}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Download aria-hidden /> Download CSV
          </a>
        }
      />
      <DataTable
        stackOnMobile
        caption="Campaigns by spend"
        truncated={data.campaignsTruncated}
        columns={[
          { key: "campaign", header: "Campaign" },
          { key: "channel", header: "Ad platform" },
          { key: "spend", header: "Spend", align: "right" },
          { key: "conversions", header: "Conversions", align: "right" },
          { key: "roas", header: "Platform ROAS", align: "right" },
          { key: "impressions", header: "Impressions", align: "right" },
          { key: "clicks", header: "Clicks", align: "right" },
          { key: "ctr", header: "CTR", align: "right" },
          { key: "cpc", header: "CPC", align: "right" },
        ]}
        rows={data.campaigns.map((campaign) => {
          const spend = decimalToNumber(campaign.spend);
          const impressions = campaign.impressions === null ? null : toChartNumber(campaign.impressions);
          const clicks = campaign.clicks === null ? null : toChartNumber(campaign.clicks);
          const { ctr, cpc, roas } = campaignRatios(campaign);
          return {
            id: campaignKey(campaign),
            cells: {
              campaign: {
                display: campaign.campaignName ?? campaign.campaignId,
                href: creativeLink(campaign),
              },
              channel: {
                display: adPlatformLabel(campaign.channel),
                href: withParams(PATHNAME, params, { channel: campaign.channel }),
                leading: <PlatformMark platform={campaign.channel} />,
              },
              spend: { display: money(campaign.spend), sort: spend },
              impressions: { display: formatCount(campaign.impressions), sort: impressions },
              clicks: { display: formatCount(campaign.clicks), sort: clicks },
              ctr: { display: formatPercent(ctr), sort: ctr },
              cpc: { display: money(cpc), sort: cpc },
              conversions: {
                display: formatAttributedConversions(campaign.conversions),
                sort: campaign.conversions,
              },
              roas: { display: formatMultiple(roas), sort: roas },
            },
          };
        })}
      />
      <Disclosure summary="About these numbers" variant="note">
        <div data-metric-definition="Paid marketing metrics" className="max-w-prose space-y-2">
          <p>
            Platform attribution can overlap across ad platforms. ROAS is attributed revenue / spend; cost per
            conversion is spend / platform conversions. Ratios use summed inputs within each interval, including Other.
            Missing or zero denominators stay unavailable.
          </p>
          <p>
            Weekly intervals start on Monday and monthly intervals follow the calendar. Boundary intervals include only
            the selected dates; missing observations are not filled with zeros.
          </p>
          <p>
            CSV includes all loaded campaigns, up to {MAX_CAMPAIGNS}, with raw values and a partial-results flag.
            {hasCreatives &&
              " Select an ad platform, then a campaign to inspect its creatives. Campaign links preserve dates, comparisons and name filters."}{" "}
            Spend without a campaign ID appears as (none) in the spend breakdown by campaign.
          </p>
        </div>
      </Disclosure>
    </section>
  );
}
