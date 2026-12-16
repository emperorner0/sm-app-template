/**
 * Every release check with stage durations, then upload of the checked Worker build.
 * Browser tests run on their own Next.js build (scripts/test-browser.mjs);
 * the Worker smoke test runs the build that uploads. Never skip a stage on a cache hit.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { activeBindingProblems, activeBindings, cfBin, cfJson } from "./lib/active-bindings.mjs";
import { releaseProject } from "./lib/release-project.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const publish = args[0] === "--publish";
if (publish) args.shift();
const target = args[0]?.startsWith("--preview") ? args.shift() : undefined;
if ((target && !["--preview", "--preview-base"].includes(target)) || (!publish && args.length)) {
  throw new Error("Expected --preview or --preview-base.");
}
const buildArgs = target ? [target] : [];
const mode = target ? "preview" : "production";
const command = target === "--preview" ? ["previews", "deploy"] : ["deploy"];
const release = publish ? releaseProject(process.cwd()) : undefined;
const env = { ...process.env, SM_RELEASE_PROJECT: release?.project ?? "" };
const stages = ["check", "test:secrets", "test:browser", "smoke:worker"];
const started = Date.now();
const results = [];
try {
  for (const stage of stages) {
    const stageStarted = Date.now();
    console.log(`\nRelease stage: ${stage}`);
    const result = spawnSync("pnpm", [stage, ...(stage === "test:secrets" ? buildArgs : [])], {
      env,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    const seconds = Number(((Date.now() - stageStarted) / 1000).toFixed(1));
    const status = result.status ?? 1;
    results.push({ stage, seconds, status });
    console.log(`Release stage ${stage}: ${status === 0 ? "passed" : "failed"} (${seconds}s)`);
    if (status !== 0) {
      process.exitCode = status;
      break;
    }
  }
  mkdirSync(".sm", { recursive: true });
  writeFileSync(
    ".sm/release-timings.json",
    JSON.stringify({ seconds: (Date.now() - started) / 1000, stages: results }, null, 2) + "\n",
  );
  console.log("Release durations: .sm/release-timings.json. These timings do not replace hosted verification.");
  // A deploy replaces the active version; a branch preview and a dry run leave it serving.
  if (release && !process.exitCode && command[0] === "deploy" && !args.includes("--dry-run")) {
    const config = JSON.parse(
      readFileSync(join(release.project, ".cloudflare/output/v1/workers/default/worker.config.json"), "utf8"),
    );
    const problems = activeBindingProblems(config.name, config.env ?? {}, (worker) =>
      activeBindings(worker, cfJson(release.project, mode)),
    );
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) process.exitCode = 1;
  }
  if (release && !process.exitCode) {
    const result = spawnSync(process.execPath, [cfBin, ...command, "--mode", mode, "--prebuilt", ...args], {
      cwd: release.project,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
} finally {
  release?.dispose();
}
