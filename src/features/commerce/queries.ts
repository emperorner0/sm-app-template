import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { ReportFilters } from "@/lib/filters";
import { sampleCommerceRows, sampleWorklistOptions } from "./sample";
import type { CommerceModule, CommerceRows } from "./modules";
import { NO_WORKLIST_FILTERS, type Worklist, type WorklistFilters, type WorklistOption } from "./worklist-filters";

import { queryCommerceRows, queryWorklistOptions } from "./bigquery";

export async function getCommerceRows(
  module: CommerceModule,
  filters: ReportFilters,
  timeZone: string,
  today: string,
  worklist?: WorklistFilters,
): Promise<CommerceRows> {
  const access = await requireViewer({ storeId: filters.storeId });
  const applied = worklist ?? NO_WORKLIST_FILTERS;
  // Sample lists stay within a list's length (sample.test.ts), so they are never partial.
  if (access.mode === "sample") return { rows: sampleCommerceRows(module, filters, today, applied), truncated: false };
  return queryCommerceRows(module, filters, timeZone, today, applied);
}

/** The team, channel, priority or location values a worklist's filters offer for the store. */
export async function getWorklistOptions(
  worklist: Worklist,
  filters: ReportFilters,
  today: string,
): Promise<WorklistOption[]> {
  const access = await requireViewer({ storeId: filters.storeId });
  if (access.mode === "sample") return sampleWorklistOptions(worklist, filters, today);
  return queryWorklistOptions(worklist, filters);
}
