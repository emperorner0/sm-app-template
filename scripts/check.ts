/**
 * pnpm check: the one command to run before declaring a change done.
 * Format, lint, types, auth and store-scope coverage, skill copies, and every test
 * (including the invariants, in Node and workerd), run side by side. Each
 * failure is one sentence naming the file and the fix. Where uv is installed it
 * also runs the commerce and attribution SQL on DuckDB fixtures (tests/test_*_sql.py);
 * CI always runs that check.
 */
import { liveIntentGaps, SetupPlan, readWorkerConfig } from "./lib/setup";
import { spawn, spawnSync } from "node:child_process";
import { findAuthGaps, readSourceFiles } from "./lib/auth-coverage";
import { findStoreScopeGaps } from "./lib/store-scope";
import { root } from "./lib/environment";
import { skillDifferences } from "./lib/skills";
import { migrateWranglerConfig } from "./lib/wrangler-migration";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/** The reports whose SQL runs on DuckDB fixtures; each is a uv script, so it runs where uv is installed. */
const SQL_CHECKS = ["commerce", "mta"] as const;

type Step = { name: string; run: () => Promise<string[]> | string[]; skip?: () => string | undefined };

function command(
  args: string[],
  explain: (output: string) => string[],
  program: "pnpm" | "uv" = "pnpm",
): () => Promise<string[]> {
  return () =>
    new Promise((resolve, reject) => {
      // Windows resolves pnpm.cmd only through a shell, which takes one command string; these arguments are fixed.
      const shell = program === "pnpm" && process.platform === "win32";
      const argv = program === "pnpm" ? ["exec", ...args] : args;
      const child = spawn(shell ? [program, ...argv].join(" ") : program, shell ? [] : argv, {
        cwd: root,
        shell,
        env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) return resolve([]);
        // Strip color codes so the messages below can be parsed and read.
        // eslint-disable-next-line no-control-regex
        const plain = output.replace(/\x1b\[[0-9;]*m/g, "");
        const explained = explain(plain);
        resolve(explained.length > 0 ? explained : [plain.trim()]);
      });
    });
}

const steps: Step[] = [
  {
    name: "format",
    run: command(["prettier", "--check", "--cache", "."], (output) =>
      [...output.matchAll(/^\[warn\] (?!Code style)(.+)$/gm)].map(
        (match) => `\`${match[1]}\` is not formatted; run \`pnpm format\`.`,
      ),
    ),
  },
  {
    name: "lint",
    run: command(["eslint", "--cache", "--max-warnings", "0", "--format", "json", "."], (output) => {
      const start = output.indexOf("[");
      if (start < 0) return [];
      const results = JSON.parse(output.slice(start, output.lastIndexOf("]") + 1)) as {
        filePath: string;
        messages: { line: number; message: string; ruleId: string | null }[];
      }[];
      return results.flatMap((result) =>
        result.messages.map(
          (message) =>
            `\`${relative(root, result.filePath)}:${message.line}\`: ${message.message.split("\n")[0]}${message.ruleId ? ` (${message.ruleId})` : ""}`,
        ),
      );
    }),
  },
  {
    name: "types",
    run: command(["tsc", "--noEmit", "-p", "tsconfig.typecheck.json"], (output) =>
      [...output.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+): (.+)$/gm)].map(
        (match) => `\`${match[1]}:${match[2]}\`: ${match[4]} (${match[3]}); fix the type error at that line.`,
      ),
    ),
  },
  {
    name: "auth-coverage",
    run: () => {
      const files = readSourceFiles(root, "src");
      return [...findAuthGaps(files), ...findStoreScopeGaps(files)];
    },
  },
  {
    name: "setup-intent",
    run: () => {
      if (!existsSync(join(root, "setup.json"))) return [];
      try {
        const intent = SetupPlan.parse(JSON.parse(readFileSync(join(root, "setup.json"), "utf8")));
        const worker = readWorkerConfig(readFileSync(join(root, "worker-settings.json"), "utf8"));
        const gaps = liveIntentGaps(intent, worker);
        if (gaps.auth || gaps.requireLive)
          return [
            "Live setup intent needs a sign-in choice and root APP_REQUIRE_LIVE=true. Run pnpm app:setup plan --auth access --data live (or --auth basic).",
          ];
        return [];
      } catch {
        return ["Check the non-secret setup.json against docs/setup.md. Never put credentials in this file."];
      }
    },
  },
  { name: "skills", run: () => skillDifferences(root) },
  {
    name: "tests",
    run: command(["vitest", "run", "--reporter", "dot"], (output) => {
      const lines = output.split("\n");
      const problems: string[] = [];
      lines.forEach((line, index) => {
        const match = /FAIL\s+\|[^|]+\|\s+(.+?) > (.+)$/.exec(line);
        if (!match) return;
        // The first error line after the failure header says what went wrong.
        const reason = lines
          .slice(index + 1, index + 12)
          .find((next) => /(Error|expected|Expected)/.test(next))
          ?.trim()
          .slice(0, 200);
        problems.push(
          `\`${match[1]}\` failed "${match[2]?.trim()}"${reason ? ` (${reason})` : ""}; run \`pnpm test\` for the details and fix the code (or the test if it is wrong).`,
        );
      });
      return problems;
    }),
  },
  ...SQL_CHECKS.map((report): Step => {
    const script = `tests/test_${report}_sql.py`;
    return {
      name: `${report}-sql`,
      skip: () =>
        !existsSync(join(root, script))
          ? `no ${report} SQL check in this copy`
          : spawnSync("uv", ["--version"]).error
            ? "uv is not installed; CI runs it"
            : undefined,
      run: command(
        ["run", "--script", script],
        (output) =>
          [...output.matchAll(/^(?:FAIL|ERROR): (\w+)/gm)].map(
            (match) =>
              `\`${script}\` failed "${match[1]}"; run \`uv run --script ${script}\` for the details and fix the ${report} SQL (or the test if it is wrong).`,
          ),
        "uv",
      ),
    };
  }),
];

const started = Date.now();
// A copy upgraded from wrangler.jsonc settles its Worker settings first: every later step reads them.
const migration = await migrateWranglerConfig(root);
if (migration.length > 0) {
  console.error("✗ worker-settings");
  for (const problem of migration) console.error(`  ${problem}`);
  process.exit(1);
}
const results = await Promise.all(
  steps.map(async (step) => {
    const stepStarted = Date.now();
    const skipped = step.skip?.();
    const problems = skipped ? [] : await step.run();
    return { step, problems, skipped, seconds: ((Date.now() - stepStarted) / 1000).toFixed(1) };
  }),
);
let failed = false;
for (const { step, problems, skipped, seconds } of results) {
  if (skipped) {
    console.log(`- ${step.name} skipped: ${skipped}`);
    continue;
  }
  if (problems.length === 0) {
    console.log(`✓ ${step.name} (${seconds}s)`);
    continue;
  }
  failed = true;
  console.error(`✗ ${step.name} (${seconds}s)`);
  for (const problem of [...new Set(problems)]) console.error(`  ${problem}`);
}
if (failed) process.exit(1);
console.log(`pnpm check passed in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
