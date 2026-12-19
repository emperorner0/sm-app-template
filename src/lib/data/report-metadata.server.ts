import "server-only";
import { z } from "zod";
import { requireViewer } from "@/lib/auth/require-viewer";
import { requestScoped } from "@/lib/request-scope";
import type { PublishedMetric } from "@/lib/metric-binding";
import { DICTIONARY, METRIC_CATALOG, dictionaryIdentity } from "./catalog.server";
import { sourceEvidence, type Availability, type DictionaryObservation, type SourceEvidence } from "./evidence";
import { CACHE_POLICY } from "./query-cache";
import { WarehouseError } from "./warehouse-error";
import { bq, decodeRows } from "./decode";
import type { QueryRequest } from "./bigquery-rest.server";
import type { Warehouse } from "./warehouse.server";

/** The catalog read's row bound; a longer catalog is reported as partial. */
const CATALOG_LIMIT = 600;
const SchemaRow = z.object({ table_name: bq.string(), column_name: bq.string(), data_type: bq.string() });
const PayloadRow = z.object({ payload: bq.string() });
/**
 * The catalog's columns, in the order each row's JSON array holds them. An array names each column
 * once rather than in every row, which keeps the cached catalog (hundreds of metrics) far under the
 * query cache's entry limit.
 */
const CATALOG_COLUMNS = [
  ...(
    [
      "metric_name",
      "metric_label",
      "metric_description",
      "calculation",
      "filter_condition",
      "dependent_metrics",
      "underlying_model",
      "metric_time_expression",
      "metric_time_grains",
      "value_format",
      "preferred_metric_name",
      "abbreviations_list",
      "metric_category",
      "metric_type",
      "semantic_model_name",
      "cumulative_settings",
    ] as const
  ).map((name) => [name, "STRING"] as const),
  ["has_filter", "BOOL"],
  ["is_abbreviation", "BOOL"],
  ["catalog_updated_at", "TIMESTAMP"],
] as const;
const CatalogValues = z.array(z.unknown()).length(CATALOG_COLUMNS.length);
const Metric = z.object({
  metric_name: z.string(),
  metric_label: z.string().nullable(),
  metric_description: z.string().nullable(),
  calculation: z.string().nullable(),
  has_filter: z.boolean().nullable(),
  filter_condition: z.string().nullable(),
  dependent_metrics: z.string().nullable(),
  underlying_model: z.string().nullable(),
  metric_time_expression: z.string().nullable(),
  metric_time_grains: z.string().nullable(),
  value_format: z.string().nullable(),
  preferred_metric_name: z.string().nullable(),
  abbreviations_list: z.string().nullable(),
  catalog_updated_at: z.string().nullable(),
  metric_category: z.string().nullable(),
  metric_type: z.string().nullable(),
  is_abbreviation: z.boolean().nullable(),
  semantic_model_name: z.string().nullable(),
  cumulative_settings: z.string().nullable(),
});
const Observation = z.object({
  dataset: z.string(),
  relation: z.string(),
  storeId: z.string().nullable(),
  hasData: z.boolean().nullable(),
  recentRecord: z.boolean().nullable(),
  observedDate: z.string().nullable(),
});
export type ReportMetadata = {
  mode: "sample" | "live";
  metrics: PublishedMetric[];
  catalog: Availability;
  sources: SourceEvidence[];
  truncated: boolean;
};
const requests = requestScoped(async () => new Map<string, Promise<ReportMetadata>>());

/**
 * The published metadata a report needs: a schema probe, the store-free metric
 * catalog and the selected store's source observations. Deduplicated within
 * this request, and each read is cached for its own policy (schema an hour,
 * catalog fifteen minutes, observations a minute), so warm navigation runs
 * no metadata job at all.
 *
 * The read runs to the warehouse's own deadline. A caller that only annotates
 * report data passes `waitMs` and reports the sources unknown once it has
 * waited that long; the read still finishes and fills the cache, so it never
 * shortens the wait of a page whose content is the metadata.
 */
