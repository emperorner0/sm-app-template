import "server-only";
import { cache } from "react";
import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { VALID_SALES_CHANNELS } from "@/lib/sales-channels";
import { queryRetention, queryRetentionSegments } from "./bigquery";
import { sampleRetention, sampleRetentionSegments } from "./sample";
import type { RetentionRowData } from "./rows";
import type { AcquisitionDimension } from "./filters";

export type RetentionFilters = {
  storeId: string;
  asOf: string;
  dimension?: AcquisitionDimension;
  segment?: string | null;
};
export type RetentionSegmentFilters = RetentionFilters & { channel: string; search: string };
export type RetentionSegments = { values: string[]; truncated: boolean };
export async function getRetention(filters: RetentionFilters): Promise<RetentionRowData[]> {
  await requireViewer({ storeId: filters.storeId });
  const dimension = filters.dimension ?? "no_filters";
  const segment = dimension === "no_filters" ? "" : (filters.segment ?? "");
  if (dimension !== "no_filters" && !segment) return [];
  return retentionSlice(filters.storeId, filters.asOf, dimension, segment);
}

/** A slice's cohorts, read once per request: the channel list reads the same unsegmented rows as the report. */
const retentionSlice = cache(
  async (
    storeId: string,
    asOf: string,
    dimension: AcquisitionDimension,
    segment: string,
  ): Promise<RetentionRowData[]> => {
    const access = await requireViewer({ storeId });
    const filters = { storeId, asOf, dimension, segment: segment || null };
    return access.mode === "live" ? queryRetention(filters) : sampleRetention(filters);
  },
);

/**
 * The store's acquisition channels in the observation window: those of its unsegmented cohorts, which the
 * report loads anyway (every cohort has an age-zero row), so no separate scan of the relation lists them.
 */
export const getRetentionChannels = cache(async (storeId: string, asOf: string): Promise<string[]> => {
  await requireViewer({ storeId });
  const rows = await getRetention({ storeId, asOf });
  return [...new Set(rows.map((row) => row.channel))].sort();
});

/**
 * The channel cohorts start on when a link names none: the configured default
 * channel the store has cohorts for, else the first it has in the catalog's
 * valid-channel order (Online DTC first), else its first. Never guessed from size.
 */
export function defaultAcquisitionChannel(channels: readonly string[]): string {
  return (
    [...appConfig.defaultSalesChannels, ...VALID_SALES_CHANNELS].find((channel) => channels.includes(channel)) ??
    channels[0] ??
    "online_dtc"
  );
}

export async function getRetentionSegments(filters: RetentionSegmentFilters): Promise<RetentionSegments> {
  const access = await requireViewer({ storeId: filters.storeId });
  if (!filters.dimension || filters.dimension === "no_filters") return { values: [], truncated: false };
  return access.mode === "live" ? queryRetentionSegments(filters) : sampleRetentionSegments(filters);
}
