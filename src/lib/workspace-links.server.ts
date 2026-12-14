import "server-only";
import { readConfig } from "@/lib/config/env.server";
import { isPublicDemoVisitor } from "@/lib/auth/authenticate";
import type { Viewer, ViewerAccess } from "@/lib/auth/require-viewer";

/** Return to the current workspace, even if the viewer has since opened another one. */
export function adminHref(viewer: Viewer, config = readConfig()): string | null {
  if (isPublicDemoVisitor(viewer)) return null;
  const origin =
    config.status === "ok" && (config.mode === "managed" || config.mode === "managed-dev")
      ? config.managed.dataApiUrl
      : "https://urchin.sourcemedium.com";
  const path = viewer.kind === "sourcemedium" ? `/app/${viewer.organizationId}/dashboard` : "/app";
  return new URL(path, origin).href;
}

export function storeSourcesHref(storeId: string, access: Pick<ViewerAccess, "mode" | "viewer">): string | null {
  const admin = adminHref(access.viewer);
  if (!admin || access.mode === "sample") return admin;
  const url = new URL("/app/store-sources", admin);
  url.search = new URLSearchParams({ store: storeId }).toString();
  return url.href;
}
