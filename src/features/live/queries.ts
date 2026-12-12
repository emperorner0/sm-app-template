import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError, assertStoreAccess } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { queryLiveFamily, queryLivePacing, queryLiveMer } from "./bigquery";
import { sampleLiveFamily, sampleLivePacing, sampleLiveMer } from "./sample";
import type { Family } from "./sql";

export async function getLiveFamily(storeId: string | null, family: Family, channels: string[]) {
  const access = await requireViewer();
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  if (access.mode === "live") return queryLiveFamily(storeId, family, channels);
  const stores = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  return {
    rows: sampleLiveFamily(stores, family, new Date()),
    stores,
    excluded: stores.filter((store) => !sampleLiveFamily([store], family, new Date()).length),
  };
}
export async function getLivePacing(storeId: string | null, channels: string[], daysAgo: number) {
  const access = await requireViewer();
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  if (access.mode === "live") return queryLivePacing(storeId, channels, daysAgo);
  const stores = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  return { rows: sampleLivePacing(stores, daysAgo, new Date()), stores };
}
export async function getLiveMer(storeId: string | null, channels: string[]) {
  const access = await requireViewer();
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  if (access.mode === "live") return queryLiveMer(storeId, channels);
  const stores = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  return { rows: sampleLiveMer(stores, new Date()), stores };
}
