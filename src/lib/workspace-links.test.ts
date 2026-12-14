import { expect, it, vi } from "vitest";
import { adminHref, storeSourcesHref } from "./workspace-links.server";

it.each(["member", "agency"] as const)(
  "returns a hosted %s to this workspace on the configured admin site",
  (access) => {
    vi.stubEnv("SM_HOSTING", "managed-dev");
    vi.stubEnv("SM_DATA_API_URL", "https://urchin-staging.sourcemedium.com/api/app-data/v1");
    const organizationId = "73f7a415-ec34-4da1-a122-4365d912b474";
    expect(adminHref({ kind: "sourcemedium", access, organizationId, userId: "user", email: null, name: null })).toBe(
      `https://urchin-staging.sourcemedium.com/app/${organizationId}/dashboard`,
    );
  },
);

it("opens the managed workspace and carries the exact store key through the URL", () => {
  vi.stubEnv("SM_HOSTING", "managed-dev");
  vi.stubEnv("SM_DATA_API_URL", "https://urchin.test/api/app-data/v1");
  const href = storeSourcesHref("store & branch", { mode: "live", viewer: { kind: "developer" } });
  expect(href).toBe("https://urchin.test/app/store-sources?store=store+%26+branch");
});
it("sends demo visitors to the generic Admin entry without linking a private workspace or store", () => {
  const viewer = {
    kind: "sourcemedium",
    access: "public",
    organizationId: "demo-org",
    userId: null,
    email: null,
    name: null,
  } as const;
  vi.stubEnv("SM_HOSTING", "managed-dev");
  vi.stubEnv("SM_DATA_API_URL", "https://urchin.test/api/app-data/v1");
  expect(adminHref(viewer)).toBe("https://urchin.test/app");
  expect(storeSourcesHref("democo", { mode: "live", viewer })).toBeNull();
});
