import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError } from "@/lib/auth/store-access";
import { loadStores, reportingCurrency, type StoreOption } from "@/lib/data/stores.server";
import type { DateRange } from "@/lib/filters";
import type { StoreSummary } from "./rows";
import { queryStoreComparison } from "./bigquery";
import { sampleStoreComparison } from "./sample";
import type { BaselineRanges } from "@/lib/comparison";

export type StoreComparison = {
  store: StoreOption;
  currency: string | null;
  summary: StoreSummary | null;
  /** The store's first date with data, or null when unknown; sample stores have rows for any date. */
  dataStart: string | null;
  historyTimedOut?: boolean;
};

/** A portfolio is available only to viewers of an unrestricted deployment. */
export async function getStoreComparison(range: DateRange, baselines: BaselineRanges): Promise<StoreComparison[]> {
  const access = await requireViewer();
  if (access.storeId !== null) throw new StoreAccessError();
  const { stores, rows, starts } =
    access.mode === "live"
      ? await queryStoreComparison(range, baselines)
      : await loadStores().then((stores) => ({
          stores,
          rows: sampleStoreComparison(stores, range, baselines),
          starts: [],
        }));
  const summaries = new Map(rows.map((row) => [row.sm_store_id, row]));
  const dataStarts = new Map(starts?.map((row) => [row.sm_store_id, row.data_start]));
  return stores.map((store) => ({
    store,
    currency: reportingCurrency(store, access),
    summary: summaries.get(store.id) ?? null,
    dataStart: dataStarts.get(store.id) ?? null,
    historyTimedOut: starts === undefined,
  }));
}
