import type { NextConfig } from "next";
import { buildId } from "./scripts/lib/build-id";
import { SECURITY_HEADERS } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // SM_TEST_SETTINGS is set only for the browser tests' build (src/lib/test-settings.ts).
  env: { SM_BUILD_ID: buildId(), SM_TEST_SETTINGS: process.env.SM_TEST_SETTINGS ?? "" },
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({ key, value })),
      },
    ];
  },
};

export default nextConfig;
