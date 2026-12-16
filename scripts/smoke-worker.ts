/**
 * pnpm smoke:worker: run the built Worker (pnpm build:cloudflare) in workerd
 * and check the configuration modes and protected request paths end to end.
 * Live-mode tests use a generated, unregistered key and make no data requests.
 * Runtime values come from test bindings, never from your local app settings.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createTestServer } from "@cloudflare/test-server";
import { bindings } from "cf/config";
import settings from "../worker-settings.json";
import { appConfig } from "../app.config";
import { root, workerProject } from "./lib/environment";
import { sampleEnvironment } from "./lib/sample-env";
import { liveEnv, makeServiceAccountKey } from "../tests/helpers/service-account";

const PASSWORD = "SmokeTestPassword0123456789abc";
const signedIn = { Authorization: `Basic ${btoa(`viewer:${PASSWORD}`)}` };
const FIRST = appConfig.nav[0]?.href ?? "/";
const LAST = appConfig.nav.at(-1)?.href ?? FIRST;
const CLIP = "/sample-creatives/creative-03.mp4";
const CLIP_BYTES = statSync(join(root, "public", CLIP)).size;

const access = "CF_ACCESS_TEAM_DOMAIN=example.cloudflareaccess.com\nCF_ACCESS_AUD=" + "a".repeat(64) + "\n";
const dataValues = Object.fromEntries(
  Object.entries(liveEnv(await makeServiceAccountKey(), { APP_BASIC_AUTH: undefined })).filter(
    (entry) => entry[1] !== undefined,
  ),
);
const connection = `SM_CONNECTION=${btoa(JSON.stringify({ version: 1, values: dataValues }))}\n`;
const live =
  Object.entries(dataValues)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n") + "\n";

type Mode = {
  name: string;
  env: string;
  workerEnv?: "preview";
  /** Path, request, status, text the body contains, headers the response carries. */
  checks: [
    string,
    { method?: string; sameOrigin?: boolean; headers?: Record<string, string> },
    number,
    string?,
    Record<string, string>?,
  ][];
};
const modes: Mode[] = [
  {
    name: "public sample",
    env: "",
    checks: [
      ["/healthz", {}, 200],
      ["/connection", {}, 200, "Check connection"],
      ["/connection/check", { method: "POST", sameOrigin: true }, 200, "sample"],
      ["/connection/check", { method: "POST", headers: { origin: "https://other.example" } }, 403],
      ["/data-dictionary?store=sample-store-a&relation=obt_orders", {}, 200, '"fields":'],
      [FIRST, {}, 200, "Sample data"],
      [LAST, {}, 200, "Sample data"],
      // An encoded # and & in one value must not cut or add parameters.
      [`${LAST}?q=%23smoke%26%25store%3Devil&store=smoke`, {}, 200, `href="${FIRST}?store=smoke"`],
      // ASSETS sends whole files; worker.ts answers the range a video player asks for.
      // Safari plays a clip only with its own type and a 206.
      [
        CLIP,
        { headers: { Range: "bytes=0-1" } },
        206,
        undefined,
        { "content-range": `bytes 0-1/${CLIP_BYTES}`, "content-type": "video/mp4" },
      ],
      [CLIP, {}, 200, undefined, { "accept-ranges": "bytes", "content-type": "video/mp4" }],
    ],
  },
  {
    name: "protected sample",
    env: `APP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [
      [FIRST, {}, 401],
      ["/connection", {}, 401],
      ["/connection/check", { method: "POST", sameOrigin: true }, 401],
      ["/data-dictionary?store=sample-store-a&relation=obt_orders", {}, 401],
      [FIRST, { headers: { RSC: "1" } }, 401],
      [FIRST, { headers: { RSC: "1", "Next-Router-Prefetch": "1" } }, 401],
      [FIRST, { method: "POST", headers: { "Next-Action": "x" } }, 401],
      [
        FIRST,
        { headers: { "x-middleware-subrequest": "middleware:middleware:middleware:middleware:middleware" } },
        401,
      ],
      ["/%5Fnext/static/x", {}, 401],
      ["/HEALTHZ", {}, 401],
      ["/overview;x", {}, 401],
      ["/_next/static/../overview", {}, 401],
      ["/sample-creatives/creative-01.svg", {}, 401],
      [CLIP, { headers: { Range: "bytes=0-1" } }, 401],
      ["/paid-marketing/export", {}, 401],
      [FIRST, { headers: signedIn }, 200, "Sample data"],
      // Files from public/ (and the build id) pass the guard too (runWorkerFirst in cloudflare.config.ts).
      ["/BUILD_ID", {}, 401],
      ["/healthz", {}, 200],
      // The app icon carries no data and loads before a viewer signs in.
      ["/icon.svg", {}, 200, "<svg"],
      ["/ICON.SVG", {}, 401],
      ["/x/icon.svg", {}, 401],
    ],
  },
  { name: "sample Access", env: access, checks: [[FIRST, {}, 403]] },
  { name: "live Basic", env: live + `APP_BASIC_AUTH=viewer:${PASSWORD}\n`, checks: [[FIRST, {}, 401]] },
  { name: "live Access", env: live + access, checks: [[FIRST, {}, 403]] },
  { name: "live without guard", env: live, checks: [[FIRST, {}, 503, "APP_BASIC_AUTH"]] },
  {
    name: "preview missing configuration",
    workerEnv: "preview",
    env: "",
    checks: [
      ["/healthz", {}, 200],
      [FIRST, {}, 503, "requires live data"],
      [FIRST, { headers: { RSC: "1", "Next-Router-Prefetch": "1" } }, 503],
      ["/data-dictionary?store=sample-store-a&relation=obt_orders", {}, 503],
      ["/sample-creatives/creative-01.svg", {}, 503],
    ],
  },
  {
    name: "preview live Basic",
    workerEnv: "preview",
    env: live + `APP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [[FIRST, {}, 401]],
  },
  {
    name: "preview live without guard",
    workerEnv: "preview",
    env: live,
    checks: [[FIRST, {}, 503, "APP_BASIC_AUTH"]],
  },
  {
    name: "connection Basic",
    env: connection + `APP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [
      [FIRST, {}, 401],
      ["/connection", {}, 401],
      ["/paid-marketing/export", {}, 401],
      ["/connection", { headers: signedIn }, 200, "Live data"],
    ],
  },
  { name: "connection Access", env: connection + access, checks: [[FIRST, {}, 403]] },
  {
    name: "preview connection Basic",
    workerEnv: "preview",
    env: connection + `APP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [[FIRST, {}, 401]],
  },
  {
    name: "connection without guard",
    env: connection,
    checks: [[FIRST, {}, 503, "APP_BASIC_AUTH"]],
  },
  {
    name: "malformed connection",
    env: `SM_CONNECTION=invalid\nAPP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [[FIRST, {}, 503, "SM_CONNECTION"]],
  },
  {
    name: "mixed connection formats",
    env: connection + live + `APP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [[FIRST, {}, 503, "not both"]],
  },
  { name: "both guards", env: access + `APP_BASIC_AUTH=viewer:${PASSWORD}\n`, checks: [[FIRST, {}, 503]] },
  {
    name: "partial Access domain",
    env: "CF_ACCESS_TEAM_DOMAIN=example.cloudflareaccess.com\n",
    checks: [[FIRST, {}, 503]],
  },
  { name: "partial Access audience", env: "CF_ACCESS_AUD=" + "a".repeat(64) + "\n", checks: [[FIRST, {}, 503]] },
  { name: "malformed Basic", env: "APP_BASIC_AUTH=viewer:short\n", checks: [[FIRST, {}, 503]] },
  {
    name: "partial live configuration",
    env: `SM_APPLICATION_ID=0b6f7a52-3c4e-4d1f-9a2b-1c2d3e4f5a6b\nAPP_BASIC_AUTH=viewer:${PASSWORD}\n`,
    checks: [[FIRST, {}, 503, "SM_APP_KEY is missing"]],
  },
];

