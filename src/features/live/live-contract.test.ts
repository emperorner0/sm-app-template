import { expect, it, vi } from "vitest";
import { goLive, rowsResponse, withStores } from "../../../tests/helpers/live";
import { googleError } from "../../../tests/fake-bigquery/fake-bigquery";
import { findStoreScopeGaps } from "../../../scripts/lib/store-scope";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
const statusFields = ["smcid", "state", "scope_revision"].map((name) => ({
  name,
  type: "STRING",
}));
it("binds the canonical reader to a bounded roster, preserves input as parameters, and fences cached reads", async () => {
  const fake = await goLive({
    submit: withStores(
      (call) => {
        const query = (call.body as { query: string }).query;
        if (query.includes("AS scope_revision"))
          return rowsResponse(statusFields, [{ smcid: "store-1", state: "enabled", scope_revision: "r1" }]);
        return rowsResponse([], []);
      },
      ["store-1", "store-2"],
    ),
  });
  const { getLiveFamily, getLivePacing, getLiveMer } = await import("./queries");
  for (const family of ["orders", "sessions", "ads"] as const) await getLiveFamily("store-1", family, ["online_dtc"]);
  await getLivePacing("store-1", ["online_dtc"], 7);
  await getLiveMer("store-1", ["online_dtc"]);
  const reads = fake.submitted().filter((body) => body.query.includes("@store_ids"));
  expect(reads.length).toBeGreaterThanOrEqual(6);
  for (const body of reads) {
    expect(body.query).not.toContain("store-1");
    expect(body.queryParameters).toContainEqual({
      name: "store_ids",
      parameterType: { type: "STRING" },
      parameterValue: { value: '["store-1"]' },
    });
    expect(body.query).not.toContain("${");
  }
  const historical = reads.find((body) => body.query.includes("obt_orders"));
  expect(historical?.query).toContain("sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids))");
  expect(historical?.query).toContain("orders.sm_store_id");
  expect(reads.filter((body) => body.query.includes("rpt_live_ad_performance_daily"))).toHaveLength(2);
  for (const body of reads.filter((body) => body.query.includes("rpt_live_ad_performance_daily")))
    expect(body.query).toContain("current_report");
});
it("rejects portfolio reads and other stores in a fixed-store deployment before querying", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", "allowed");
  const { getLiveFamily, getLivePacing, getLiveMer } = await import("./queries");
  const { queryLiveFamily, queryLivePacing, queryLiveMer } = await import("./bigquery");
  for (const id of [null, "other"]) {
    await expect(getLiveFamily(id, "orders", [])).rejects.toThrow("This store is not available");
    await expect(queryLiveFamily(id, "orders", [])).rejects.toThrow("This store is not available");
    await expect(getLivePacing(id, [], 7)).rejects.toThrow("This store is not available");
    await expect(queryLivePacing(id, [], 7)).rejects.toThrow("This store is not available");
    await expect(getLiveMer(id, [])).rejects.toThrow("This store is not available");
    await expect(queryLiveMer(id, [])).rejects.toThrow("This store is not available");
  }
  expect(fake.calls).toHaveLength(0);
});
it("requires each Live and Core source to keep its own store predicate", () => {
  const path = "src/features/live/bigquery.ts";
  const text = readFileSync(path, "utf8");
  expect(findStoreScopeGaps([{ path, text }])).toEqual([]);
  for (const match of text.matchAll(/\b(?:smcid|sm_store_id) IN UNNEST\(JSON_VALUE_ARRAY\(@store_ids\)\)/g)) {
    expect(
      findStoreScopeGaps([
        { path, text: text.slice(0, match.index) + "TRUE" + text.slice(match.index + match[0].length) },
      ]).length,
    ).toBeGreaterThan(0);
  }
});

it("handles not_found in scope() gracefully and short-circuits panel queries when no stores are enabled", async () => {
  const fake = await goLive({
    submit: withStores(
      (call) => {
        const query = (call.body as { query: string }).query;
        if (query.includes("AS scope_revision")) {
          return googleError(404, "notFound");
        }
        return rowsResponse([], []);
      },
      ["store-1", "store-2"],
    ),
  });
  const { queryLiveFamily, queryLivePacing, queryLiveMer } = await import("./bigquery");
  const family = await queryLiveFamily("store-1", "orders", []);
  const pacing = await queryLivePacing("store-1", [], 0);
  const settled = await queryLivePacing("store-1", [], 7);
  const mer = await queryLiveMer("store-1", []);
  expect(family.rows).toEqual([]);
  expect(family.stores).toEqual([]);
  expect(family.excluded.map((store) => store.id)).toEqual(["store-1"]);
  expect(pacing).toEqual({ rows: [], stores: [] });
  expect(settled).toEqual({ rows: [], stores: [] });
  expect(mer).toEqual({ rows: [], stores: [] });
  // Only live_scope ran; zero downstream panel queries were submitted.
  const panelReads = fake
    .submitted()
    .filter((body) => body.query.includes("@store_ids") && !body.query.includes("AS scope_revision"));
  expect(panelReads).toHaveLength(0);
});

it("short-circuits all panel queries when live_scope marks every store disabled, and supports midnight rollover window", async () => {
  const scopeQueries: string[] = [];
  const fake = await goLive({
    submit: withStores(
      (call) => {
        const query = (call.body as { query: string }).query;
        if (query.includes("AS scope_revision")) {
          scopeQueries.push(query);
          return rowsResponse(statusFields, [{ smcid: "store-1", state: "disabled", scope_revision: "r1" }]);
        }
        return rowsResponse([], []);
      },
      ["store-1"],
    ),
  });
  const { queryLiveFamily, queryLivePacing, queryLiveMer } = await import("./bigquery");
  expect((await queryLiveFamily("store-1", "orders", [])).excluded.map((s) => s.id)).toEqual(["store-1"]);
  expect(await queryLivePacing("store-1", [], 0)).toEqual({ rows: [], stores: [] });
  expect(await queryLiveMer("store-1", [])).toEqual({ rows: [], stores: [] });
  expect(scopeQueries[0]).toContain("DATE_SUB(");
  expect(scopeQueries[0]).toContain("INTERVAL 1 DAY");
  expect(scopeQueries[0]).toContain(
    "DENSE_RANK() OVER (PARTITION BY smcid, metric_family, source_system, source_account_id ORDER BY date DESC) = 1",
  );
  const panelReads = fake
    .submitted()
    .filter((body) => body.query.includes("@store_ids") && !body.query.includes("AS scope_revision"));
  expect(panelReads).toHaveLength(0);
});

it("ignores ?scope=all on a fixed-store deployment and suppresses Core dictionary status on /live", async () => {
  await goLive({ submit: () => rowsResponse([], []) });
  const { default: LivePage } = await import("./page");

  vi.stubEnv("APP_STORE_ID", "allowed");
  const fixedEl = (await LivePage({
    searchParams: Promise.resolve({ scope: "all" }),
  })) as ReactElement<{ allStores?: boolean; showDataStatus?: boolean; freshnessNote?: string }>;
  expect(fixedEl.props.allStores).toBe(false);
  expect(fixedEl.props.showDataStatus).toBe(false);
  expect(fixedEl.props.freshnessNote).toBeTruthy();

  vi.stubEnv("APP_STORE_ID", "");
  const multiEl = (await LivePage({
    searchParams: Promise.resolve({ scope: "all" }),
  })) as ReactElement<{ allStores?: boolean; showDataStatus?: boolean }>;
  expect(multiEl.props.allStores).toBe(true);
  expect(multiEl.props.showDataStatus).toBe(false);
});
