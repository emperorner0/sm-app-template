import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError, assertStoreAccess } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { queryLiveHours, queryLiveToday } from "./bigquery";
import { sampleLiveHours, sampleLiveToday } from "./sample";

export async function getLiveToday(storeId: string | null, channels: string[]) {
  const access = await requireViewer();
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  if (access.mode === "live") return queryLiveToday(storeId, channels);
  const all = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  const rows = sampleLiveToday(all, new Date(), channels);
  const stores = all.filter((store) => rows.some((row) => row.sm_store_id === store.id));
  return { rows, stores, excluded: all.filter((store) => !stores.includes(store)) };
}
export async function getLiveHours(storeId: string | null, channels: string[]) {
  const access = await requireViewer();
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  if (access.mode === "live") return queryLiveHours(storeId, channels);
  const all = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  const rows = sampleLiveHours(all, new Date(), channels);
  return { rows, stores: all.filter((store) => rows.some((row) => row.sm_store_id === store.id)) };
}
