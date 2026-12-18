import { expect, it, vi } from "vitest";
import { slotChanges } from "@/lib/comparison";
import type { ReportContext } from "@/components/shell/report-page";
import { hang, type FakeCall } from "../fake-bigquery/fake-bigquery";
import { goLive, isStoreList, requestHeaders, rowsResponse, withStores } from "../helpers/live";

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.current,
  cookies: async () => ({ get: () => undefined }),
}));

const isDataStart = (call: FakeCall) =>
  (call.body as { labels?: Record<string, string> }).labels?.sm_query === "store_data_start";
const answer = (start: () => Response | Promise<Response>) =>
  withStores((call) => (isDataStart(call) ? start() : rowsResponse([], [])));
const params = { store: "store-1", from: "2026-09-01", to: "2026-09-07", compare: "previous" };

/** The context the report frame hands its view, for a path outside the navigation. */
async function frameContext(
  comparisons: boolean | "deferred",
  overrides: Partial<typeof params> = {},
): Promise<ReportContext | undefined> {
  const { ReportPage } = await import("@/components/shell/report-page");
  let context: ReportContext | undefined;
  await ReportPage({
    title: "Test",
    description: "Test",
    pathname: "/data-start-test",
    params: { ...params, ...overrides },
    comparisons,
    children: (value) => {
      context = value;
      return null;
    },
  });
  return context;
}

it("puts the store's first date on the comparison plan, formatted on the server", async () => {
  const fake = await goLive({
    submit: answer(() => rowsResponse([{ name: "data_start", type: "DATE" }], [{ data_start: "2026-08-28" }])),
  });
  const context = await frameContext(true);
  expect(context?.plan?.dataStart).toEqual({ date: "2026-08-28", label: "Aug 28, 2026" });
  expect(fake.calls.filter(isDataStart)).toHaveLength(1);
});

it("keeps the comparison plan when a first date cannot be formatted", async () => {
  await goLive({
    submit: answer(() => rowsResponse([{ name: "data_start", type: "DATE" }], [{ data_start: "2026-99-99" }])),
  });
  const context = await frameContext(true);
  expect((await context?.planWithCoverage)?.dataStart).toBeNull();
});

it("reads no first date for a view without comparisons", async () => {
  const fake = await goLive({ submit: answer(() => rowsResponse([], [])) });
  const context = await frameContext(false);
  expect(context?.plan).toBeUndefined();
  expect(fake.calls.filter((call) => call.kind === "submit" && !isStoreList(call))).toHaveLength(0);
});

it("shows changes as before when the first date cannot be read", async () => {
  await goLive({ submit: answer(() => new Response("unavailable", { status: 503 })) });
  const context = await frameContext(true);
  expect(context?.plan?.range).toEqual({ from: "2026-09-01", to: "2026-09-07" });
  expect((await context?.planWithCoverage)?.dataStart).toBeNull();
});

it.each([{ compare: "off" }, { from: "2026-09-20" }])(
  "skips the lookup without a usable comparison: %o",
  async (overrides) => {
    const fake = await goLive({ submit: answer(() => rowsResponse([], [])) });
    const context = await frameContext(true, overrides);
    await context?.planWithCoverage;
    expect(fake.calls.filter(isDataStart)).toHaveLength(0);
  },
);

it("lets the view start its own reads while coverage is pending", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  await goLive({ submit: answer(() => pending) });
  const context = await frameContext("deferred");
  finish(rowsResponse([{ name: "data_start", type: "DATE" }], [{ data_start: "2026-08-28" }]));
  expect((await context?.planWithCoverage)?.dataStart?.date).toBe("2026-08-28");
});

it("hides both changes when the first date times out but keeps the selected dates", async () => {
  await goLive({
    submit: withStores((call, signal) => (isDataStart(call) ? hang(signal) : rowsResponse([], []))),
  });
  const context = await frameContext("deferred");
  const plan = await context?.planWithCoverage;
  if (!plan) throw new Error("Missing comparison plan");
  expect(plan.range).toEqual({ from: params.from, to: params.to });
  const changes = slotChanges(plan, {
    latest_date: params.to,
    previous_latest_date: "2026-08-31",
    second_latest_date: "2025-09-07",
  });
  expect(changes.map((change) => change.show)).toEqual([false, false]);
  expect(changes[0].issue).toMatch(/history/i);
});
