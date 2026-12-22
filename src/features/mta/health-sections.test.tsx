import { render, screen, within } from "@testing-library/react";
import { assert, beforeEach, expect, it, vi } from "vitest";
import { ChartCard } from "@/components/charts/chart-card";
import { sampleHealth, sampleHealthTags, sampleSpend } from "./health-sample";
import { healthChanges, splitHealth, supportRequest } from "./health-summary";
import {
  HealthCoverage,
  HealthHeadline,
  HealthReasons,
  HealthSources,
  HealthSpend,
  HealthTrend,
  LeftOutRenewals,
  ReasonTags,
  shareDelta,
} from "./health-sections";
import type { Health } from "./health-rows";
import { parseComparisonPlan, planRanges } from "@/lib/comparison";
import { formatCount } from "@/lib/format";

// Inspect the series passed to the chart without relying on measured SVG layout.
vi.mock("@/components/charts/chart-card", () => ({ ChartCard: vi.fn(() => null) }));

const money = (value: string | number | null) => (value === null ? "—" : `$${value}`);
const range = { from: "2026-09-01", to: "2026-09-28" };
const filters = { storeId: "sample-store-a", range, renewals: "exclude" as const };
const parts = () => {
  const split = splitHealth(sampleHealth(filters, [null, null]));
  assert(split);
  return split;
};
const chartProps = () => vi.mocked(ChartCard).mock.calls.at(-1)?.[0];
const count = (text: string) => BigInt(text.replaceAll(",", ""));

beforeEach(() => vi.mocked(ChartCard).mockClear());

it("leads with four cards, each share with the two counts behind it", () => {
  render(<HealthHeadline total={parts().total} plan={undefined} changes={null} money={money} />);
  const cards = within(screen.getByRole("region", { name: "Attribution health totals" }));
  for (const label of ["Orders tracked", "With a visit before purchase", "Creditable to a channel", "Order revenue"])
    expect(cards.getByText(label, { exact: true })).toBeTruthy();
  // One population: every share is of the same orders.
  const total = parts().total;
  expect(cards.getAllByText(new RegExp(` of ${formatCount(total.orders)} orders$`))).toHaveLength(3);
});

it("keeps order revenue's change when tracking stops, and says why the shares' changes are hidden", () => {
  const plan = parseComparisonPlan({}, range, "2026-10-24");
  const total = splitHealth(sampleHealth(filters, planRanges(plan)))?.total;
  assert(total);
  const card = (label: string) =>
    screen.getByText(label, { exact: true }).closest('[data-agent-component="KpiCard"]')?.textContent;
  const show = (over: Partial<Health>) => {
    const row = { ...total, ...over };
    return render(<HealthHeadline total={row} plan={plan} changes={healthChanges(plan, row)} money={money} />);
  };
  const full = show({});
  expect(card("Orders tracked")).not.toContain("Changes hidden");
  full.unmount();
  const stopped = show({ tracked_latest_date: "2026-09-18" });
  expect(card("Orders tracked")).toContain("Changes hidden");
  expect(card("Order revenue")).not.toContain("Changes hidden");
  expect(screen.getByText(/has no tracked orders for its last 10 days/)).toBeTruthy();
  stopped.unmount();
  // Orders that have not loaded hide both.
  show({ latest_date: "2026-09-26", tracked_latest_date: "2026-09-26" });
  expect(card("Orders tracked")).toContain("Changes hidden");
  expect(card("Order revenue")).toContain("Changes hidden");
  expect(screen.getByText(/has no rows for its last 2 days/)).toBeTruthy();
});

it("shows a share's change in percentage points, at a glance and in the details", () => {
  // 40% to 50% is +10 points; the relative change, +25%, must not read as the share's change.
  const up = shareDelta(0.5, 0.4, "higher", "vs previous 28 days");
  expect(up).toMatchObject({ short: "+10.00 pts", direction: "up", tone: "good", comparedTo: "40%" });
  expect(up.display.startsWith("+10.00 pts")).toBe(true);
  const down = shareDelta(0.4, 0.5, "higher", "vs last year");
  expect(down).toMatchObject({ short: "-10.00 pts", direction: "down", tone: "bad" });
  expect(shareDelta(0.4, 0.4, "higher").short).toBeUndefined();
  expect(shareDelta(0.4, null, "higher").short).toBeUndefined();
});

it("counts the renewals left out, with the way to add them, and says nothing when there are none", () => {
  const { container, rerender } = render(<LeftOutRenewals count={12n} href="/attribution-health?renewals=include" />);
  expect(container.textContent).toBe("12 subscription renewals are left out. Include them");
  expect(screen.getByRole("link", { name: "Include them" }).getAttribute("href")).toBe(
    "/attribution-health?renewals=include",
  );
  rerender(<LeftOutRenewals count={0n} href="/attribution-health?renewals=include" />);
  expect(container.textContent).toBe("");
});