const fixedStoreMode: (typeof modes)[number] = {
  name: "fixed-store sample",
  env: `APP_BASIC_AUTH=viewer:${PASSWORD}\nAPP_STORE_ID=sample-store-b\n`,
  checks: [
    [FIRST, {}, 401],
    [FIRST, { headers: signedIn }, 200, "Sample data"],
    [`${FIRST}?store=sample-store-b`, { headers: signedIn }, 200, "Sample data"],
    [`${FIRST}?store=sample-store-a`, { headers: signedIn }, 403, "This store is not available"],
    [`${FIRST}?store=sample-store-b&store=sample-store-a`, { headers: signedIn }, 403],
    [`${FIRST}?store=sample-store-a`, { headers: { ...signedIn, RSC: "1", "Next-Router-Prefetch": "1" } }, 403],
    [`${FIRST}?store=sample-store-a`, { method: "POST", headers: { ...signedIn, "Next-Action": "x" } }, 403],
    [
      `${FIRST}?store=sample-store-a`,
      { headers: { ...signedIn, "x-middleware-subrequest": "middleware:middleware:middleware:middleware:middleware" } },
      403,
    ],
    ["/paid-marketing/export?store=sample-store-a", { headers: signedIn }, 403],
    ["/data-dictionary?store=sample-store-a&relation=obt_orders", { headers: signedIn }, 403],
    ["/data-dictionary?store=sample-store-b&relation=obt_orders", { headers: signedIn }, 200, '"fields":'],
  ],
};
modes.push(fixedStoreMode, {
  name: "invalid store restriction",
  env: 'APP_STORE_ID=" invalid-store"\n',
  checks: [[FIRST, {}, 503, "APP_STORE_ID"]],
});