export async function loadReportMetadata(
  storeId: string,
  relations: readonly string[],
  { waitMs }: { waitMs?: number } = {},
): Promise<ReportMetadata> {
  const access = await requireViewer({ storeId });
  const unique = [...new Set(relations)].sort();
  if (unique.length > 12) throw new Error("A metadata request supports at most 12 sources.");
  if (access.mode === "sample")
    return { mode: "sample", metrics: [], catalog: "unknown", sources: [], truncated: false };
  const cache = await requests();
  const key = JSON.stringify([storeId, unique]);
  let result = cache.get(key);
  if (!result) {
    result = readMetadata(access.warehouse, storeId, unique);
    cache.set(key, result);
  }
  if (waitMs === undefined) return result;
  result.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<ReportMetadata>((resolve) => {
    timer = setTimeout(() => resolve(unknownMetadata(access.warehouse, storeId, unique, "unknown")), waitMs);
  });
  return Promise.race([result, waited]).finally(() => clearTimeout(timer));
}

/** A source's role and table as it was asked for, before any dataset is looked up. */
function asked(source: string): [string, string] {
  const [role = "", table = source] = source.includes(".") ? source.split(".") : [];
  return [role, table];
}

/**
 * Every source reported with one status, and no metrics. It reads nothing: an
 * experimental source, whose dataset only the dictionary names, appears as asked.
 */
async function unknownMetadata(
  warehouse: Warehouse,
  storeId: string,
  relations: readonly string[],
  status: Availability,
): Promise<ReportMetadata> {
  const sources = await Promise.all(
    relations.map(async (source) => {
      const [role, table] = asked(source);
      const identity = role === "experimental" ? null : await dictionaryIdentity(warehouse, storeId, source);
      return sourceEvidence(identity?.[0] ?? role, identity?.[1] ?? table, storeId, [], status);
    }),
  );
  return { mode: "live", metrics: [], catalog: status, sources, truncated: false };
}

function availability(error: unknown): Availability {
  if (!(error instanceof WarehouseError)) return "unknown";
  return error.kind === "permission_denied"
    ? "denied"
    : error.kind === "not_found"
      ? "missing"
      : error.kind === "incompatible_schema"
        ? "incompatible"
        : "unknown";
}

