import { cloudflareTest } from "@cloudflare/vitest-plugin";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { sampleEnvironment } from "./scripts/lib/sample-env";

/** Absolute path with forward slashes: Vite's alias matching needs them on Windows too. */
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url)).replace(/\\/g, "/");

// Blank app variables, and the settings the tests are written for (src/lib/test-settings.ts).
const testEnvironment = { ...sampleEnvironment, SM_TEST_SETTINGS: "1" };

const resolve = {
  alias: {
    "@/app.config": path("./app.config.ts"),
    "@/": path("./src/"),
    "server-only": path("./tests/helpers/empty-module.ts"),
  },
};

// The invariant tests run twice: in Node and in workerd, the runtime Cloudflare deploys.
const INVARIANTS = ["tests/invariants/**/*.test.ts"];
/** Request headers, React's cache, and stub resets for server code under test. */
const SERVER_SETUP = "tests/helpers/setup-server.ts";

export default defineConfig({
  resolve,
  test: {
    projects: [
      {
        resolve,
        test: {
          name: "node",
          env: testEnvironment,
          testTimeout: 30_000,
          environment: "node",
          include: [...INVARIANTS, "tests/unit/**/*.test.ts", "tests/static/**/*.test.ts", "src/**/*.test.ts"],
          setupFiles: [SERVER_SETUP],
        },
      },
      {
        resolve,
        plugins: [react()],
        test: {
          name: "dom",
          env: testEnvironment,
          testTimeout: 30_000,
          environment: "jsdom",
          // Node 25+ defines its own localStorage global, unusable without --localstorage-file,
          // which shadows jsdom's. The browser's storage is the one under test.
          execArgv: ["--no-experimental-webstorage"],
          include: ["tests/components/**/*.test.tsx", "src/features/**/*.test.tsx"],
          setupFiles: ["tests/helpers/setup-dom.ts"],
        },
      },
      {
        resolve,
        plugins: [
          cloudflareTest({
            miniflare: {
              compatibilityDate: "2026-06-30",
              compatibilityFlags: ["nodejs_compat"],
              // The query cache's optional shared tier, for tests/workerd.
              kvNamespaces: ["APP_QUERY_CACHE"],
            },
          }),
        ],
        test: {
          name: "workerd",
          env: testEnvironment,
          // tests/workerd holds checks that need the Workers runtime itself, such as a KV namespace.
          include: [...INVARIANTS, "tests/workerd/**/*.test.ts"],
          setupFiles: [SERVER_SETUP],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
