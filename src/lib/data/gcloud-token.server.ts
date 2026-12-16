/**
 * sm-app-template integration file. Template version: 0.1.0 (unreleased).
 *
 * Local development only (SM_HOSTING=local-gcloud, docs/local-preview.md):
 * BigQuery access tokens for your own Google login, read from the gcloud
 * CLI. The configuration parser refuses this mode outside the development
 * server (start it with `pnpm dev`), and a Worker cannot start a process, so no deployment reads data this way.
 * The token is never logged.
 */
import "server-only";
import type { TokenProvider } from "./google-token.server";
import { WarehouseError } from "./warehouse-error";

/**
 * gcloud prints a token without its expiry, and may print one that is close to it. Reusing a token
 * for one minute keeps queries from starting a process each, and a token that ran out lasts no
 * longer than that.
 */
const REUSE_SECONDS = 60;
/** Bounds one `gcloud auth print-access-token`; each caller's own deadline still applies. */
const PRINT_TIMEOUT_MS = 15_000;
const ACCESS_TOKEN = /^[\x21-\x7e]{20,4096}$/;
/** A token is a few kilobytes at most; more output is not a token. */
const MAX_OUTPUT_BYTES = 64 * 1024;
const LOGIN_REMEDY =
  "Run `gcloud auth login` with an account that can read this warehouse, then reload. SM_HOSTING=local-gcloud reads BigQuery as your own gcloud login (docs/local-preview.md).";

export type PrintAccessToken = (signal: AbortSignal) => Promise<string>;

type ProviderOptions = { print?: PrintAccessToken; now?: () => number };

/** One provider per process. It shares a single in-flight `gcloud` call between concurrent callers. */
export function createGcloudTokenProvider(options: ProviderOptions = {}): TokenProvider {
  const print = options.print ?? printAccessToken;
  const now = options.now ?? Date.now;
  let cached: { token: string; fetchedAtSeconds: number } | null = null;
  let inFlight: Promise<string> | null = null;

  return async (signal) => {
    const nowSeconds = Math.floor(now() / 1000);
    if (cached && nowSeconds - cached.fetchedAtSeconds < REUSE_SECONDS) return cached.token;
    // A caller that already gave up starts no gcloud call: nobody would handle its result.
    signal.throwIfAborted();
    inFlight ??= print(AbortSignal.timeout(PRINT_TIMEOUT_MS)).finally(() => {
      inFlight = null;
    });
    const token = await abortable(inFlight, signal);
    if (!ACCESS_TOKEN.test(token)) {
      throw new WarehouseError("credential_invalid", {
        reason: "gcloud_token",
        title: "Your gcloud login gave no access token",
        remedy: LOGIN_REMEDY,
      });
    }
    cached = { token, fetchedAtSeconds: nowSeconds };
    return token;
  };
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** `gcloud auth print-access-token`, imported on first use so nothing else loads a process API. */
async function printAccessToken(signal: AbortSignal): Promise<string> {
  const { execFile } = await import("node:child_process");
  return new Promise((resolve, reject) => {
    execFile(
      "gcloud",
      ["auth", "print-access-token"],
      { signal, timeout: PRINT_TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_OUTPUT_BYTES },
      (error, stdout) => {
        if (!error) return resolve(String(stdout).trim());
        // stderr can name the account; only the kind of failure is reported.
        const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
        reject(
          new WarehouseError("credential_invalid", {
            reason: missing ? "gcloud_missing" : "gcloud_login",
            title: missing ? "The gcloud CLI was not found" : "Your gcloud login could not give an access token",
            remedy: missing
              ? "Install the Google Cloud CLI and run `gcloud auth login` (docs/local-preview.md)."
              : LOGIN_REMEDY,
          }),
        );
      },
    );
  });
}
