import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { parseChoice, type ReportFilters, type SearchParams } from "@/lib/filters";
import type { BaselineRanges } from "@/lib/comparison";
import type { UncreditedReason } from "./health-rows";
import {
  queryExamples,
  queryComparison,
  queryAds,
  queryCredit,
  queryDays,
  queryDepth,
  queryHealth,
  queryHealthTags,
  querySpend,
} from "./bigquery";
import { MIN_VALUE_CHOICES, MTA_DIMENSIONS, type MtaDimension } from "./rows";
import { sampleAds, sampleCredit, sampleDays, sampleDepth } from "./sample";
import { sampleExamples, sampleComparison, sampleHealth, sampleHealthTags, sampleSpend } from "./health-sample";
import { orderScope, type OrderScope } from "@/lib/attribution-scope";

/** The model sections' filters: which dimension, and the fewest distinct values a journey touched. */
export type ModelFilters = HealthFilters & { dimension: MtaDimension; minValues: number };

export function mtaOptions(params: SearchParams) {
  return {
    ...orderScope(params),
    dimension: parseChoice(
      params,
      "dimension",
      MTA_DIMENSIONS.map((item) => item.value),
      "marketing_channel",
    ),
    minValues: Number(parseChoice(params, "min", MIN_VALUE_CHOICES, "1")),
  };
}

/** Shared order selection for Health, model results and Compare. */
export type HealthFilters = ReportFilters & OrderScope;

/** Attribution health for the selected dates and each comparison period the plan names. */
export async function getHealth(filters: HealthFilters, baselines: BaselineRanges) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryHealth(filters, baselines) : sampleHealth(filters, baselines);
}

/** The tags behind the orders no channel rule matched or the models leave out, in the selected dates. */
export async function getHealthTags(filters: HealthFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryHealthTags(filters) : sampleHealthTags(filters);
}

export async function getSpend(filters: ReportFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? querySpend(filters) : sampleSpend(filters);
}

export async function getDepth(filters: ModelFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryDepth(filters) : sampleDepth(filters);
}

export async function getCredit(filters: ModelFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryCredit(filters) : sampleCredit(filters);
}

export async function getDays(filters: ModelFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryDays(filters) : sampleDays(filters);
}

export async function getAds(filters: ReportFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryAds(filters) : sampleAds(filters);
}

export async function getExamples(filters: HealthFilters, reason: UncreditedReason) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryExamples(filters, reason) : sampleExamples(filters, reason);
}
export async function getComparison(filters: HealthFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryComparison(filters) : sampleComparison(filters);
}
