/**
 * What one request carries into the data layer: a correlation id for its log
 * lines, whether it must bypass the query cache, and which cached results it
 * has been served so far, so a page can say how old they are.
 *
 * requireViewer() creates one per request and hands it to the Warehouse. Only
 * the Refresh button's server action sets the bypass (src/lib/refresh.ts), for
 * the page render its own response carries.
 */
import { supportRequestId } from "./warehouse-error";

export type CacheProvenance = {
  /** Origin completion time of the oldest cached data result served in this request, or null. */
  oldestQueriedAt: string | null;
  /** The same for configuration (the store list, columns, definitions), once the cache served any. */
  oldestConfigurationQueriedAt?: string;
  /** A served data entry failed its previous background refresh on this worker. */
  refreshFailed?: boolean;
  servedFromCache: number;
};

export type RequestContext = {
  /** A per-request id, logged as app_request_id on every query line. Never a session or viewer id. */
  id: string;
  /** This request is a Refresh: read nothing from the cache, store what the warehouse returns. */
  bypassCache: boolean;
  provenance: CacheProvenance;
};

/** `gatewayRequestId` is SourceMedium's gateway id for this request; anything but a UUID is ignored. */
export function newRequestContext(gatewayRequestId?: string | null): RequestContext {
  return {
    id: supportRequestId(gatewayRequestId) ?? crypto.randomUUID(),
    bypassCache: false,
    provenance: { oldestQueriedAt: null, servedFromCache: 0 },
  };
}

/** Records that a cached result was served, keeping the oldest origin time of data and of configuration. */
export function recordCachedResult(context: RequestContext, queriedAt: string, configuration: boolean): void {
  const provenance = context.provenance;
  provenance.servedFromCache += 1;
  if (configuration) {
    if (!provenance.oldestConfigurationQueriedAt || queriedAt < provenance.oldestConfigurationQueriedAt)
      provenance.oldestConfigurationQueriedAt = queriedAt;
  } else if (provenance.oldestQueriedAt === null || queriedAt < provenance.oldestQueriedAt)
    provenance.oldestQueriedAt = queriedAt;
}
