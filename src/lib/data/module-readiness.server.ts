import "server-only";
import { cache } from "react";
import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { sampleHasSource, SAMPLE_STORES } from "@/lib/sample/stores";
import { dictionaryIdentity } from "./catalog.server";
import { bq } from "./decode";
import { METADATA_WAIT_MS } from "./evidence";
import { CACHE_POLICY } from "./query-cache";
import { loadReportMetadata } from "./report-metadata.server";
import { loadStores } from "./stores.server";
import { WarehouseError } from "./warehouse-error";

/**
 * Keys are a report's href, or `href#section`. Navigation and the template
 * gallery read `missing` as is. A report hides data only on a confirmed miss:
 * a key in `unconfirmed` rests on an observation that can trail a delivery (the
 * data dictionary's, or a cached row check served past its fresh age), so the
 * report's own queries decide.
 */
export type ModuleAvailability = {
  missing: Record<string, string>;
  unknown: string[];
  missingSources?: Record<string, string>;
  /** Missing only because the dictionary, or a stale cached row check, observed no rows for this store. */
  unconfirmed?: string[];
  /** The relation is not published, or lacks a required field, so no query against it can succeed. */
  absent?: string[];
};

const sourceLabels: Readonly<Record<string, string>> = {
  obt_customer_support_ticket_messages: "Support message data",
  obt_customer_support_tickets: "Support ticket data",
  rpt_subscription_signup_cohort_retention: "Subscription data",
  dim_subscriptions: "Subscription data",
  obt_subscriptions: "Subscription data",
  obt_subscription_charges: "Subscription data",
  rpt_subscriptions_performance_daily: "Subscription data",
  obt_order_lines: "Order item data",
  obt_orders: "Order data",
  obt_inventory_positions: "Inventory data",
  obt_purchase_journeys_with_mta_models: "Customer journey data",
  fct_order_attribution_signals: "Order attribution data",
  rpt_fulfillment_backlog_daily: "Fulfillment data",
  rpt_support_backlog_daily: "Support ticket data",
  rpt_shopify_order_fulfillment: "Fulfillment data",
};

/** A requirement in a dataset other than the transformed one reads as `experimental.obt_…`, as dictionaryIdentity() takes it. */
const qualified = (part: { relation: string; dataset?: string }) =>
  part.dataset ? part.dataset + "." + part.relation : part.relation;
/** Sample feeds and labels name the table alone. */
const tableName = (relation: string) => relation.split(".").at(-1) ?? relation;

/**
 * The reason `href` shows its missing-data state in place of its data, or null to render it.
 * A miss the warehouse proved stands; one only the dictionary or a stale cached check observed
 * stands only when the caller's own queries also came back empty.
 */
export async function confirmedMiss(
  ready: ModuleAvailability,
  href: string,
  confirmEmpty?: () => Promise<boolean>,
): Promise<string | null> {
  const reason = ready.missing[href];
  if (!reason) return null;
  if (!ready.unconfirmed?.includes(href)) return reason;
  try {
    return (await confirmEmpty?.()) ? reason : null;
  } catch {
    // A failed confirmation confirms nothing; the report renders and explains its own failure.
    return null;
  }
}

/** The start of a relation's recent partitions, by the partitioning column's type. */
const RECENT_SINCE: Record<string, string> = {
  DATE: "DATE_SUB(CURRENT_DATE(), INTERVAL 92 DAY)",
  DATETIME: "DATETIME(DATE_SUB(CURRENT_DATE(), INTERVAL 92 DAY))",
  TIMESTAMP: "TIMESTAMP(DATE_SUB(CURRENT_DATE(), INTERVAL 92 DAY))",
};

export type LiveAvailability = { status: "enabled" } | { status: "disabled"; reason: string } | { status: "unknown" };

/**
 * Live availability shared per request across navigation (`href === undefined`)
 * and the Live page (`href === "/live"`). Uses the latest status date per
 * family within the past day so midnight rollover before the first new-day
 * status row does not falsely disable Live.
 */
