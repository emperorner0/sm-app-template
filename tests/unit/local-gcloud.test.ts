/**
 * Local preview as your own gcloud login (SM_HOSTING=local-gcloud): only
 * under `next dev`, only on this computer, never with a key, guard or store
 * restriction, and the token comes from gcloud without being kept or logged.
 */
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "@/lib/config/env.server";
import { createGcloudTokenProvider } from "@/lib/data/gcloud-token.server";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { managedNodeEnvironment, managedServerBindingRefusal } from "../../scripts/managed-node.mjs";
import { requestHeaders } from "../helpers/live";

const PREVIEW = {
  SM_HOSTING: "local-gcloud",
  // scripts/managed-node.mjs sets this for the server it bound to this computer.
  SM_LOCAL_PREVIEW_STARTED: "1",
  BIGQUERY_JOB_PROJECT_ID: "sm-jobs-test",
  BIGQUERY_LOCATION: "US",
  SM_DATA_PROJECT_ID: "sm-acme",
  SM_TRANSFORMED_DATASET_ID: "sm_transformed_v2",
  SM_METADATA_DATASET_ID: "sm_metadata",
};
const TOKEN = `ya29.${"t".repeat(60)}`;

function previewEnv() {
  vi.stubEnv("NODE_ENV", "development");
  for (const [name, value] of Object.entries(PREVIEW)) vi.stubEnv(name, value);
}

describe("local preview configuration", () => {
  it("reads the five coordinates under the development server, with the 1 GiB default cap", () => {
    const config = parseConfig({ ...PREVIEW, NODE_ENV: "development" });
    expect(config).toMatchObject({ status: "ok", mode: "local-gcloud", guard: null, storeId: null });
    if (config.status !== "ok" || config.mode !== "local-gcloud") throw new Error("unreachable");
    expect(config.live).toEqual({
      applicationId: "local-gcloud",
      jobProjectId: "sm-jobs-test",
      location: "US",
      dataProjectId: "sm-acme",
      transformedDatasetId: "sm_transformed_v2",
      metadataDatasetId: "sm_metadata",
      maxBytesBilled: 1024n * 1024n * 1024n,
    });
    expect(config.live).not.toHaveProperty("key");
  });

  it.each([[undefined], ["production"], ["test"]])(
    "refuses NODE_ENV %s: builds, Workers and tests never take it",
    (nodeEnv) => {
      const config = parseConfig({ ...PREVIEW, NODE_ENV: nodeEnv });
      expect(config).toMatchObject({ status: "error", problems: [{ variable: "SM_HOSTING" }] });
    },
  );

  it("refuses a development server started without the loopback check, such as next dev -H 0.0.0.0", () => {
    const config = parseConfig({ ...PREVIEW, NODE_ENV: "development", SM_LOCAL_PREVIEW_STARTED: undefined });
    expect(config).toMatchObject({ status: "error", problems: [{ variable: "SM_HOSTING" }] });
  });

  it.each([
    ["SM_APP_KEY", "a-key"],
    ["SM_APPLICATION_ID", "0b2c3d4e-0000-4000-8000-000000000001"],
    ["APP_BASIC_AUTH", "viewer:abcdefghijklmnopqrstuvwxyz"],
    ["APP_STORE_ID", "acme"],
    ["SM_DEVELOPER_TOKEN", `smapp_${"c".repeat(43)}`],
    ["SM_CONNECTION", "e30="],
  ])("refuses %s rather than guessing which setup was meant", (name, value) => {
    const config = parseConfig({ ...PREVIEW, NODE_ENV: "development", [name]: value });
    expect(config.status).toBe("error");
    if (config.status !== "error") throw new Error("unreachable");
    expect(config.problems.map((problem) => problem.variable)).toEqual([name]);
    expect(JSON.stringify(config.problems)).not.toContain(value);
  });

  it("names each missing or malformed coordinate", () => {
    const config = parseConfig({
      SM_HOSTING: "local-gcloud",
      SM_LOCAL_PREVIEW_STARTED: "1",
      NODE_ENV: "development",
      BIGQUERY_LOCATION: "nowhere",
      SM_DATA_PROJECT_ID: "sm-acme",
      SM_TRANSFORMED_DATASET_ID: "sm_transformed_v2",
      SM_METADATA_DATASET_ID: "bad-dataset",
    });
    expect(config.status === "error" && config.problems.map((problem) => problem.variable)).toEqual([
      "BIGQUERY_JOB_PROJECT_ID",
      "BIGQUERY_LOCATION",
      "SM_METADATA_DATASET_ID",
    ]);
  });
});

