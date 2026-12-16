/**
 * A throwaway copy of the app with readme-tour-change.patch applied, so the
 * tour can end on the change built and running. The patch is what a coding
 * agent made of the request the tour types.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildSampleApp, ROOT } from "./sample-server";

const PATCH = resolve(import.meta.dirname, "readme-tour-change.patch");

function run(command: string, args: string[], cwd: string, hint = ""): string {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
    // The copy is thrown away, so its install must not set up commit hooks.
    env: { ...process.env, SKIP_INSTALL_SIMPLE_GIT_HOOKS: "1" },
  });
  // pnpm reports its errors on stdout, so the end of it travels with the failure.
  if (result.status !== 0)
    throw new Error(`${command} ${args[0]} failed preparing the changed app.${hint}\n${result.stdout.slice(-2000)}`);
  return result.stdout;
}

/** Fills the empty directory `copy` with this checkout's files and the change, then builds it. */
export function buildChangedApp(copy: string): void {
  const files = run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], ROOT);
  for (const file of files.split("\0")) {
    // Verbatim: a relative link such as CLAUDE.md must stay inside the copy, or the build reads this checkout.
    if (file && existsSync(join(ROOT, file))) cpSync(join(ROOT, file), join(copy, file), { verbatimSymlinks: true });
  }
  // Its own repository: inside another one, git apply silently skips the files.
  run("git", ["init", "--quiet"], copy);
  run("git", ["apply", PATCH], copy, " Redo the patch against this Overview (CONTRIBUTING.md).");
  run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], copy);
  buildSampleApp(copy);
}
