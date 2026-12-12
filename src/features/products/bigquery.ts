import { SALES_CHANNEL_PREDICATE } from "@/lib/data/channel-sql";
import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { decodeRows } from "@/lib/data/decode";
import type { ReportFilters } from "@/lib/filters";
import { dateTimeWindow, PERIOD_COVERAGE, periodParams, periodSql } from "@/lib/data/period-sql";
import type { ProductFilters, ProductsData } from "./queries";
import { productPage, productWindow } from "./paging";
import {
  PRODUCTS_RELATION,
  ProductChannelRow,
  ProductRow,
  ProductCoverageRow,
  PRODUCT_IMAGES_RELATION,
  ProductImageRow,
  type ProductMeasure,
} from "./rows";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import type { BaselineRanges } from "@/lib/comparison";

// Titles and SKUs can collide. Keys include source identity; unassigned lines remain a named group.
const DIMENSIONS = {
  product: {
    key: "TO_JSON_STRING(STRUCT(source_system, product_id))",
    label: "COALESCE(product_title, 'Unassigned product')",
    reference: "CONCAT(COALESCE(source_system, 'unknown source'), ' / ', COALESCE(product_id, 'unassigned'))",
  },
  variant: {
    key: "TO_JSON_STRING(STRUCT(source_system, product_id, product_variant_id, sm_product_variant_key))",
    label:
      "CONCAT(COALESCE(product_title, 'Unassigned product'), ' / ', COALESCE(product_variant_title, sku, 'Unassigned variant'))",
    reference:
      "CONCAT(COALESCE(source_system, 'unknown source'), ' / ', COALESCE(sm_product_variant_key, product_variant_id, 'unassigned'))",
  },
} as const;
const MEASURES = {
  revenue: "order_line_net_revenue",
  units: "order_line_net_quantity",
  profit: "order_line_product_gross_profit",
  refunds: "-order_line_refunds",
  refunded_units: "-order_line_refund_quantity",
} as const satisfies Record<ProductMeasure, string>;
const SORTS = {
  revenue: "revenue",
  units: "units",
  profit: "profit",
  refunds: "refunds",
  refunded_units: "refunded_units",
} as const;

/** Count costs on real lines only; retain order-summary adjustments in unit totals. */
export async function queryProductCoverage(
  filters: ReportFilters & Partial<Pick<ProductFilters, "channel" | "entity" | "dimension">>,
) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const result = await warehouse.query({
    name: "product_cost_coverage",
    cache: CACHE_POLICY.aggregate,
    maxRows: 1,
    sql: `SELECT COUNTIF(order_line_id IS NOT NULL) AS lines,
      COUNTIF(order_line_id IS NOT NULL AND order_line_product_cost IS NULL) AS missing_cost_lines,
      COUNTIF(order_line_id IS NOT NULL AND order_line_product_cost = 0) AS zero_cost_lines,
      SUM(order_line_quantity) AS ordered_units,
      -SUM(order_line_refund_quantity) AS refunded_units
      FROM ${warehouse.table(PRODUCTS_RELATION)}
      WHERE sm_store_id = @store_id AND is_order_sm_valid = TRUE
        AND ${SALES_CHANNEL_PREDICATE}
        ${filters.entity ? `AND ${DIMENSIONS[filters.dimension ?? "product"].key} = @entity` : ""}
        AND ${dateTimeWindow("order_processed_at_local_datetime", "@start_date", "@end_date")}`,
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      ...(filters.entity ? [{ name: "entity", type: "STRING" as const, value: filters.entity }] : []),
      { name: "channel", type: "STRING", value: filters.channel ?? "" },
      { name: "start_date", type: "DATE", value: filters.range.from },
      { name: "end_date", type: "DATE", value: filters.range.to },
    ],
  });
  const row = decodeRows(ProductCoverageRow, result.rows, PRODUCTS_RELATION)[0];
  if (!row) throw new Error("Product coverage aggregate returned no row");
  return row;
}

// Compute counts and the ranked page from one predicate, after the full-period windows.
// A missing measure on an observed line does not make the product a one-period product.
function productRanking(metric: ProductMeasure, ranking: ProductFilters["ranking"]) {
  const current = `${metric} IS NOT NULL AND matches`;
  const previous = `previous_${metric}`;
  const descending = `${metric} DESC`;
  switch (ranking) {
    case "prior":
      return {
        eligible: `${previous} IS NOT NULL AND matches AND group_latest_date IS NULL`,
        orderBy: `${previous} DESC`,
      };
    case "current":
      return { eligible: `${current} AND @compare AND group_previous_latest_date IS NULL`, orderBy: descending };
    case "gainers":
    case "decliners": {
      const gaining = ranking === "gainers";
      return {
        eligible: `${current} AND ${metric} ${gaining ? ">" : "<"} ${previous}`,
        orderBy: `${metric} - ${previous} ${gaining ? "DESC" : "ASC"}`,
      };
    }
    default:
      return { eligible: current, orderBy: descending };
  }
}