describe("requireViewer in a local preview", () => {
  it("hands features a live Warehouse on the configured project, on this computer", async () => {
    previewEnv();
    requestHeaders.current = new Headers({ host: "127.0.0.1:3000" });
    const { requireViewer } = await import("@/lib/auth/require-viewer");
    const access = await requireViewer({ live: true });
    expect(access).toMatchObject({ mode: "live", viewer: { kind: "developer" }, storeId: null });
    expect(access.warehouse.applicationId).toBe("local-gcloud");
    expect(access.warehouse.table("obt_orders")).toBe("`sm-acme.sm_transformed_v2.obt_orders`");
  });

  it("refuses a request that did not come from this computer", async () => {
    previewEnv();
    requestHeaders.current = new Headers({ host: "my-app.trycloudflare.com" });
    const { requireViewer } = await import("@/lib/auth/require-viewer");
    await expect(requireViewer()).rejects.toThrow("not signed in");
  });

  it("middleware serves loopback and refuses a foreign host or origin", async () => {
    previewEnv();
    const { middleware } = await import("@/middleware");
    const request = (headers: Record<string, string>) =>
      new NextRequest("http://127.0.0.1:3000/", { headers: new Headers(headers) });
    expect((await middleware(request({ host: "127.0.0.1:3000" }))).status).toBe(200);
    expect((await middleware(request({ host: "evil.example" }))).status).toBe(403);
    expect((await middleware(request({ host: "127.0.0.1:3000", origin: "https://evil.example" }))).status).toBe(403);
  });
});

describe("gcloud token provider", () => {
  it("shares one gcloud call between concurrent callers and reuses the token for a minute", async () => {
    let now = 1_000_000;
    const print = vi.fn(async () => TOKEN);
    const provider = createGcloudTokenProvider({ print, now: () => now });
    const signal = new AbortController().signal;
    await expect(Promise.all([provider(signal), provider(signal)])).resolves.toEqual([TOKEN, TOKEN]);
    expect(print).toHaveBeenCalledTimes(1);
    now += 59_000;
    await provider(signal);
    expect(print).toHaveBeenCalledTimes(1);
    now += 2_000;
    await provider(signal);
    expect(print).toHaveBeenCalledTimes(2);
  });

  it("starts no gcloud call for a caller that already gave up", async () => {
    const print = vi.fn(async () => TOKEN);
    const provider = createGcloudTokenProvider({ print });
    const controller = new AbortController();
    controller.abort(new Error("gone"));
    await expect(provider(controller.signal)).rejects.toThrow("gone");
    expect(print).not.toHaveBeenCalled();
  });

  it("rejects output that is not a token, without repeating it", async () => {
    const provider = createGcloudTokenProvider({ print: async () => "ERROR: (gcloud) not logged in" });
    const error = await provider(new AbortController().signal).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WarehouseError);
    expect((error as WarehouseError).kind).toBe("credential_invalid");
    expect((error as WarehouseError).message).not.toContain("not logged in");
  });

  it("passes a gcloud failure through and asks again on the next call", async () => {
    const failure = new WarehouseError("credential_invalid", { reason: "gcloud_login" });
    const print = vi.fn<() => Promise<string>>().mockRejectedValueOnce(failure).mockResolvedValueOnce(TOKEN);
    const provider = createGcloudTokenProvider({ print });
    const signal = new AbortController().signal;
    await expect(provider(signal)).rejects.toBe(failure);
    await expect(provider(signal)).resolves.toBe(TOKEN);
  });
});

describe("local preview commands", () => {
  it.each([
    [["dev", "--hostname", "127.0.0.1", "--port", "3000"], null],
    [["dev"], "refused"],
    [["dev", "--hostname", "0.0.0.0"], "refused"],
  ])("binds next %j to this computer only", (args, expected) => {
    const refusal = managedServerBindingRefusal("next", args, "local-gcloud");
    expect(refusal === null ? null : "refused").toBe(expected);
  });

  it("marks what it starts, runs the local scripts as development and leaves Next's own NODE_ENV alone", () => {
    const started = { SM_LOCAL_PREVIEW_STARTED: "1" };
    expect(managedNodeEnvironment({ PATH: "/bin" }, "local-gcloud", "tsx")).toEqual({
      PATH: "/bin",
      NODE_ENV: "development",
      ...started,
    });
    expect(managedNodeEnvironment({ PATH: "/bin" }, "local-gcloud", "next")).toEqual({ PATH: "/bin", ...started });
    expect(managedNodeEnvironment({ NODE_ENV: "production" }, "local-gcloud", "tsx")).toEqual({
      NODE_ENV: "production",
      ...started,
    });
    expect(managedNodeEnvironment({ PATH: "/bin" }, undefined, "tsx")).toEqual({ PATH: "/bin" });
  });
});
