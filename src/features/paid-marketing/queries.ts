/**
 * Paid marketing's data contract, from rpt_ad_performance_daily (grain: ad
 * by day). Two reads: platform-by-day series for every ad platform, and a
 * campaign breakdown filtered to one platform or all. Money is in the
 * warehouse's reporting currency. `channel` is the ad platform
 * (source_system, src/lib/ad-platforms.ts), not the relation's sm_channel.
 */
import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { AdNameMatches, AdNameRule } from "@/lib/ad-name-filters";
import { queryAdNameMatches } from "@/lib/data/ad-name-matches.server";
import type { ReportFilters } from "@/lib/filters";
import type { z } from "zod";
import type { SpendBreakdownRow } from "./rows";
import { decimalToNumber, ratio } from "@/lib/data/decimal";
import { toChartNumber } from "@/lib/data/decode";
import { queryPaidCampaigns, queryPaidTrend, queryPaidSummary, querySpendBreakdown } from "./bigquery";
import { samplePaidMarketing, samplePaidSummary, sampleSpendBreakdown, samplePaidNames } from "./sample";
import type { BaselineRanges, PeriodCoverage } from "@/lib/comparison";
import type { AdPeriods } from "@/lib/ad-totals";
import type { BreakdownDimension } from "./filters";

export type SpendBreakdown = { rows: z.output<typeof SpendBreakdownRow>[]; hasMore: boolean };

/** The page's KPIs: the store, ad platform and name scope summed in each period; null without delivery. */
export type PaidSummary = { totals: AdPeriods | null; coverage: PeriodCoverage | null };

export async function getPaidSummary(filters: PaidMarketingFilters, baselines: BaselineRanges): Promise<PaidSummary> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryPaidSummary(filters, baselines) : samplePaidSummary(filters, baselines);
}

export async function getSpendBreakdown(
  filters: PaidMarketingFilters,
  dimension: BreakdownDimension,
  baselines: BaselineRanges,
): Promise<SpendBreakdown> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live"
    ? querySpendBreakdown(filters, dimension, baselines)
    : sampleSpendBreakdown(filters, dimension, baselines);
}

export const PAID_METRICS = ["spend", "impressions", "clicks", "conversions", "revenue", "roas", "cpo"] as const;
export type PaidMetric = (typeof PAID_METRICS)[number];

export type AdMeasures = {
  /** NUMERIC, exact decimal text: SUM(ad_spend). */
  spend: string | null;
  impressions: bigint | null;
  clicks: bigint | null;
  /** FLOAT64: platform-reported, can be fractional. */
  conversions: number | null;
  /** FLOAT64, attributed by the ad platform. */
  platformRevenue: number | null;
};

export type ChannelDay = AdMeasures & { channel: string; date: string };
export type CampaignRow = AdMeasures & {
  campaignId: string;
  campaignName: string | null;
  channel: string;
};

export type PaidMarketingFilters = ReportFilters & { channel: string | null; names?: AdNameRule[] };

export type CampaignData = {
  campaigns: CampaignRow[];
  campaignsTruncated: boolean;
};

/** Ratios use the same totals in the report and download; missing or unsafe inputs stay missing. */
export function campaignRatios(row: CampaignRow) {
  const spend = decimalToNumber(row.spend);
  const impressions = row.impressions === null ? null : toChartNumber(row.impressions);
  const clicks = row.clicks === null ? null : toChartNumber(row.clicks);
  return { ctr: ratio(clicks, impressions), cpc: ratio(spend, clicks), roas: ratio(row.platformRevenue, spend) };
}

export async function getPaidTrend(filters: PaidMarketingFilters): Promise<ChannelDay[]> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryPaidTrend(filters) : samplePaidMarketing(filters).channelDays;
}

export async function getPaidCampaigns(filters: PaidMarketingFilters): Promise<CampaignData> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryPaidCampaigns(filters) : samplePaidMarketing(filters);
}

export async function getPaidNames(filters: PaidMarketingFilters): Promise<AdNameMatches> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryAdNameMatches(filters, false) : samplePaidNames(filters);
}
