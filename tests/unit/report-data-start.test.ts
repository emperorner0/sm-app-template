import { expect, it, vi } from "vitest";
import type { ReportContext } from "@/components/shell/report-page";
import type { FakeCall } from "../fake-bigquery/fake-bigquery";
import { goLive, isStoreList, requestHeaders, rowsResponse, withStores } from "../helpers/live";

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.current,
  cookies: async () => ({ get: () => undefined }),
}));

const isDataStart = (call: FakeCall) =>
  (call.body as { labels?: Record<string, string> }).labels?.sm_query === "store_data_start";
const answer = (start: () => Response) => withStores((call) => (isDataStart(call) ? start() : rowsResponse([], [])));
const params = { store: "store-1", from: "2026-09-01", to: "2026-09-07", compare: "previous" };

/** The context the report frame hands its view, for a path outside the navigation. */
async function frameContext(comparisons: boolean): Promise<ReportContext | undefined> {
  const { ReportPage } = await import("@/components/shell/report-page");
  let context: ReportContext | undefined;
  await ReportPage({
    title: "Test",
    description: "Test",
    pathname: "/data-start-test",
    params,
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
  expect(context?.plan?.dataStart).toBeNull();
});