export const loadLiveAvailability = cache(
  async (storeId: string, allStores = false, cached = false): Promise<LiveAvailability> => {
    const access = await requireViewer({ storeId });
    const effectiveAllStores = allStores && access.storeId === null;
    if (access.mode === "sample") {
      const covered = effectiveAllStores
        ? SAMPLE_STORES.some((store) => sampleHasSource(store.id, "rpt_live_status"))
        : sampleHasSource(storeId, "rpt_live_status");
      return covered
        ? { status: "enabled" }
        : { status: "disabled", reason: "Live data is not available for this store yet." };
    }
    const warehouse = access.warehouse;
    const unpublished = { status: "disabled", reason: "Live is not published for this store yet." } as const;
    try {
      const roster = effectiveAllStores ? await loadStores() : null;
      if (roster && roster.length === 0) {
        return { status: "disabled", reason: "Live is not enabled or publication is not available for this store." };
      }
      const status = await warehouse.query(
        {
          name: "live_availability",
          ...(cached ? { cache: CACHE_POLICY.liveStatus } : {}),
          maxRows: 1,
          sql: `SELECT COUNTIF(state != 'disabled') > 0 AS enabled FROM (
          SELECT state FROM ${warehouse.table("rpt_live_status")}
          WHERE ${roster ? "smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids))" : "smcid = @store_id"}
            AND date >= DATE_SUB(CURRENT_DATE(IF(metric_family = 'ads', COALESCE(source_timezone, reporting_timezone), reporting_timezone)), INTERVAL 1 DAY)
          QUALIFY DENSE_RANK() OVER (PARTITION BY smcid, metric_family ORDER BY date DESC) = 1
        )`,
          params: roster
            ? [{ name: "store_ids", type: "STRING", value: JSON.stringify(roster.map((store) => store.id)) }]
            : [{ name: "store_id", type: "STRING", value: storeId }],
        },
        { signal: AbortSignal.timeout(METADATA_WAIT_MS) },
      );
      // The aggregate always returns one row. A cached missing optional relation has none.
      if (cached && status.rows.length === 0) return unpublished;
      const enabled = bq.bool().safeParse(status.rows[0]?.enabled);
      if (!enabled.success) return { status: "unknown" };
      if (!enabled.data)
        return { status: "disabled", reason: "Live is not enabled or publication is not available for this store." };
      return { status: "enabled" };
    } catch (error) {
      if (!(error instanceof WarehouseError)) throw error;
      if (error.kind === "not_found") return unpublished;
      return { status: "unknown" };
    }
  },
);

/**
 * What `storeId` lacks across the navigation, or, given `href`, for that one
 * report and its sections. A report gates its own body on this, so it asks for
 * itself alone: the whole navigation's checks run in up to six sequential
 * waves (another report's experimental relation, the portfolio check), and a
 * report waiting on all of them showed nothing until the last one finished.
 * Navigation and the gallery, which wait for nothing, ask for everything.
 * Each relation's answer is the same either way.
 */
