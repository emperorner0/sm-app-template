import { cookies } from "next/headers";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { requireViewer } from "@/lib/auth/require-viewer";
import { loadStores, resolveReportStore } from "@/lib/data/stores.server";
import { single, type SearchParams } from "@/lib/filters";
import { loadModuleAvailability } from "@/lib/data/module-readiness.server";
import { adminHref } from "@/lib/workspace-links.server";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export default async function Navigation({
  params: routeParams,
  searchParams,
}: {
  params?: Promise<{ report?: string[] }>;
  searchParams: Promise<SearchParams>;
}) {
  const access = await requireViewer();
  const [resolvedRoute, params] = await Promise.all([routeParams, searchParams]);
  const isLiveRoute = resolvedRoute?.report?.[0] === "live";
  const store = single(params, "store");
  const allStores = access.storeId === null && single(params, "scope") === "all";
  return (
    <AppSidebar
      // Never awaited here: the sidebar renders at once and moves reports to "Needs data" when this resolves.
      missing={resolveReportStore(store)
        .then(async (resolved) =>
          resolved.status === "no_store"
            ? {}
            : (await loadModuleAvailability(resolved.storeId, undefined, allStores, !isLiveRoute)).missing,
        )
        .catch(() => ({}))}
      fixedStore={access.storeId !== null}
      storeCount={loadStores().then(
        (stores) => stores.length,
        () => null,
      )}
      adminUrl={adminHref(access.viewer)}
      sample={access.mode === "sample"}
      theme={parseTheme((await cookies()).get(THEME_COOKIE)?.value)}
    />
  );
}
