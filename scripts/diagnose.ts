/**
 * pnpm diagnose (the doctor): checks configuration and, with a complete live
 * configuration,
 * the warehouse. Prints one status line naming the mode and guard, never a
 * credential. Sample mode makes no Google call. `--offline` (used by
 * `pnpm dev`) stops after the configuration check. `--dev-vars` (used by
 * `pnpm preview`) checks `.dev.vars`, the only file the Worker preview reads,
 * instead of the Next environment, and is always offline. In managed
 * development every check goes through SourceMedium's data API, never Google.
 */
import { execFileSync } from "node:child_process";
import { describeConfig, parseConfig } from "../src/lib/config/env.server";
import { loadManagedContext } from "../src/lib/data/managed-api.server";
import { managedWarehouse, warehouseFor } from "../src/lib/data/warehouse.server";
import { WarehouseError } from "../src/lib/data/warehouse-error";
import { connectionReportText } from "../src/lib/data/connection-report";
import { setLogEmitter } from "../src/lib/data/log";
import { loadLocalEnvironment, readDevVars, root } from "./lib/environment";

const devVars = process.argv.includes("--dev-vars");
const offline = devVars || process.argv.includes("--offline");
const ok = (message: string) => console.log(`  ✓ ${message}`);
const fail = (message: string) => console.error(`  ✗ ${message}`);

function trackedEnvFiles(): string[] | null {
  try {
    const output = execFileSync("git", ["ls-files", "-z", "--", ".env*", ".dev.vars*"], {
      cwd: root,
      encoding: "utf8",
    });
    return output.split("\0").filter((file) => file && file !== ".env.example");
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const vars = devVars ? readDevVars(root) : null;
  if (!devVars) loadLocalEnvironment();
  const config = parseConfig(devVars ? (vars ?? {}) : process.env);
  console.log(`SourceMedium app${devVars ? " (Worker preview, from .dev.vars)" : ""}: ${describeConfig(config)}`);

  const tracked = trackedEnvFiles();
  if (tracked && tracked.length > 0) {
    fail(
      `${tracked.join(", ")} ${tracked.length === 1 ? "is" : "are"} tracked by git; remove with \`git rm --cached <file>\` and rotate any secret it held.`,
    );
    process.exit(1);
  }

  if (config.status === "error") {
    for (const problem of config.problems) fail(problem.message);
    console.error(
      devVars
        ? "Fix .dev.vars (the Worker preview reads it, not .env.local), then run `pnpm preview` again. See docs/connect.md#test-the-worker-locally."
        : `Fix your environment settings (or .env.local for local development), then run \`pnpm diagnose\` again. See ${
            process.env.SM_HOSTING?.trim() ? "docs/managed.md" : "docs/cloud.md#debug-with-live-data"
          }.`,
    );
    process.exit(1);
  }
  if (devVars && !vars) {
    ok(
      "No .dev.vars file, so the Worker preview serves sample data. Paste the configuration block into .dev.vars to preview live data.",
    );
  }
  if (config.mode === "managed") {
    // Hosting's data path is SourceMedium's outbound Worker, which exists only there.
    fail(
      "SM_HOSTING=managed runs only on SourceMedium's hosting. To check your app's data from here, use SM_HOSTING=managed-dev with a developer token (docs/managed.md).",
    );
    process.exit(1);
  }
  if (offline) {
    if (!devVars && config.mode === "sample")
      ok(
        "Sample data needs no setup. For your own data, see docs/managed.md (SourceMedium hosts) or docs/connect.md (you host).",
      );
    if (config.mode === "managed-dev")
      ok(
        "Managed development reads your data through SourceMedium. Run `pnpm diagnose` to check the token and tables.",
      );
    if (config.mode === "local-gcloud")
      ok(
        "Local preview reads the warehouse as your own gcloud login. Run `pnpm diagnose` to check your access and tables (docs/local-preview.md).",
      );
    return;
  }

  if (tracked) ok("No secrets tracked in git");
  if (config.mode === "sample") {
    ok(
      "Sample mode makes no warehouse calls. If SourceMedium hosts the app, run `pnpm signin` (docs/managed.md#local-development). On your own hosting, enter a Development app block privately in environment settings (docs/cloud.md#debug-with-live-data), or .env.local for local development.",
    );
    return;
  }
  setLogEmitter(() => undefined);
  let warehouse =
    config.mode === "live" || config.mode === "local-gcloud" ? warehouseFor(config.live, config.storeId) : null;
  if (config.mode === "managed-dev") {
    try {
      warehouse = managedWarehouse(config.managed, await loadManagedContext(config.managed));
    } catch (error) {
      if (!(error instanceof WarehouseError)) throw error;
      fail(`SourceMedium data API: ${error.title}. ${error.remedy}`);
      process.exit(1);
    }
  }
  if (!warehouse) return;
  const report = await warehouse.checkConnection();
  console.log(connectionReportText(report));
  const healthy = !report.checks.some((check) => check.status === "fail");
  console.log(healthy ? "All checks passed." : "Some checks failed; see docs/operations.md for remedies.");
  if (!healthy) process.exit(1);
}

await main();