export async function queryProducts(
  filters: ProductFilters,
  baselines: BaselineRanges,
  all?: boolean,
): Promise<ProductsData> {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const dimension = DIMENSIONS[filters.dimension];
  const sort = SORTS[filters.metric];
  const { eligible, orderBy } = productRanking(sort, filters.ranking);
  const measures = Object.entries(MEASURES);
  const period = periodSql("DATE(order_processed_at_local_datetime)");
  const { offset, limit } = productWindow(filters.page, all);
  const result = await warehouse.query({
    name: "products_ranked",
    cache: CACHE_POLICY.aggregate,
    maxRows: limit,
    sql: `WITH grouped AS (
      SELECT ${dimension.key} AS product_key,
        -- Equal timestamps choose a stable label directly, avoiding a scan of every order-line key just to break ties.
        ARRAY_AGG(${dimension.label} ORDER BY order_processed_at_local_datetime DESC, ${dimension.label} DESC LIMIT 1)[OFFSET(0)] AS label,
        MAX(${dimension.reference}) AS reference,
        ${measures.map(([name, column]) => period.sum(column, name)).join(",\n")},
        ${period.latest},
        -- The search: a title containing it, or an exact product, variant or SKU ID.
        LOGICAL_OR(@q = ''
          OR STRPOS(LOWER(IFNULL(product_title, '')), LOWER(@q)) > 0
          OR STRPOS(LOWER(IFNULL(product_variant_title, '')), LOWER(@q)) > 0
          OR LOWER(@q) IN (LOWER(IFNULL(product_id, '')), LOWER(IFNULL(product_variant_id, '')), LOWER(IFNULL(sku, '')))) AS matches
      FROM ${warehouse.table(PRODUCTS_RELATION)}
      WHERE sm_store_id = @store_id AND is_order_sm_valid = TRUE
        AND ${SALES_CHANNEL_PREDICATE}
        AND ${period.dateTimeRows("order_processed_at_local_datetime")}
      GROUP BY product_key
    )
    SELECT ${PERIOD_COVERAGE},
      ${measures.flatMap(([name]) => [`SUM(${name}) OVER () AS total_${name}`, `SUM(previous_${name}) OVER () AS total_previous_${name}`, `SUM(second_${name}) OVER () AS total_second_${name}`]).join(",\n")},
      MIN(${sort}) OVER () AS minimum_value,
      COUNTIF(${eligible}) OVER () AS matched_count
    FROM grouped ${filters.entity ? "WHERE product_key = @entity" : ""}
    -- Rank only eligible rows after computing full totals and coverage.
    QUALIFY ${eligible}
    ORDER BY ${orderBy} NULLS LAST, product_key LIMIT ${limit} OFFSET ${offset}`,
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      { name: "channel", type: "STRING", value: filters.channel ?? "" },
      { name: "q", type: "STRING", value: filters.q ?? "" },
      ...(filters.entity ? [{ name: "entity", type: "STRING" as const, value: filters.entity }] : []),
      ...periodParams(filters.range, baselines[0], baselines[1]),
    ],
  });
  const rows = decodeRows(ProductRow, result.rows, PRODUCTS_RELATION);
  return productPage(rows, rows[0]?.matched_count ?? 0n, filters.page, all);
}

/** One bounded catalog lookup for the visible identities, independent of financial report availability. */
export async function queryProductImages(filters: Pick<ProductFilters, "storeId" | "dimension">, keys: string[]) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  if (!keys.length) return new Map<string, string | null>();
  const result = await warehouse.query({
    name: "product_images",
    cache: CACHE_POLICY.aggregate,
    maxRows: keys.length,
    sql: `SELECT ${DIMENSIONS[filters.dimension].key} AS product_key,
      ARRAY_AGG(TRIM(primary_product_image_url)
        ORDER BY product_variant_updated_at DESC, primary_product_image_url DESC LIMIT 1)[OFFSET(0)] AS image_url
      FROM ${warehouse.table(PRODUCT_IMAGES_RELATION)}
      WHERE sm_store_id = @store_id AND ${DIMENSIONS[filters.dimension].key} IN UNNEST(JSON_VALUE_ARRAY(@product_keys))
        AND NULLIF(TRIM(primary_product_image_url), '') IS NOT NULL
      GROUP BY product_key`,
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      { name: "product_keys", type: "STRING", value: JSON.stringify(keys) },
    ],
  });
  return new Map(
    decodeRows(ProductImageRow, result.rows, PRODUCT_IMAGES_RELATION).map((row) => [row.product_key, row.image_url]),
  );
}

/** Roster before ranking or channel selection, so top products never hide a channel. */
export async function queryProductChannels(filters: ReportFilters): Promise<string[]> {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const result = await warehouse.query({
    name: "product_channels",
    cache: CACHE_POLICY.aggregate,
    maxRows: 50,
    sql: `SELECT DISTINCT IFNULL(sm_channel, '(none)') AS channel
      FROM ${warehouse.table(PRODUCTS_RELATION)}
      WHERE sm_store_id = @store_id AND is_order_sm_valid = TRUE
        AND ${dateTimeWindow("order_processed_at_local_datetime", "@start_date", "@end_date")}
      ORDER BY channel`,
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      { name: "start_date", type: "DATE", value: filters.range.from },
      { name: "end_date", type: "DATE", value: filters.range.to },
    ],
  });
  return decodeRows(ProductChannelRow, result.rows, PRODUCTS_RELATION).map((row) => row.channel);
}