// The export belongs to the removable Paid marketing example.
if (appConfig.nav.some((item) => item.href === "/paid-marketing")) {
  const download = "/paid-marketing/export?store=sample-store-a&from=2026-09-01&to=2026-09-07&channel=meta_ads";
  modes[0]?.checks.push([download, {}, 200, '"data_mode","store_id"']);
  modes[1]?.checks.push([download, { headers: signedIn }, 200, '"sample","sample-store-a"']);
  fixedStoreMode.checks.push([
    "/paid-marketing/export?from=2026-09-01&to=2026-09-07&channel=meta_ads",
    { headers: signedIn },
    200,
    '"sample","sample-store-b"',
  ]);
}

// New examples exercise real Workers rendering/downloads and the same fixed-store guard.
for (const [feature, path, content] of [
  ["/geography", "/geography", "Shipping destinations"],
  ["/geography", "/geography/export", '"valid_orders"'],
  ["/overview", "/overview/export.json", '"report":"overview"'],
  ["/data", "/data", "Data health"],
] as const) {
  if (!appConfig.nav.some((item) => item.href === feature)) continue;
  const scope = "from=2026-09-01&to=2026-09-07";
  modes[0]?.checks.push([`${path}?store=sample-store-a&${scope}`, {}, 200, content]);
  modes[1]?.checks.push([path, {}, 401]);
  fixedStoreMode.checks.push([`${path}?store=sample-store-a&${scope}`, { headers: signedIn }, 403]);
  fixedStoreMode.checks.push([`${path}?${scope}`, { headers: signedIn }, 200, content]);
}

const failures: string[] = [];
// Give this test build its own synthetic bindings. Keep the checked deployment artifact intact.
const project = mkdtempSync(join(tmpdir(), "sm-worker-smoke-"));
const worker = createTestServer({ workers: [{ projectDir: project }] });
try {
  const output = ".cloudflare/output/v1";
  cpSync(join(workerProject, output), join(project, output), { recursive: true });
  const configPath = join(project, output, "workers/default/worker.config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  for (const name of Object.keys(sampleEnvironment)) config.env[name] = { type: "text", value: "" };
  writeFileSync(configPath, JSON.stringify(config));
  // An owner adds variables to worker-settings.json (live intent, a store restriction, Access
  // sign-in); a mode sets those up itself. It takes only what makes each Worker that Worker: its
  // environment name, and a preview's demand for live data.
  const production: Record<string, string | undefined> = settings.vars;
  const preview: Record<string, string | undefined> = settings.preview.vars;
  for (const mode of modes) {
    const own =
      mode.workerEnv === "preview"
        ? { APP_ENVIRONMENT: preview.APP_ENVIRONMENT, APP_REQUIRE_LIVE: preview.APP_REQUIRE_LIVE }
        : { APP_ENVIRONMENT: production.APP_ENVIRONMENT };
    const values = { ...sampleEnvironment, ...own, ...parseEnv(mode.env) };
    const envOverrides = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, bindings.text(value ?? "")]),
    );
    await worker.update({ workers: [{ projectDir: project, envOverrides }] });
    const { url } = await worker.listen();
    for (const [path, { sameOrigin, ...init }, status, text, headers = {}] of mode.checks) {
      if (sameOrigin) init.headers = { ...init.headers, origin: url.origin };
      const response = await worker.fetch(new URL(path, url), init);
      const body = await response.text();
      const ok =
        response.status === status &&
        (!text || body.includes(text)) &&
        Object.entries(headers).every(([name, value]) => response.headers.get(name) === value);
      console.log(`${ok ? "✓" : "✗"} ${mode.name}: ${path} → ${response.status}`);
      if (!ok)
        failures.push(
          `${mode.name}: ${path} answered ${response.status}, expected ${status}${text ? ` containing "${text}"` : ""}${Object.keys(headers).length ? ` with ${JSON.stringify(headers)}` : ""}.`,
        );
    }
  }
} finally {
  try {
    await worker.close();
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log("Worker smoke passed in workerd.");