export const loadModuleAvailability = cache(
  async (
    storeId: string,
    href?: string,
    allStores = false,
    cacheLive = href !== "/live",
  ): Promise<ModuleAvailability> => {
    const access = await requireViewer({ storeId });
    const effectiveAllStores = allStores && access.storeId === null;
    const reports = appConfig.nav.filter(
      (item) => (href === undefined || item.href === href) && (item.scope !== "all-stores" || access.storeId === null),
    );
    const requirements = reports.flatMap((item) => [
      ...(item.requirement
        ? [
            {
              href: item.href,
              dataNeeded: item.dataNeeded,
              subject: item.label,
              ...item.requirement,
              relation: qualified(item.requirement),
              portfolio: item.scope === "all-stores",
            },
          ]
        : []),
      ...Object.entries(item.sections ?? {}).flatMap(([key, source]) =>
        [source, ...(source.alsoRequires ?? [])].map((part) => ({
          href: item.href + "#" + key,
          ...part,
          relation: qualified(part),
          subject: sourceLabels[part.relation] ?? item.dataNeeded ?? item.label,
          emptyReason: source.emptyReason,
          dataNeeded: item.dataNeeded,
          portfolio: false,
        })),
      ),
    ]);
    const liveRequirements = requirements.filter((r) => r.relation === "rpt_live_status");
    const coreRequirements = requirements.filter((r) => r.relation !== "rpt_live_status");
    const relations = [...new Set(coreRequirements.map((r) => r.relation))];
    const missing = new Map<string, string>();
    const unknown: string[] = [];
    /** Misses the warehouse itself (or the sample's own feeds) proved, not the dictionary or a stale cached answer alone. */
    const confirmed = new Set<string>();
    const absent = new Set<string>();
    const missingSources: Record<string, string> = {};
    function markMissing(report: (typeof requirements)[number], reason: string, proven = true) {
      missing.set(report.href, reason);
      if (proven) confirmed.add(report.href);
      const label = sourceLabels[tableName(report.relation)];
      if (label) missingSources[report.href] = label;
    }
    function availability(): ModuleAvailability {
      for (const item of reports) {
        const sections = Object.keys(item.sections ?? {}).map((key) => item.href + "#" + key);
        if (!sections.length) continue;
        if (sections.every((key) => missing.has(key))) {
          const primary = sections.find((key) => key === item.href + "#" + item.href.slice(1)) ?? sections[0];
          const reason = primary && missing.get(primary);
          if (reason) missing.set(item.href, reason);
          if (sections.every((key) => confirmed.has(key))) confirmed.add(item.href);
        } else if (sections.every((key) => missing.has(key) || unknown.includes(key))) unknown.push(item.href);
      }
      return {
        missing: Object.fromEntries(missing),
        unknown,
        missingSources,
        unconfirmed: [...missing.keys()].filter((href) => !confirmed.has(href)),
        absent: [...absent],
      };
    }
    const emptyReason = (report: (typeof requirements)[number]) =>
      report.emptyReason ?? `This store has no published ${report.dataNeeded?.toLowerCase() ?? "records"} yet.`;
    if (access.mode === "sample") {
      for (const report of requirements) {
        const covered =
          report.portfolio || (report.relation === "rpt_live_status" && effectiveAllStores)
            ? SAMPLE_STORES.some((store) => sampleHasSource(store.id, tableName(report.relation)))
            : sampleHasSource(storeId, tableName(report.relation));
        if (!covered && !report.mayBeEmpty) markMissing(report, emptyReason(report));
      }
      return availability();
    }
    const warehouse = access.warehouse;
    const livePromise: Promise<LiveAvailability | null> = liveRequirements.length
      ? loadLiveAvailability(storeId, effectiveAllStores, cacheLive)
      : Promise.resolve(null);
    const corePromise = (async () => {
      if (!coreRequirements.length) return;
      // Each relation as the dictionary identifies it. An experimental relation the dictionary documents
      // in no single dataset is not published; a failed lookup leaves its sections unchecked.
      const identities = new Map<string, [string, string]>();
      for (const [relation, identity] of await Promise.all(
        relations.map(async (relation) => {
          try {
            return [relation, await dictionaryIdentity(warehouse, storeId, relation)] as const;
          } catch (error) {
            if (!(error instanceof WarehouseError)) throw error;
            return [relation, undefined] as const;
          }
        }),
      )) {
        if (identity) identities.set(relation, identity);
        else
          for (const report of coreRequirements.filter((r) => r.relation === relation)) {
            if (identity === undefined) unknown.push(report.href);
            else {
              absent.add(report.href);
              markMissing(report, `${report.subject} is not published for this store yet.`);
            }
          }
      }
      const resolved = coreRequirements.filter((r) => identities.has(r.relation));
      const resolvedRelations = relations.filter((relation) => identities.has(relation));
      /** The backquoted table a resolved relation names. */
      const tableOf = (relation: string) => {
        const [dataset = "", table = relation] = identities.get(relation) ?? [];
        return warehouse.table(table, dataset);
      };
      // Each relation's columns come from the INFORMATION_SCHEMA of the dataset it resolves to.
      // A dataset that cannot be read leaves its relations unchecked, never reported as unpublished.
      const located = new Map(
        resolvedRelations.map((relation) => {
          const name = tableOf(relation);
          const dot = name.lastIndexOf(".");
          return [relation, { dataset: name.slice(0, dot), table: name.slice(dot + 1, -1) }] as const;
        }),
      );
      const fieldNames = JSON.stringify([...new Set(["sm_store_id", ...resolved.flatMap((r) => r.fields ?? [])])]);
      const [metadata, schemaReads] = await Promise.all([
        Promise.all(
          Array.from({ length: Math.ceil(resolvedRelations.length / 12) }, (_, index) =>
            // Readiness gates navigation on every report page, so it never waits the warehouse's full deadline.
            loadReportMetadata(storeId, resolvedRelations.slice(index * 12, index * 12 + 12), {
              waitMs: METADATA_WAIT_MS,
            }),
          ),
        ),
        Promise.all(
          [...new Set([...located.values()].map((place) => place.dataset))].map((dataset) =>
            warehouse
              .query(
                {
                  name: "module_columns",
                  cache: CACHE_POLICY.schema,
                  // The partitioning column comes too, so a coverage check can read recent partitions first.
                  sql: `SELECT table_name, column_name, IF(is_partitioning_column = 'YES', data_type, NULL) AS partition_type
      FROM ${dataset}.INFORMATION_SCHEMA.COLUMNS\`
      WHERE table_name IN UNNEST(JSON_VALUE_ARRAY(@relations))
        AND (column_name IN UNNEST(JSON_VALUE_ARRAY(@fields)) OR is_partitioning_column = 'YES')`,
                  params: [
                    { name: "store_id", type: "STRING", value: storeId },
                    {
                      name: "relations",
                      type: "STRING",
                      value: JSON.stringify([
                        ...new Set([...located.values()].filter((p) => p.dataset === dataset).map((p) => p.table)),
                      ]),
                    },
                    { name: "fields", type: "STRING", value: fieldNames },
                  ],
                },
                { signal: AbortSignal.timeout(METADATA_WAIT_MS) },
              )
              .then(
                (result) => [dataset, result] as const,
                (error) => {
                  if (!(error instanceof WarehouseError)) throw error;
                  return [dataset, null] as const;
                },
              ),
          ),
        ),
      ]);
      const schemas = new Map(schemaReads);
      /** A predicate on a relation's recent time partitions, when its schema names a time partitioning column. */
      const recentPartitions = (relation: string) => {
        const place = located.get(relation);
        const column =
          place && schemas.get(place.dataset)?.rows.find((c) => c.table_name === place.table && c.partition_type);
        const name = String(column?.column_name);
        const since = RECENT_SINCE[String(column?.partition_type)];
        return column && /^[A-Za-z_]\w*$/.test(name) && since ? `${name} >= ${since}` : undefined;
      };
      const sources = metadata.flatMap((m) => m.sources);
      // A newly delivered table can precede its first dictionary observation.
      // Check store coverage once per unknown relation, separately from any report filters.
      const unobserved = new Map<string, string[]>();
      for (const report of resolved) {
        const [dataset, table] = identities.get(report.relation) ?? [];
        const evidence = sources.find((s) => s.dataset === dataset && s.relation === table);
        const place = located.get(report.relation);
        const schema = place && schemas.get(place.dataset);
        const fields =
          schema && new Set(schema.rows.filter((c) => c.table_name === place.table).map((c) => String(c.column_name)));
        const missingFields = fields && ["sm_store_id", ...(report.fields ?? [])].filter((f) => !fields.has(f));
        if (missingFields?.length) {
          // The table or field may have been delivered after this schema was cached.
          if (schema?.stale) {
            unknown.push(report.href);
            continue;
          }
          absent.add(report.href);
          // A relation the schema does not list is unpublished, whatever the cause; a denied read never reaches here.
          markMissing(
            report,
            fields?.size
              ? `Required fields missing from ${report.relation}: ${missingFields.join(", ")}.`
              : `${report.subject} is not published for this store yet.`,
          );
        } else if (report.mayBeEmpty) {
          // Published with its fields is all it needs: its rows decide nothing, so neither evidence nor a row check applies.
          if (!fields) unknown.push(report.href);
        } else if (report.portfolio && fields && evidence?.hasData !== true) {
          // The selected store can prove a portfolio is populated. An empty store cannot prove the whole roster is empty.
          try {
            const stores = await loadStores();
            const checked = await warehouse.query(
              {
                name: "module_portfolio_coverage",
                cache: CACHE_POLICY.observation,
                sql: `SELECT 1 AS present FROM ${tableOf(report.relation)} WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)) LIMIT 1`,
                params: [{ name: "store_ids", type: "STRING", value: JSON.stringify(stores.map((s) => s.id)) }],
              },
              { signal: AbortSignal.timeout(METADATA_WAIT_MS) },
            );
            // A stale answer can predate the roster's first delivery, so it proves nothing on its own.
            if (!checked.rows.length) markMissing(report, emptyReason(report), !checked.stale);
          } catch (error) {
            if (!(error instanceof WarehouseError)) throw error;
            unknown.push(report.href);
          }
        } else if (evidence?.hasData === false && !report.portfolio) markMissing(report, emptyReason(report), false);
        else if (
          fields &&
          evidence?.hasData !== true &&
          evidence?.consistency !== "inconsistent" &&
          !report.portfolio
        ) {
          const hrefs = unobserved.get(report.relation) ?? [];
          hrefs.push(report.href);
          unobserved.set(report.relation, hrefs);
        } else if (!fields || evidence?.hasData !== true) unknown.push(report.href);
      }
      // One check per relation, so a slow or failing relation leaves only its own reports unconfirmed, and
      // reports that share a relation share its cached answer. A store with recent rows has rows: its
      // recent partitions answer first, and only a store without them is checked against all history.
      const coverage = new Map(
        await Promise.all(
          [...unobserved.keys()].map(async (relation) => {
            const signal = AbortSignal.timeout(METADATA_WAIT_MS);
            const check = (recent?: string) =>
              warehouse.query(
                {
                  name: recent ? "module_store_recent_coverage" : "module_store_coverage",
                  cache: CACHE_POLICY.observation,
                  sql: `SELECT 1 AS present FROM ${tableOf(relation)} WHERE sm_store_id = @store_id${recent ? ` AND ${recent}` : ""} LIMIT 1`,
                  params: [{ name: "store_id", type: "STRING", value: storeId }],
                },
                { signal },
              );
            const recent = recentPartitions(relation);
            try {
              const found = recent ? await check(recent) : undefined;
              return [relation, found?.rows.length ? found : await check()] as const;
            } catch (error) {
              if (!(error instanceof WarehouseError)) throw error;
              return [relation, undefined] as const;
            }
          }),
        ),
      );
      for (const [relation, hrefs] of unobserved) {
        const checked = coverage.get(relation);
        for (const href of hrefs) {
          if (checked && !checked.rows.length) {
            const report = resolved.find((r) => r.href === href && r.relation === relation);
            // A stale answer can predate the store's first delivery, so the report's own queries decide.
            if (report) markMissing(report, emptyReason(report), !checked.stale);
          } else if (!checked) unknown.push(href);
        }
      }
    })();
    const [liveStatus] = await Promise.all([livePromise, corePromise]);
    if (liveStatus) {
      if (liveStatus.status === "unknown") unknown.push(...liveRequirements.map((report) => report.href));
      else if (liveStatus.status === "disabled")
        for (const report of liveRequirements) markMissing(report, liveStatus.reason);
    }
    return availability();
  },
);
