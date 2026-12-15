/**
 * How long each kind of query result may be reused (docs/data.md#the-query-cache).
 *
 * A query opts in with `cache: CACHE_POLICY.<kind>` on its QueryRequest. No
 * field means the result is never stored, which is the right default for
 * anything that lists individual orders, customers or evidence rows.
 *
 * A stored result is fresh for `maxAgeSeconds`: it is served as is. For
 * `staleSeconds` after that it is still served at once, labeled with when it
 * was queried, while one background run replaces it; a request after both
 * windows waits for the warehouse. "Refresh data" bypasses the cache for the
 * request that follows it.
 *
 * These are product policies about how old a repeated read may be, not
 * statements about warehouse freshness; a historical period gets the same
 * policy as the current one because backfills and refunds change it too.
 * Configuration (columns, zones, definitions, the store list) may be served
 * for a day while it refreshes; data for 12 hours. SourceMedium delivers data
 * daily, so a result from earlier the same day usually still matches, and
 * hosted apps are visited in sessions hours apart: a one-hour window left most
 * first views after a quiet spell waiting on a cold render.
 */
export type CachePolicy = {
  maxAgeSeconds: number;
  staleSeconds: number;
  /** Configuration, not numbers: a region's "Loaded at" line leaves its age out; a missing-data notice counts it. */
  configuration?: true;
  /** An optional status probe can treat a confirmed missing relation as no status. */
  missingRelationIsEmpty?: true;
};

const DAY = 86_400;
const HOUR = 3600;

export const CACHE_POLICY = {
  /** Provisional Live aggregates, never served stale after one minute. */
  live: { maxAgeSeconds: 60, staleSeconds: 0 },
  /** Sidebar Live availability on non-Live routes; never served stale and never alters Core data provenance. */
  liveStatus: { maxAgeSeconds: 60, staleSeconds: 0, configuration: true, missingRelationIsEmpty: true },
  /** Which columns a metadata relation has. Changes only with a SourceMedium release. */
  schema: { maxAgeSeconds: 3600, staleSeconds: DAY, configuration: true },
  /** A store's SourceMedium time zone, read from its orders when dim_stores has none. */
  storeTimeZone: { maxAgeSeconds: 3600, staleSeconds: DAY, configuration: true },
  /** Published metric definitions and field documentation. */
  catalog: { maxAgeSeconds: 900, staleSeconds: DAY, configuration: true },
  /** The store roster: names, logos, time zones. */
  roster: { maxAgeSeconds: 300, staleSeconds: DAY, configuration: true },
  /** Period totals, daily series, ranked breakdowns and the option lists beside them. */
  aggregate: { maxAgeSeconds: 300, staleSeconds: 12 * HOUR },
  /** The dictionary's per-store observations (has data, last data date). */
  observation: { maxAgeSeconds: 60, staleSeconds: 12 * HOUR },
} as const satisfies Record<string, CachePolicy>;

/** Results larger than this, serialized, are not stored in any tier. */
export const CACHE_MAX_ENTRY_BYTES = 256 * 1024;