it("separates reasons worth checking from those by design, and accounts for every order", () => {
  const { total } = parts();
  render(<HealthReasons total={total} money={money} />);
  const read = (group: string) =>
    within(screen.getByRole("table", { name: `Orders not creditable to a channel: ${group}` }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell"))
      .map((cells) => ({ reason: cells[0]?.textContent, orders: count(cells[1]?.textContent ?? "0") }));
  const check = read("worth checking");
  const design = read("not credited by design");
  expect(check.map((row) => row.reason).toSorted()).toEqual([
    "No qualifying visit",
    "No tracked journey",
    "Only untagged visits",
    "Tagged, but no channel rule matches",
  ]);
  expect(design.map((row) => row.reason).toSorted()).toEqual([
    "A channel the models never credit",
    "Email or SMS, no creditable channel",
  ]);
  for (const group of [check, design])
    expect(group.map((row) => row.orders)).toEqual(group.map((row) => row.orders).toSorted((a, b) => Number(b - a)));
  expect([...check, ...design].reduce((sum, row) => sum + row.orders, 0n) + (total.creditable ?? 0n)).toBe(
    total.orders,
  );
});

it("shows each tagged reason's tags and a request to copy about unmatched UTM tags", () => {
  const tags = sampleHealthTags(filters);
  const request = supportRequest(tags, {
    store: "sample-store-a",
    from: range.from,
    to: range.to,
    renewals: "exclude",
  });
  render(<ReasonTags tags={tags} request={request} money={money} />);
  const unmatched = screen.getByRole("table", { name: "Tags behind Tagged, but no channel rule matches" });
  expect(within(unmatched).getByText("Shopify / Web")).toBeTruthy();
  expect(within(unmatched).getByText("Referrer loopreturns, no UTM")).toBeTruthy();
  expect(screen.getByRole("table", { name: "Tags behind A channel the models never credit" })).toBeTruthy();
  expect(
    (screen.getByRole("textbox", { name: "Ask SourceMedium to review these tags" }) as HTMLTextAreaElement).value,
  ).toBe(request);
  expect(screen.getByRole("button", { name: "Copy request" })).toBeTruthy();
});

it("sorts what attribution can credit by share, linking each row to its breakdown, without the word dimension", () => {
  const { container } = render(
    <HealthCoverage
      total={parts().total}
      money={money}
      creditHref={(value) => `/multi-touch-attribution?dimension=${value}`}
    />,
  );
  const table = screen.getByRole("table", { name: "Creditable orders by breakdown" });
  const shares = within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => Number.parseInt(within(row).getAllByRole("cell")[1]?.textContent ?? "0", 10));
  expect(shares).toEqual(shares.toSorted((a, b) => b - a));
  expect(within(table).getByRole("link", { name: "Landing page" }).getAttribute("href")).toContain(
    "dimension=landing_page",
  );
  expect(container.textContent).not.toMatch(/dimension/i);
});

it("marks only the breakdown Multi-touch attribution was showing", () => {
  const view = (selected?: string) =>
    render(
      <HealthCoverage
        total={parts().total}
        money={money}
        creditHref={(value) => `/x?dimension=${value}`}
        selected={selected}
      />,
    );
  const marked = view("campaign");
  const marker = screen.getByText("Selected on Multi-touch attribution");
  expect(marker.closest("tr")?.textContent).toContain("Campaign");
  expect(screen.getAllByText("Selected on Multi-touch attribution")).toHaveLength(1);
  marked.unmount();
  view();
  expect(screen.queryByText("Selected on Multi-touch attribution")).toBeNull();
});

it("keeps the tracking sources table with a single source, and charts that source alone", () => {
  const split = parts();
  const one = {
    ...split,
    sources: split.sources.slice(0, 1),
    days: split.days.filter((row) => row.source_system === split.sources[0]?.source_system),
  };
  render(<HealthSources parts={one} money={money} />);
  const table = screen.getByRole("table", { name: "Orders by tracking source" });
  // The one source, then the orders with no tracked journey.
  expect(within(table).getAllByRole("row")).toHaveLength(3);
  expect(within(table).getByText("No tracked journey")).toBeTruthy();
  render(<HealthTrend parts={one} range={range} />);
  expect(chartProps()?.series).toHaveLength(1);
  expect(chartProps()?.data).toHaveLength(28);
});

it("charts one series per source, with zero for a source missing on a day that has others", () => {
  const split = parts();
  const [first, second] = split.sources;
  // The second source records nothing on the first day: an outage, not a gap.
  const days = split.days.filter((row) => !(row.day === range.from && row.source_system === second?.source_system));
  render(<HealthTrend parts={{ ...split, days }} range={range} />);
  const props = chartProps();
  expect(props?.series.map((item) => item.label)).toHaveLength(split.sources.length);
  expect(props?.data[0]?.source_1).toBe(0);
  expect(props?.data[0]?.source_0).toBeGreaterThan(0);
  expect(first).toBeDefined();
});

it("leaves a day with no tracked orders at all as a gap", () => {
  const split = parts();
  const days: Health[] = split.days.filter((row) => row.day !== range.from);
  render(<HealthTrend parts={{ ...split, days }} range={range} />);
  expect(chartProps()?.data[0]?.source_0).toBeNull();
});

it("states the share of spend on credited rows once, above spend by level", () => {
  render(<HealthSpend rows={sampleSpend(filters)} money={money} />);
  expect(screen.getByText(/spend is on ads, ad groups or campaigns that received credit\.$/)).toBeTruthy();
  const table = screen.getByRole("table", { name: "Online DTC ad spend by reporting level" });
  expect(within(table).getByRole("cell", { name: /^Ad$/ })).toBeTruthy();
});
