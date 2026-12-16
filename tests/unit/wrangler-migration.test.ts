/**
 * A copy updated from a template that configured its Worker in wrangler.jsonc keeps its
 * Worker name and runtime variables: pnpm check carries them into worker-settings.json
 * and names every other changed setting instead of dropping it.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateWranglerConfig } from "../../scripts/lib/wrangler-migration";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** The template's last wrangler.jsonc, before the cf CLI replaced it (comments shortened). */
const LAST_TEMPLATE = `{
  "$schema": "node_modules/wrangler/config-schema.json",
  // A unique Worker name for this app (docs/connect.md); keep it once deployed.
  "name": "sm-app",
  "main": "worker.ts",
  "compatibility_date": "2026-06-30",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": ".open-next/assets",
    "binding": "ASSETS",
    "run_worker_first": ["/*", "!/_next/static/*"],
    "html_handling": "none",
    "not_found_handling": "none",
  },
  "observability": { "logs": { "enabled": true } },
  "keep_vars": true,
  "workers_dev": true,
  "preview_urls": false,
  "vars": { "APP_ENVIRONMENT": "production" },
  // "kv_namespaces": [{ "binding": "APP_QUERY_CACHE", "id": "<id from wrangler kv namespace create>" }],
  "env": {
    "preview": {
      "workers_dev": false,
      "preview_urls": true,
      "vars": { "APP_REQUIRE_LIVE": "true", "APP_ENVIRONMENT": "preview" },
      "previews": {
        "vars": { "APP_REQUIRE_LIVE": "true", "APP_ENVIRONMENT": "preview" },
      },
    },
  },
}
`;
/** Its first: the OpenNext entry and no preview environment yet. */
const FIRST_TEMPLATE = `{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "sm-app",
  "main": ".open-next/worker.js",
  "compatibility_date": "2026-06-30",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "directory": ".open-next/assets", "binding": "ASSETS" },
  "observability": { "logs": { "enabled": true } },
  "workers_dev": true,
  "preview_urls": false,
}
`;

/**
 * worker-settings.json as the template ships it, which an update brings to a copy. The
 * checkout's own file holds what its owner set, so these tests don't start from it.
 */
const SHIPPED_SETTINGS = {
  name: "sm-app",
  vars: { APP_ENVIRONMENT: "production" },
  preview: { vars: { APP_ENVIRONMENT: "preview", APP_REQUIRE_LIVE: "true" } },
};

function copy(wrangler?: string) {
  const dir = mkdtempSync(join(tmpdir(), "sm-wrangler-migration-"));
  directories.push(dir);
  writeFileSync(join(dir, "worker-settings.json"), `${JSON.stringify(SHIPPED_SETTINGS, null, 2)}\n`);
  if (wrangler !== undefined) writeFileSync(join(dir, "wrangler.jsonc"), wrangler);
  const settings = () => JSON.parse(readFileSync(join(dir, "worker-settings.json"), "utf8"));
  return { dir, settings, wrangler: () => existsSync(join(dir, "wrangler.jsonc")) };
}

describe("upgrading from wrangler.jsonc", () => {
  it("does nothing without a wrangler.jsonc", async () => {
    const app = copy();
    const before = readFileSync(join(app.dir, "worker-settings.json"), "utf8");
    expect(await migrateWranglerConfig(app.dir)).toEqual([]);
    expect(readFileSync(join(app.dir, "worker-settings.json"), "utf8")).toBe(before);
  });

  it("carries the Worker name and both environments' variables, then deletes wrangler.jsonc", async () => {
    const app = copy(
      LAST_TEMPLATE.replace('"name": "sm-app"', '"name": "acme-app"')
        .replace(
          '"vars": { "APP_ENVIRONMENT": "production" }',
          '"vars": { "APP_ENVIRONMENT": "production", "APP_STORE_ID": "store_a" }',
        )
        .replaceAll(
          '"APP_REQUIRE_LIVE": "true", "APP_ENVIRONMENT": "preview"',
          '"APP_REQUIRE_LIVE": "true", "APP_ENVIRONMENT": "preview", "APP_STORE_ID": "store_a"',
        ),
    );
    const problems = await migrateWranglerConfig(app.dir);
    expect(problems).toEqual([expect.stringContaining("wrangler.jsonc is deleted; review and commit both changes.")]);
    expect(app.wrangler()).toBe(false);
    expect(app.settings()).toEqual({
      name: "acme-app",
      vars: { APP_ENVIRONMENT: "production", APP_STORE_ID: "store_a" },
      preview: { vars: { APP_ENVIRONMENT: "preview", APP_REQUIRE_LIVE: "true", APP_STORE_ID: "store_a" } },
    });
    // The next check passes.
    expect(await migrateWranglerConfig(app.dir)).toEqual([]);
  });

  it("accepts every value the template shipped, from its first wrangler.jsonc on", async () => {
    const app = copy(FIRST_TEMPLATE.replace('"name": "sm-app"', '"name": "first-copy"'));
    expect(await migrateWranglerConfig(app.dir)).toEqual([expect.stringContaining("wrangler.jsonc is deleted")]);
    expect(app.settings().name).toBe("first-copy");
  });

  it("names the settings it cannot carry and keeps wrangler.jsonc for them", async () => {
    const changed = LAST_TEMPLATE.replace('"name": "sm-app"', '"name": "acme-app"')
      .replace('"workers_dev": true', '"workers_dev": false')
      .replace(
        '// "kv_namespaces": [{ "binding": "APP_QUERY_CACHE", "id": "<id from wrangler kv namespace create>" }],',
        '"kv_namespaces": [{ "binding": "APP_QUERY_CACHE", "id": "abc123" }],',
      )
      .replace(
        '"vars": { "APP_ENVIRONMENT": "production" }',
        '"vars": { "APP_ENVIRONMENT": "production", "LIMIT": 5 }',
      );
    const app = copy(changed);
    const problems = await migrateWranglerConfig(app.dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("move vars.LIMIT, workers_dev, kv_namespaces by hand");
    expect(problems[0]).toContain("docs/managed.md#upgrading-from-wranglerjsonc");
    expect(app.wrangler()).toBe(true);
    expect(app.settings().name).toBe("acme-app");
    // Until wrangler.jsonc is deleted, every check names the same settings.
    expect(await migrateWranglerConfig(app.dir)).toEqual(problems);
  });

  it("refuses a wrangler.jsonc it cannot parse", async () => {
    const app = copy('{ "name": ');
    expect(await migrateWranglerConfig(app.dir)).toEqual([expect.stringContaining("does not parse")]);
    expect(app.wrangler()).toBe(true);
  });
});
