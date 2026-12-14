import "server-only";
import { readConfig } from "@/lib/config/env.server";
import { isPublicDemoVisitor } from "@/lib/auth/authenticate";
import type { Viewer, ViewerAccess } from "@/lib/auth/require-viewer";

/** Only signed-in workspace viewers get an organization-specific destination. */
export function adminHref(viewer: Viewer, config = readConfig()): string {
  const origin =
    config.status === "ok" && (config.mode === "managed" || config.mode === "managed-dev")
      ? config.managed.dataApiUrl
      : "https://urchin.sourcemedium.com";
  const path =
    viewer.kind === "sourcemedium" && !isPublicDemoVisitor(viewer) ? `/app/${viewer.organizationId}/dashboard` : "/app";
  return new URL(path, origin).href;
}

export function storeSourcesHref(storeId: string, access: Pick<ViewerAccess, "mode" | "viewer">): string | null {
  if (isPublicDemoVisitor(access.viewer)) return null;
  const admin = adminHref(access.viewer);
  if (access.mode === "sample") return admin;
  const url = new URL("/app/store-sources", admin);
  url.search = new URLSearchParams({ store: storeId }).toString();
  return url.href;
}