async function readMetadata(
  warehouse: Warehouse,
  storeId: string,
  relations: readonly string[],
): Promise<ReportMetadata> {
  // An experimental source whose dataset the dictionary does not document as one has no metadata to read.
  const identities = await Promise.all(
    relations.map(async (source) => {
      const [role, table] = asked(source);
      try {
        const identity = await dictionaryIdentity(warehouse, storeId, source);
        return identity
          ? { dataset: identity[0], relation: identity[1], status: null }
          : { dataset: role, relation: table, status: "missing" as const };
      } catch (error) {
        if (!(error instanceof WarehouseError)) throw error;
        return { dataset: role, relation: table, status: availability(error) };
      }
    }),
  );
  const sources = identities.flatMap(({ dataset, relation, status }) => (status ? [] : [[dataset, relation]]));
  const evidence = (observations: DictionaryObservation[], status: Availability) =>
    identities.map((identity) =>
      sourceEvidence(identity.dataset, identity.relation, storeId, observations, identity.status ?? status),
    );
  const empty = (status: Availability): ReportMetadata => ({
    mode: "live",
    metrics: [],
    catalog: status,
    sources: evidence([], status),
    truncated: false,
  });
  try {
    const metadataTable = warehouse.table(DICTIONARY, "metadata");
    const schemaTable = metadataTable.replace(/\.dim_data_dictionary`$/, ".INFORMATION_SCHEMA.COLUMNS`");
    // The store parameter satisfies a fixed-store deployment's check; neither metadata relation is filtered by it here.
    const storeParam = { name: "store_id", type: "STRING", value: storeId } as const;
    const result = await warehouse.query({
      name: "report_metadata_schema",
      cache: CACHE_POLICY.schema,
      maxRows: 150,
      sql: `SELECT table_name, column_name, data_type FROM ${schemaTable}
        WHERE table_name IN ('${DICTIONARY}', '${METRIC_CATALOG}')`,
      params: [storeParam],
    });
    const columns = decodeRows(SchemaRow, result.rows, "metadata schema");
    const types = (table: string) =>
      new Map(columns.filter((row) => row.table_name === table).map((row) => [row.column_name, row.data_type]));
    const dictionary = types(DICTIONARY),
      catalog = types(METRIC_CATALOG);
    const compatible = (actual: Map<string, string>, required: Record<string, string>): Availability =>
      !actual.size
        ? "missing"
        : Object.entries(required).every(([name, type]) => actual.get(name) === type)
          ? "accessible"
          : "incompatible";
    const dictionaryStatus = compatible(dictionary, {
      sm_store_id: "STRING",
      dataset_name: "STRING",
      table_name: "STRING",
    });
    const catalogStatus = compatible(catalog, { metric_name: "STRING", calculation: "STRING" });
    // An absent optional field is NULL. A present wrong type is incompatible, never permission fallback.
    const optional = (actual: Map<string, string>, name: string, type = "STRING") => {
      if (actual.has(name) && actual.get(name) !== type) throw WarehouseError.incompatible("metadata", name);
      return actual.has(name) ? name : `CAST(NULL AS ${type})`;
    };
    // Two independent reads with different lifetimes: the store-free catalog changes with a
    // SourceMedium release; the selected store's observations change with each delivery.
    // Build both queries before starting either read so incompatible columns cannot leave a query running.
    const observationsQuery: QueryRequest | null =
      dictionaryStatus === "accessible" && sources.length
        ? {
            name: "report_metadata_sources",
            cache: CACHE_POLICY.observation,
            maxRows: 200,
            sql: `SELECT TO_JSON_STRING(STRUCT(dataset_name AS dataset, table_name AS relation,
        sm_store_id AS storeId, ${optional(dictionary, "table_has_data", "BOOL")} AS hasData,
        ${optional(dictionary, "table_has_fresh_data_14d", "BOOL")} AS recentRecord,
        CAST(${optional(dictionary, "table_last_data_date", "DATE")} AS STRING) AS observedDate)) AS payload
      FROM ${metadataTable}
      WHERE sm_store_id = @store_id AND EXISTS (
        SELECT 1 FROM UNNEST(JSON_QUERY_ARRAY(@sources)) AS source
        WHERE dataset_name = JSON_VALUE(source, '$[0]') AND table_name = JSON_VALUE(source, '$[1]'))
      GROUP BY payload ORDER BY payload`,
            params: [storeParam, { name: "sources", type: "STRING", value: JSON.stringify(sources) }],
          }
        : null;
    const catalogQuery: QueryRequest | null =
      catalogStatus === "accessible"
        ? {
            name: "report_metadata_catalog",
            cache: CACHE_POLICY.catalog,
            maxRows: CATALOG_LIMIT,
            partial: true,
            sql: `SELECT TO_JSON_STRING(JSON_ARRAY(${CATALOG_COLUMNS.map(([field, type]) =>
              type === "TIMESTAMP"
                ? `CAST(${optional(catalog, field, type)} AS STRING)`
                : optional(catalog, field, type),
            ).join(", ")})) AS payload
        FROM ${warehouse.table(METRIC_CATALOG, "metadata")} ORDER BY payload LIMIT ${CATALOG_LIMIT + 1}`,
            params: [storeParam],
          }
        : null;
    if (!observationsQuery && !catalogQuery) return { ...empty(dictionaryStatus), catalog: catalogStatus };
    const [observationsData, catalogData] = await Promise.all([
      observationsQuery && warehouse.query(observationsQuery),
      catalogQuery && warehouse.query(catalogQuery),
    ]);
    const metrics = catalogData
      ? decodeRows(PayloadRow, catalogData.rows, "metric catalog").map((row) => {
          const values = CatalogValues.parse(JSON.parse(row.payload));
          return Metric.parse(Object.fromEntries(CATALOG_COLUMNS.map(([field], index) => [field, values[index]])));
        })
      : [];
    const observations = observationsData
      ? decodeRows(PayloadRow, observationsData.rows, "source metadata").map((row) =>
          Observation.parse(JSON.parse(row.payload)),
        )
      : [];
    return {
      mode: "live",
      metrics,
      catalog: catalogStatus,
      truncated: catalogData?.truncated ?? false,
      sources: evidence(observations, dictionaryStatus),
    };
  } catch (error) {
    return empty(error instanceof z.ZodError ? "incompatible" : availability(error));
  }
}
