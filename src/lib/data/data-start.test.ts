import { expect, it, vi } from "vitest";
import { goLive, isStoreList, requestHeaders, rowsResponse, withStores } from "../../../tests/helpers/live";

const fields = [{ name: "data_start", type: "DATE" }];

it("reads the store's first summary date in one scoped query", async () => {
  const fake = await goLive({ submit: withStores(() => rowsResponse(fields, [{ data_start: "2016-01-11" }])) });
  const { loadDataStart } = await import("./data-start.server");
  await expect(loadDataStart("store-1")).resolves.toBe("2016-01-11");
  const calls = fake.calls.filter((call) => call.kind === "submit" && !isStoreList(call));
  expect(calls).toHaveLength(1);
  const body = calls[0]?.body as { query: string; queryParameters: unknown[] };
  expect(body.query).toMatch(
    /^SELECT MIN\(date\) AS data_start FROM `[^`]+\.rpt_executive_summary_daily` WHERE sm_store_id = @store_id$/,
  );
  expect(body.queryParameters).toEqual([
    { name: "store_id", parameterType: { type: "STRING" }, parameterValue: { value: "store-1" } },
  ]);
});

it("is unknown for a store with no summary rows", async () => {
  await goLive({ submit: withStores(() => rowsResponse(fields, [{ data_start: null }])) });
  const { loadDataStart } = await import("./data-start.server");
  await expect(loadDataStart("store-1")).resolves.toBeNull();
});

it("never queries in sample mode, whose stores have rows for any date", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  requestHeaders.current = new Headers();
  const { loadDataStart } = await import("./data-start.server");
  await expect(loadDataStart("a")).resolves.toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("refuses another store in a fixed-store app without querying", async () => {
  const fake = await goLive({ submit: withStores(() => rowsResponse(fields, [{ data_start: "2016-01-11" }])) });
  vi.stubEnv("APP_STORE_ID", "store-1");
  const { loadDataStart } = await import("./data-start.server");
  await expect(loadDataStart("store-2")).rejects.toThrow("This store is not available");
  expect(fake.calls.filter((call) => call.kind === "submit" && !isStoreList(call))).toHaveLength(0);
});
