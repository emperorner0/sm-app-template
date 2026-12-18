/**
 * sm-app-template integration file. Template version: 0.1.0 (unreleased).
 *
 * The query cache sits inside the Warehouse, below every feature loader and
 * after requireViewer() and the fixed-store check. A query opts in with
 * `cache: CACHE_POLICY.<kind>`; anything else runs on every request.
 *
 * Two tiers share one key and one entry shape:
 *   - memory: this isolate, bounded, with single-flight so concurrent identical
 *     requests run one warehouse job;
 *   - kv: the Worker's APP_QUERY_CACHE binding when it exists, so a result
 *     survives isolate eviction and is shared across the Worker's locations.
 * Without the binding the app runs on memory alone. A fresh entry is served as
 * is; one past its policy's maxAge but within its staleSeconds is served at
 * once, carrying its own queriedAt, while a single background run replaces it
 * (single-flight with any concurrent miss, kept alive with waitUntil); after
 * both windows the request waits for the warehouse. A failed background run
 * leaves the entry as it was and logs its own warning line. An empty result is
 * no exception: whatever a view shows from a cached result, a missing-data
 * notice included, says when it was queried.
 *
 * A warehouse run belongs to no caller's wait. It runs within the deadline of
 * the caller that started it (the client's default when none is given); each
 * caller waits for it only as long as its own signal allows, so one that stops
 * waiting leaves the run to finish and store its result for the next request,
 * and one that joins never inherits another caller's signal.
 *
 * Entries hold rows in BigQuery's wire format (strings), so decoders run after
 * the cache and exact decimals and integers survive it. Errors are never
 * stored. The key names the source, environment (APP_ENVIRONMENT), app,
 * project, datasets, SQL, the typed parameters the SQL reads and bounds, never
 * a viewer or a token: every signed-in viewer of a deployment sees the same data
 * (AGENTS.md), and the checks that decide who is signed in and which store
 * they may see run before this code.
 */
import "server-only";
import type { BigQueryField, JobReference, QueryOptions, QueryRequest, QueryResult } from "./bigquery-rest.server";
import { logEvent, type LogEvent } from "./log";
import { CACHE_MAX_ENTRY_BYTES } from "./query-cache";
import { recordCachedResult, type RequestContext } from "./request-context";
import { WarehouseError } from "./warehouse-error";

/** What distinguishes one deployment's warehouse from another's, for the key. */
export type CacheScope = {
  source: "bigquery" | "managed";
  environment: string;
  applicationId: string;
  projectId: string;
  transformedDatasetId: string;
  metadataDatasetId: string;
  allowedDatasets?: readonly string[];
};

