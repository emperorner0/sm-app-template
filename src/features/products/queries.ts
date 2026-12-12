import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { parseChoice, single, type ReportFilters, type SearchParams } from "@/lib/filters";
import { queryProductChannels, queryProducts, queryProductCoverage, queryProductImages } from "./bigquery";
import { MAX_PRODUCT_SEARCH, type Product, type ProductCoverage } from "./rows";
import { productPageParam } from "./paging";
import { sampleProductSource, sampleProducts, aggregateProductCoverage } from "./sample";
import type { BaselineRanges, Polarity } from "@/lib/comparison";
import { WarehouseError } from "@/lib/data/warehouse-error";

export const PRODUCT_DIMENSIONS = [
  { value: "product", label: "Product" },
  { value: "variant", label: "Variant" },
] as const;
/** `better` colors each change; refunds are positive amounts here, so fewer is better. */
export const PRODUCT_METRICS = [
  { value: "revenue", label: "Net revenue", better: "higher" },
  { value: "units", label: "Net units", better: "higher" },
  { value: "profit", label: "Product gross profit", better: "higher" },
  { value: "refunds", label: "Refund amount", better: "lower" },
  { value: "refunded_units", label: "Refunded units", better: "lower" },
] as const satisfies readonly { value: string; label: string; better: Polarity }[];
export const PRODUCT_RANKINGS = [
  { value: "value", label: "Largest value" },
  { value: "gainers", label: "Period gainers" },
  { value: "decliners", label: "Period decliners" },
  { value: "current", label: "Selected period only" },
  { value: "prior", label: "Comparison only" },
] as const;
export type ProductDimension = (typeof PRODUCT_DIMENSIONS)[number]["value"];
export type ProductMetric = (typeof PRODUCT_METRICS)[number]["value"];
/** Which way a product metric should move, from PRODUCT_METRICS. */
export function productPolarity(metric: ProductMetric): Polarity {
  return PRODUCT_METRICS.find((item) => item.value === metric)?.better ?? "neutral";
}
export type ProductFilters = ReportFilters & {
  dimension: ProductDimension;
  metric: ProductMetric;
  channel?: string | null;
  entity?: string | null;
  ranking?: (typeof PRODUCT_RANKINGS)[number]["value"];
  /** Title contains, or an exact product, variant or SKU ID; case-insensitive. */
  q?: string | null;
  /** 1-based page of PRODUCT_PAGE_SIZE rows. */
  page?: number;
};
/**
 * One page of ranked rows. `matched` counts every ranked product the search
 * matches; `hasMore` is a later page within MAX_PRODUCT_ROWS; `truncated` says
 * matches exist past that bound.
 */
export type ProductsData = { rows: Product[]; hasMore: boolean; matched: bigint; page: number; truncated: boolean };

export function productOptions(params: SearchParams) {
  return {
    entity: single(params, "entity")?.slice(0, 2000) || null,
    ranking: parseChoice(
      params,
      "ranking",
      PRODUCT_RANKINGS.map((item) => item.value),
      "value",
    ),
    dimension: parseChoice(
      params,
      "dimension",
      PRODUCT_DIMENSIONS.map((item) => item.value),
      "product",
    ),
    metric: parseChoice(
      params,
      "metric",
      PRODUCT_METRICS.map((item) => item.value),
      "revenue",
    ),
    q: single(params, "q")?.trim().slice(0, MAX_PRODUCT_SEARCH) || null,
    page: productPageParam(single(params, "page")),
  };
}

/** One page of ranked products, or with `all` the whole bounded set an export writes. */
export async function getProducts(
  filters: ProductFilters,
  baselines: BaselineRanges,
  options?: { all?: boolean },
): Promise<ProductsData> {
  const access = await requireViewer({ storeId: filters.storeId });
  const all = options?.all;
  return access.mode === "live" ? queryProducts(filters, baselines, all) : sampleProducts(filters, baselines, all);
}

/** Photos are optional decoration. Catalog failures remain logged by the warehouse and never hide valid metrics. */
export async function getProductImages(filters: Pick<ProductFilters, "storeId" | "dimension">, products: Product[]) {
  const access = await requireViewer({ storeId: filters.storeId });
  if (access.mode === "sample") return new Map(products.map((row) => [row.product_key, row.image_url]));
  try {
    return await queryProductImages(
      filters,
      products.map((row) => row.product_key),
    );
  } catch (error) {
    if (!(error instanceof WarehouseError)) throw error;
    return new Map<string, string | null>();
  }
}

export async function getProductChannels(filters: ReportFilters): Promise<string[]> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live"
    ? queryProductChannels(filters)
    : [
        ...new Set(
          sampleProductSource(filters.storeId, filters.range)
            .filter((row) => row.valid)
            .map((row) => row.channel ?? "(none)"),
        ),
      ].sort();
}

export async function getProductCoverage(
  filters: ReportFilters & Partial<Pick<ProductFilters, "channel" | "entity" | "dimension">>,
): Promise<ProductCoverage> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live"
    ? queryProductCoverage(filters)
    : aggregateProductCoverage(sampleProductSource(filters.storeId, filters.range), filters);
}
