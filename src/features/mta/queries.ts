import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { parseChoice, type ReportFilters, type SearchParams } from "@/lib/filters";
import { queryAds, queryCredit, queryDays, queryDepth, queryHealth } from "./bigquery";
import { MIN_VALUE_CHOICES, MTA_DIMENSIONS, type MtaDimension } from "./rows";
import { sampleAds, sampleCredit, sampleDays, sampleDepth, sampleHealth } from "./sample";

/** The model sections' filters: which dimension, and the fewest distinct values a journey touched. */
export type ModelFilters = ReportFilters & { dimension: MtaDimension; minValues: number };

export function mtaOptions(params: SearchParams) {
  return {
    dimension: parseChoice(
      params,
      "dimension",
      MTA_DIMENSIONS.map((item) => item.value),
      "marketing_channel",
    ),
    minValues: Number(parseChoice(params, "min", MIN_VALUE_CHOICES, "1")),
  };
}

export async function getHealth(filters: ReportFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryHealth(filters) : sampleHealth(filters);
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