/** A shared tier: Cloudflare KV in production, a Map in tests. */
export type CacheStore = {
  name: string;
  get(key: string): Promise<string | null>;
  put(key: string, value: string, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
};

export type CacheTier = "memory" | "kv" | (string & {});

type Entry = {
  contract: 2;
  fields: BigQueryField[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  receipt: { job: JobReference | null; bytesBilled: string | null; cacheHit: boolean | null };
  /** Origin completion, ISO. */
  queriedAt: string;
  /** Epoch milliseconds: served as is until then. */
  freshUntil: number;
  /** Epoch milliseconds: served while a background run replaces it until then; never after. */
  staleUntil: number;
};

type Runtime = {
  store: CacheStore | null;
  /** Workers' waitUntil: work passed to it finishes even after the response or a client disconnect. */
  waitUntil?: (promise: Promise<unknown>) => void;
};

const ENTRY_CONTRACT = 2;
const MEMORY_MAX_ENTRIES = 200;
const MEMORY_MAX_BYTES = 8 * 1024 * 1024;
export const QUERY_CACHE_BINDING = "APP_QUERY_CACHE";

const memory = new Map<string, { entry: Entry; bytes: number }>();
let memoryBytes = 0;
// A failed attempt belongs to this exact cached result. Replacement or eviction drops the warning.
const failedRefreshes = new WeakSet<Entry>();
const inflight = new Map<string, Promise<QueryResult>>();
/** A Refresh's own runs by key: it reads nothing stored before it, but its identical reads share one run. */
const refreshRuns = new WeakMap<RequestContext, Map<string, Promise<QueryResult>>>();
/** `undefined` resolves the Worker binding on each call; a test sets a store or null. */
let runtimeOverride: Runtime | undefined;
let enabled = true;

/** Test seam: use this store as the shared tier (null for none), and optionally a Workers-style waitUntil. */
export function setQueryCacheStore(store: CacheStore | null | undefined, waitUntil?: Runtime["waitUntil"]): void {
  runtimeOverride = store === undefined ? undefined : { store, waitUntil };
}

/** Test seam: feature tests run every query; only the cache's own tests turn it on. */
export function setQueryCacheEnabled(value: boolean): void {
  enabled = value;
}

/** Test seam: forget every memory entry and in-flight run. */
export function resetQueryCache(): void {
  memory.clear();
  memoryBytes = 0;
  inflight.clear();
}

/** The part of a KVNamespace this cache uses. */
export type KvBinding = {
  get(key: string, type: "text"): Promise<string | null>;
  put(key: string, value: string, options: { expirationTtl: number }): Promise<void>;
  delete(key: string): Promise<void>;
};

/** A KV namespace as a cache store. */
export function kvCacheStore(binding: KvBinding): CacheStore {
  return {
    name: "kv",
    get: (key) => binding.get(key, "text"),
    // KV's minimum expiry is 60 seconds.
    put: (key, value, ttlSeconds) => binding.put(key, value, { expirationTtl: Math.max(60, ttlSeconds) }),
    delete: (key) => binding.delete(key),
  };
}

/** The Worker's KV binding as a store, and its waitUntil; outside Workers, neither. */
function resolveRuntime(): Runtime {
  if (runtimeOverride) return runtimeOverride;
  // Node owner tools return undefined for this workerd built-in.
  const workers = process.getBuiltinModule("cloudflare:workers") as
    { env: Record<string, unknown>; waitUntil: Runtime["waitUntil"] } | undefined;
  if (!workers) return { store: null };
  const { env, waitUntil } = workers;
  const binding = env[QUERY_CACHE_BINDING] as KvBinding | undefined;
  if (!binding || typeof binding.get !== "function" || typeof binding.put !== "function")
    return { store: null, waitUntil };
  return { store: kvCacheStore(binding), waitUntil };
}

/** The tiers in use, for the Connection page and `pnpm diagnose`. */
export function queryCacheTiers(): CacheTier[] {
  const { store } = resolveRuntime();
  return store ? ["memory", store.name] : ["memory"];
}

/** A digest of everything that makes two results interchangeable. Never logged whole. */
export async function cacheKey(scope: CacheScope, request: QueryRequest): Promise<string> {
  const identity = JSON.stringify([
    ENTRY_CONTRACT,
    scope.source,
    scope.environment,
    scope.applicationId,
    scope.projectId,
    scope.transformedDatasetId,
    scope.metadataDatasetId,
    scope.allowedDatasets ? [...scope.allowedDatasets].sort() : null,
    request.name,
    request.sql,
    // Only the parameters the SQL reads: a store-free read that carries the store for the fixed-store
    // check is one entry for every store.
    (request.params ?? [])
      .filter((parameter) => readsParameter(request.sql, parameter.name))
      .map((parameter) => [
        parameter.name,
        parameter.type,
        typeof parameter.value === "bigint" ? parameter.value.toString() : parameter.value,
      ]),
    request.maxRows ?? null,
    request.partial ?? false,
    // Keep policy flags structurally distinct from caller-supplied revision strings.
    ...(request.cache?.missingRelationIsEmpty ? [{ missingRelationIsEmpty: true }] : []),
    ...(request.cacheRevision === undefined ? [] : [request.cacheRevision]),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readsParameter(sql: string, name: string): boolean {
  // Matched without case, so a parameter is never wrongly left out; an extra one only narrows the key.
  return new RegExp(`@${name.replace(/[^\w]/g, "\\$&")}\\b`, "i").test(sql);
}

function fromEntry(entry: Entry): QueryResult {
  return {
    fields: entry.fields,
    rows: entry.rows,
    truncated: entry.truncated,
    job: entry.receipt.job,
    bytesBilled: entry.receipt.bytesBilled,
    cacheHit: entry.receipt.cacheHit,
    servedFrom: "app-cache",
    queriedAt: entry.queriedAt,
  };
}

function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<Entry>;
  return (
    entry.contract === ENTRY_CONTRACT &&
    Array.isArray(entry.fields) &&
    Array.isArray(entry.rows) &&
    typeof entry.truncated === "boolean" &&
    typeof entry.queriedAt === "string" &&
    typeof entry.freshUntil === "number" &&
    typeof entry.staleUntil === "number" &&
    !!entry.receipt &&
    typeof entry.receipt === "object"
  );
}

function remember(key: string, entry: Entry, bytes: number): void {
  const existing = memory.get(key);
  if (existing) {
    memory.delete(key);
    memoryBytes -= existing.bytes;
  }
  memory.set(key, { entry, bytes });
  memoryBytes += bytes;
  // Insertion order is recency: a hit re-inserts, so the first key is the least recently used.
  for (const [oldest, value] of memory) {
    if (memory.size <= MEMORY_MAX_ENTRIES && memoryBytes <= MEMORY_MAX_BYTES) break;
    memory.delete(oldest);
    memoryBytes -= value.bytes;
  }
}

function forget(key: string): void {
  const found = memory.get(key);
  if (!found) return;
  memory.delete(key);
  memoryBytes -= found.bytes;
}

function recall(key: string, now: number): { entry: Entry; bytes: number } | null {
  const found = memory.get(key);
  if (!found) return null;
  if (found.entry.staleUntil <= now) {
    forget(key);
    return null;
  }
  remember(key, found.entry, found.bytes);
  return found;
}

/**
 * Serves `request` from the cache when it opted in and a fresh entry exists,
 * otherwise runs it through `run` and stores the result. `run` receives the
 * options with the cache outcome and request id for its log line.
 */
export async function cachedQuery(
  scope: CacheScope,
  context: RequestContext,
  request: QueryRequest,
  options: QueryOptions,
  run: (options: QueryOptions) => Promise<QueryResult>,
  now: () => number = Date.now,
): Promise<QueryResult> {
  const traced: QueryOptions = { ...options, requestId: context.id };
  if (!request.cache || !enabled) return run(traced);
  const policy = request.cache;
  const key = await cacheKey(scope, request);
  const started = now();
  const { store, waitUntil } = resolveRuntime();
  const logCache = (fields: Partial<LogEvent> & Pick<LogEvent, "level" | "app_cache">) =>
    logEvent({
      event: "app_cache",
      app: scope.applicationId,
      query: request.name,
      app_request_id: context.id,
      ...fields,
    });
  const serve = (result: QueryResult, tier: CacheTier, stale = false): QueryResult => {
    // A shared in-flight query completes during this request, so it is no older than the page.
    if (result.queriedAt && tier !== "inflight")
      recordCachedResult(context, result.queriedAt, policy.configuration === true);
    logCache({
      level: "info",
      app_cache: stale ? "stale" : "hit",
      cache_tier: tier,
      job_id: result.job?.jobId ?? null,
      cache_hit: result.cacheHit,
      rows: result.rows.length,
      truncated: result.truncated,
      duration_ms: now() - started,
    });
    return { ...result, servedFrom: "app-cache", ...(stale ? { stale: true as const } : {}) };
  };

  /** The shared tier's entry while it may still be served, or null; a failed read logs and counts as none. */
  const readShared = async (): Promise<{ entry: Entry; bytes: number } | null> => {
    if (!store) return null;
    try {
      const raw = await store.get(key);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return isEntry(parsed) && parsed.staleUntil > now() ? { entry: parsed, bytes: raw.length } : null;
    } catch {
      logCache({ level: "warn", app_cache: "error", cache_tier: store.name, error_reason: "read_failed" });
      return null;
    }
  };

  /**
   * Runs the query once for every caller that joins it, then stores what it returns. The run keeps
   * the starting caller's deadline but never its signal: callers bound only their own waits (`wait`).
   * A background run (`revalidate`) first takes a newer entry another isolate stored, unless the
   * stale entry it replaces was itself just read from that tier.
   */
  const execute = (
    appCache: "miss" | "bypass" | "revalidate",
    { deadlineMs, sharedRead = false }: { deadlineMs?: number; sharedRead?: boolean } = {},
  ): Promise<QueryResult> => {
    const execution = (async (): Promise<QueryResult> => {
      if (appCache === "revalidate" && !sharedRead) {
        // Another isolate may already have replaced the entry: take its result instead of a new job.
        const shared = await readShared();
        if (shared && shared.entry.freshUntil > now()) {
          remember(key, shared.entry, shared.bytes);
          logCache({ level: "info", app_cache: "revalidate", cache_tier: store?.name });
          return fromEntry(shared.entry);
        }
      }
      const result = await run({ requestId: context.id, appCache, deadlineMs }).catch((error: unknown) => {
        // Only the managed API proves which failure means an optional relation is absent.
        // A generic 404, a timeout or a permission error must never become a cached empty result.
        if (
          !policy.missingRelationIsEmpty ||
          !(error instanceof WarehouseError) ||
          error.kind !== "not_found" ||
          error.reason !== "relation_not_found"
        )
          throw error;
        return { fields: [], rows: [], truncated: false, job: null, bytesBilled: null, cacheHit: null };
      });
      const queriedAt = new Date(now()).toISOString();
      const fresh: QueryResult = { ...result, servedFrom: "warehouse", queriedAt };
      // A truncated result reaches here only when the query declared partial, so its truncation is part of what the view shows.
      const completed = now();
      const entry: Entry = {
        contract: ENTRY_CONTRACT,
        fields: result.fields,
        rows: result.rows,
        truncated: result.truncated,
        receipt: { job: result.job, bytesBilled: result.bytesBilled, cacheHit: result.cacheHit },
        queriedAt,
        freshUntil: completed + policy.maxAgeSeconds * 1000,
        staleUntil: completed + (policy.maxAgeSeconds + policy.staleSeconds) * 1000,
      };
      const serialized = JSON.stringify(entry);
      if (serialized.length > CACHE_MAX_ENTRY_BYTES) {
        logCache({ level: "info", app_cache: "skip", rows: result.rows.length });
        // The entry this result replaces is now known to be out of date, so no later request
        // may be served it: without it, the next request runs the query as an uncached one does.
        forget(key);
        if (store) {
          const removal = store
            .delete(key)
            .catch(() =>
              logCache({ level: "warn", app_cache: "error", cache_tier: store.name, error_reason: "delete_failed" }),
            );
          if (waitUntil) waitUntil(removal);
          else await removal;
        }
        return fresh;
      }
      remember(key, entry, serialized.length);
      if (store) {
        const write = store
          .put(key, serialized, policy.maxAgeSeconds + policy.staleSeconds)
          .catch(() =>
            logCache({ level: "warn", app_cache: "error", cache_tier: store.name, error_reason: "write_failed" }),
          );
        // On Workers the write finishes after the response; elsewhere it completes before the result returns.
        if (waitUntil) waitUntil(write);
        else await write;
      }
      return fresh;
    })();
    inflight.set(key, execution);
    const settle = () => {
      if (inflight.get(key) === execution) inflight.delete(key);
    };
    const settled = execution.then(settle, settle);
    // Other requests may join this run, and a caller may stop waiting for it; on Workers it must
    // outlive this request either way.
    waitUntil?.(settled);
    return execution;
  };

  /**
   * Wait for a shared cache lookup or run only within this caller's signal. A caller that stops waiting
   * logs why and fails as an uncached query would; the run goes on for the next request.
   */
  const wait = <T>(execution: Promise<T>, tier: CacheTier = "inflight"): Promise<T> => {
    const { signal } = options;
    if (!signal) return execution;
    return new Promise<T>((resolve, reject) => {
      const stop = () => {
        const failure = WarehouseError.fromTransport(signal.reason, "query");
        logCache({
          level: "warn",
          app_cache: "miss",
          cache_tier: tier,
          error_kind: failure.kind,
          error_reason: "wait_ended",
          duration_ms: now() - started,
        });
        reject(failure);
      };
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      execution.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
  };

  /**
   * Serves an entry. A stale one also starts the one run that replaces it, unless one is already
   * going. That run belongs to no request, and its failure leaves the stale entry in place for the
   * next request. Keep the warning on that entry until a successful refresh replaces it.
   */
  const answer = (entry: Entry, tier: CacheTier): QueryResult => {
    if (entry.freshUntil > now()) return serve(fromEntry(entry), tier);
    if (!policy.configuration && failedRefreshes.has(entry)) context.provenance.refreshFailed = true;
    if (!inflight.has(key))
      execute("revalidate", { sharedRead: tier !== "memory" }).catch(() => failedRefreshes.add(entry));
    return serve(fromEntry(entry), tier, true);
  };

  if (!context.bypassCache) {
    const held = recall(key, started);
    if (held) return answer(held.entry, "memory");
    const shared = store ? await wait(readShared(), store.name) : null;
    if (shared) {
      remember(key, shared.entry, shared.bytes);
      return answer(shared.entry, store?.name ?? "kv");
    }
  }
  if (context.bypassCache) {
    const runs = refreshRuns.get(context) ?? new Map<string, Promise<QueryResult>>();
    refreshRuns.set(context, runs);
    const own = runs.get(key);
    if (own) return serve(await wait(own), "inflight");
    const execution = execute("bypass", { deadlineMs: options.deadlineMs });
    runs.set(key, execution);
    return wait(execution);
  }
  const pending = inflight.get(key);
  if (pending) return serve(await wait(pending), "inflight");
  return wait(execute("miss", { deadlineMs: options.deadlineMs }));
}
