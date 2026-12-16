/** The sample-data build the screenshot scripts read, served on a loopback port. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { sampleEnvironment } from "./sample-env";
import { testPortOffset } from "./test-ports";

export const ROOT = resolve(import.meta.dirname, "../..");
// Beside the browser tests' sample (3105) and protected (3106) servers, moved by the same offset.
const originOn = (port: number) => `http://127.0.0.1:${port + testPortOffset()}`;
export const ORIGIN = originOn(3107);
/** For a second copy of the app, served at the same time. */
export const CHANGED_ORIGIN = originOn(3104);
/** What a streamed section shows until it has loaded. */
export const LOADING_SELECTOR = '[data-slot="skeleton"], [aria-busy="true"]';

const env = { ...process.env, ...sampleEnvironment };

export function buildSampleApp(root = ROOT): void {
  const result = spawnSync("pnpm", ["exec", "next", "build"], { cwd: root, env, stdio: "inherit" });
  if (result.status !== 0) throw new Error("next build failed.");
}

/** A leftover server would serve an older build, so a capture refuses to share its port. */
export async function assertPortFree(origin = ORIGIN): Promise<void> {
  try {
    await fetch(origin);
  } catch {
    return;
  }
  throw new Error(`Something already answers on ${origin}; stop it so the capture reads this build.`);
}

export async function serveSampleApp(root = ROOT, origin = ORIGIN): Promise<ChildProcess> {
  const { port } = new URL(origin);
  const server = spawn("pnpm", ["exec", "next", "start", "--hostname", "127.0.0.1", "--port", port], {
    cwd: root,
    env,
    stdio: ["ignore", "ignore", "inherit"],
    detached: true,
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error(`The sample server exited (${server.exitCode}); is port ${port} free?`);
    try {
      if ((await fetch(`${origin}/healthz`)).ok) return server;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  stopSampleApp(server);
  throw new Error(`The sample server did not answer on ${origin} within a minute.`);
}

/** The server runs in its own process group, so an interrupt reaches it only through its caller. */
export function stopSampleApp(server: ChildProcess): void {
  if (server.pid && server.exitCode === null) process.kill(-server.pid, "SIGTERM");
}
