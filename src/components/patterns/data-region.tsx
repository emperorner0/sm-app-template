/**
 * Loads one region's data on the server and renders the matching state.
 * Wrap it in <Suspense fallback={<LoadingState .../>}> for the loading state.
 *
 * Expected warehouse failures render their remedy here, on the server, so
 * the copy is never redacted. Anything else (a bug, a denied viewer, bad
 * configuration) is rethrown to the nearest error boundary: a report section
 * wraps its region in SectionBoundary so one failure stays in that section.
 */
import { WarehouseError } from "@/lib/data/warehouse-error";
import { requireViewer } from "@/lib/auth/require-viewer";
import { formatInstant } from "@/lib/format";
import { CachedFrom } from "./cached-results-note";
import { EmptyState, WarehouseErrorState } from "./data-states";

/** A report section's missing-data state, from ReportContext.missingSection. */
export type RegionMissing = {
  notice: React.ReactNode;
  /** The source is not published or lacks a required field, so a failed load is explained by the notice. */
  absent: boolean;
};

export async function DataRegion<T>({
  load,
  isEmpty,
  emptyMessage,
  emptyAction,
  timestamp,
  showSampleTimestamp = true,
  errorContent,
  heading,
  missing,
  children,
}: {
  load: () => Promise<T>;
  isEmpty: (data: T) => boolean;
  emptyMessage: string;
  /** A link that widens or clears the filter behind an empty result. */
  emptyAction?: { href: string; label: string };
  /**
   * The store's time zone (ReportContext.timeZone) to show the load time in,
   * or false for a region that loads filter options, or whose load a later
   * region on the view waits for and stamps (one load time per view).
   */
  timestamp: string | false;
  /** A sample report can identify its synthetic load once while live regions retain their own cache provenance. */
  showSampleTimestamp?: boolean;
  /** Keep applied form controls available when their options query fails. The error still renders. */
  errorContent?: React.ReactNode;
  /** The section title, kept above an empty or failed load; loaded content shows its own. */
  heading?: string;
  /**
   * Readiness for the region's source. Loaded rows always render, even when the
   * dictionary reported none; the notice replaces an empty result, or a failed
   * load when the source is absent. Start it beside `load`, never after it.
   */
  missing?: Promise<RegionMissing | null>;
  children: (data: T) => React.ReactNode;
}) {
  const access = await requireViewer();
  const title = heading && <h2 className="text-lg font-semibold">{heading}</h2>;
  let data: T;
  try {
    data = await load();
  } catch (error) {
    if (!(error instanceof WarehouseError)) throw error;
    const unavailable = await missing;
    if (unavailable?.absent) return unavailable.notice;
    const failure = (
      <>
        <WarehouseErrorState error={error} />
        {errorContent}
      </>
    );
    return title ? (
      <div className="flex flex-col gap-3">
        {title}
        {failure}
      </div>
    ) : (
      failure
    );
  }
  const empty = isEmpty(data);
  const unavailable = empty ? await missing : null;
  if (unavailable) return unavailable.notice;
  // Stamp only successful loads, including empty results, after every query and decoder finishes.
  const completedAt = new Date().toISOString();
  // Results the query cache served this request so far: the region says how old the oldest may be.
  const cached = access.mode === "live" ? access.request.provenance : null;
  return (
    <div className="flex flex-col gap-3">
      {empty && title}
      {empty ? <EmptyState message={emptyMessage} action={emptyAction} /> : children(data)}
      {timestamp !== false && (access.mode === "live" || showSampleTimestamp) && (
        <p className="text-xs text-muted-foreground">
          {access.mode === "live" ? "Loaded at " : "Sample loaded at "}
          <time dateTime={completedAt} data-slot="data-loaded-at">
            {formatInstant(completedAt, timestamp, true)}
          </time>
          {cached?.oldestQueriedAt && (
            <>
              {". "}
              <CachedFrom at={cached.oldestQueriedAt} timeZone={timestamp} refreshFailed={cached.refreshFailed} />
            </>
          )}
        </p>
      )}
    </div>
  );
}
