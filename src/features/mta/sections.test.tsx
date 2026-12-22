import { fireEvent, render, screen, within } from "@testing-library/react";
import { assert, beforeEach, expect, it, vi } from "vitest";
import { ChartCard } from "@/components/charts/chart-card";
import { MTA_DIMENSIONS, type Ad, type Credit } from "./rows";
import { AdsView, ModelView } from "./sections";

// Inspect the series passed to the chart without relying on measured SVG layout.
vi.mock("@/components/charts/chart-card", () => ({ ChartCard: vi.fn(() => null) }));

const money = (value: string | number | null) => (value === null ? "—" : `$${value}`);
const dimension = (value: string) => MTA_DIMENSIONS.find((item) => item.value === value) ?? MTA_DIMENSIONS[0];
const credit = (value: string | null): Credit => ({
  dimension_value: value,
  first_revenue: "10.00",
  linear_revenue: 10,
  last_revenue: "10.00",
  first_conversions: 1n,
  linear_conversions: 1,
  last_conversions: 1n,
  value_count: 1n,
});
const LONG_AD = "[Meta Ads]Image_TOTE-infl-T-1001-V1-TOTE Glass Skin-Dr Ann Sample Advertorial(90000000276207)";
const ad = (overrides: Partial<Ad>): Ad => ({
  platform: "meta_ads",
  ad_id: "90000000276207",
  ad_name: LONG_AD,
  campaign_name: "Prospecting",
  image_url: null,
  spend: "100.00",
  first_revenue: "10.00",
  linear_revenue: 10,
  last_revenue: "10.00",
  platform_revenue: 20,
  total_spend: "100.00",
  total_first_revenue: "10.00",
  total_linear_revenue: 10,
  total_last_revenue: "10.00",
  total_platform_revenue: 20,
  ad_count: 1n,
  ...overrides,
});
const chartData = () => vi.mocked(ChartCard).mock.calls.at(-1)?.[0].data ?? [];

beforeEach(() => vi.mocked(ChartCard).mockClear());

it("shows marketing channels as the Order journeys page does and keeps other values as published", () => {
  const view = (value: string, name: string) =>
    render(<ModelView dimension={dimension(value)} depth={[]} credit={[credit(name)]} money={money} currency={null} />);
  view("marketing_channel", "google_search_non_brand").unmount();
  expect(chartData()[0]).toMatchObject({ label: "Google search non brand" });
  view("landing_page", "https://example.com/some_page");
  expect(chartData()[0]).toMatchObject({ label: "https://example.com/some_page" });
});

it("gives a long value a short axis label and keeps the full value for hover and the table", () => {
  render(<ModelView dimension={dimension("ad")} depth={[]} credit={[credit(LONG_AD)]} money={money} currency={null} />);
  const [point] = chartData();
  expect(point?.label).toBe(LONG_AD);
  expect(point?.axisLabel).toMatch(/^Image_TOTE-infl-.*….*Advertorial$/);
  expect(String(point?.axisLabel).length).toBeLessThanOrEqual(28);
});

it("tells same-named values without an ID apart by their platform tag", () => {
  const values = ["[Meta Ads] Summer sale", "[Google Ads] Summer sale", "[Meta Ads] Winter sale"];
  render(
    <ModelView
      dimension={dimension("campaign")}
      depth={[]}
      credit={values.map(credit)}
      money={money}
      currency={null}
    />,
  );
  expect(chartData().map((point) => point.axisLabel)).toEqual([values[0], values[1], "Winter sale"]);
});

it("never gives two values the same axis label and drops only numeric IDs", () => {
  const twin = "[Meta Ads]Image_TOTE-infl-T-1001-V1-TOTE Glass Skin-Other Doctor Advertorial(90000000276208)";
  const values = [
    LONG_AD,
    twin,
    "Prospecting (US)",
    "Prospecting (CA)",
    "Tote (100001)",
    "Tote (100002)",
    "Spring Sale (2024)",
  ];
  render(
    <ModelView
      dimension={dimension("campaign")}
      depth={[]}
      credit={values.map(credit)}
      money={money}
      currency={null}
    />,
  );
  const labels = chartData().map((point) => point.axisLabel);
  expect(new Set(labels).size).toBe(values.length);
  expect(labels.slice(0, 2)).toEqual(["Image_TOTE-infl-T-1… #276207", "Image_TOTE-infl-T-1… #276208"]);
  labels.forEach((label) => expect(String(label).length).toBeLessThanOrEqual(28));
  expect(labels.slice(2)).toEqual([
    "Prospecting (US)",
    "Prospecting (CA)",
    "Tote #100001",
    "Tote #100002",
    "Spring Sale (2024)",
  ]);
  // In the table the ID, which a two-line clamp would cut, sits muted under the name.
  // The credit table is the chart's table view; the depth table renders beside it.
  render(<>{vi.mocked(ChartCard).mock.calls.at(-1)?.[0].tableView}</>);
  const row = within(screen.getAllByRole("table").at(-1) ?? document.body)
    .getByTitle(LONG_AD.replace(/\(\d+\)$/, ""))
    .closest("td");
  assert.isNotNull(row);
  expect(within(row).getByText("90000000276207").className).toContain("text-muted-foreground");
  // A year in parentheses is part of the name, not an ID.
  expect(screen.getByTitle("Spring Sale (2024)")).toBeTruthy();
});

it("shows each ad in one compact row: its image only when it has one, a clamped name and a muted ID", () => {
  render(
    <AdsView
      heading="Ad creatives"
      money={money}
      assetsHref={(platform, adId) => `/creatives?view=assets&channel=${platform ?? ""}&ad=${adId}`}
      maturing={false}
      data={{
        rows: [
          ad({ ad_id: "1" }),
          ad({ ad_id: "2", ad_name: null, campaign_name: null, image_url: "https://example.com/ad.png" }),
        ],
        unmatched: null,
        truncated: false,
      }}
    />,
  );
  const table = screen.getByRole("table");
  const named = within(table).getByTitle(LONG_AD);
  expect(named.className).toContain("line-clamp-2");
  const [, first, second] = within(table).getAllByRole("row");
  assert.isDefined(first);
  assert.isDefined(second);
  expect(within(first).getByText("1").className).toContain("text-muted-foreground");
  // No image URL: no image slot at all, so no empty grey box.
  expect(first.querySelector("[aria-hidden].size-10")).toBeNull();
  expect(within(second).getByText("Unnamed ad")).toBeTruthy();
  // Each ad's name opens its creative assets.
  expect(within(first).getByRole("link", { name: LONG_AD }).getAttribute("href")).toBe(
    "/creatives?view=assets&channel=meta_ads&ad=1",
  );
  expect(screen.queryByText(/may still grow/)).toBeNull();
  // The campaign tells same-named ads apart; an ad without one shows a dash.
  expect(within(first).getByText("Prospecting")).toBeTruthy();
  expect(within(second).getByText("—")).toBeTruthy();
  expect(within(table).queryByText("About this number")).toBeNull();
  // Each header repeats its label for the sort control, so compare the leading label.
  const headers = ["Ad", "Campaign", "Platform", "Spend", "First touch", "Linear", "Last touch", "Platform revenue"];
  // Each model's return sits under its revenue, so the three read alike: 10 credited on 100 spent.
  expect(within(first).getAllByText("0.10x ROAS")).toHaveLength(3);
  const shown = within(table).getAllByRole("columnheader");
  expect(shown).toHaveLength(headers.length);
  shown.forEach((header, index) => expect(header.textContent?.startsWith(headers[index] ?? "")).toBe(true));
});

it("counts credit that names no ad in the totals and pins it under the ads without a ROAS", () => {
  const totals = { total_spend: "110.00", total_last_revenue: "55.00" };
  render(
    <AdsView
      heading="Ad creatives"
      money={money}
      assetsHref={() => "/creatives"}
      maturing={false}
      data={{
        rows: [ad({ ad_id: "1", ...totals })],
        unmatched: { ...ad({ platform: null, spend: "10.00", last_revenue: "45.00", ...totals }), ad_id: null },
        truncated: false,
      }}
    />,
  );
  const card = screen.getByText("Last-touch ROAS", { exact: true }).closest('[data-agent-component="KpiCard"]');
  expect(card?.textContent).toContain("0.50x");
  const row = within(screen.getByRole("table")).getByRole("rowheader", { name: "Not matched to a specific ad" });
  expect(row.closest("tfoot")).not.toBeNull();
  const cells = row.closest("tr")?.textContent ?? "";
  expect(cells).toContain(money("45.00"));
  expect(cells).not.toContain("ROAS");
});

it("drops an ad's image slot when its image fails to load, leaving no grey box", () => {
  render(
    <AdsView
      heading="Ad creatives"
      money={money}
      assetsHref={(platform, adId) => `/creatives?view=assets&channel=${platform ?? ""}&ad=${adId}`}
      maturing={false}
      data={{ rows: [ad({ image_url: "https://example.com/missing.png" })], unmatched: null, truncated: false }}
    />,
  );
  const [, row] = within(screen.getByRole("table")).getAllByRole("row");
  assert.isDefined(row);
  const thumbnail = 'img[src="https://example.com/missing.png"]';
  const image = row.querySelector(thumbnail);
  assert.isNotNull(image);
  expect(row.querySelector("[aria-hidden].size-10")).not.toBeNull();
  fireEvent.error(image);
  expect(row.querySelector("[aria-hidden].size-10")).toBeNull();
  expect(row.querySelector(thumbnail)).toBeNull();
});

it.each([
  [
    "marketing_channel",
    "Purchases by how many marketing channels were involved",
    "Channels involved",
    "1 marketing channel",
  ],
  ["campaign", "Purchases by how many campaigns were involved", "Campaigns involved", "1 campaign"],
  [
    "email_sms",
    "Purchases by how many email and SMS messages were involved",
    "Messages involved",
    "1 email or SMS message",
  ],
])("words the depth table for the %s breakdown and calls its purchases creditable", (value, heading, column, one) => {
  const depth = [
    { distinct_values: 1n, purchases: 3n, can_differ: 0n, revenue: "30.00" },
    { distinct_values: 10n, purchases: 1n, can_differ: 1n, revenue: "10.00" },
  ];
  render(<ModelView dimension={dimension(value)} depth={depth} credit={[]} money={money} currency={null} />);
  expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
  const table = within(screen.getByRole("table", { name: heading }));
  expect(table.getAllByRole("columnheader")[0]?.textContent?.startsWith(column)).toBe(true);
  expect(table.getByRole("cell", { name: one })).toBeTruthy();
  expect(table.getByRole("cell", { name: /^10 or more / })).toBeTruthy();
  for (const label of ["Creditable purchases", "Creditable revenue"])
    expect(screen.getByText(label, { exact: true })).toBeTruthy();
  expect(screen.queryByText(/modeled|distinct|attributable/i)).toBeNull();
});

it("warns that ROAS may still grow when the dates end inside the lookback window", () => {
  render(
    <AdsView
      heading="Ad creatives"
      money={money}
      assetsHref={() => "/creatives"}
      maturing
      data={{ rows: [ad({ ad_id: "1" })], unmatched: null, truncated: false }}
    />,
  );
  expect(screen.getByText(/within the last 120 days/).textContent).toContain("may still grow");
});

it("shows where the models can differ and how each value's credit moves from first to last touch", () => {
  const depth = [
    // One of the three with a single campaign ends on another one, which only last touch credits.
    { distinct_values: 1n, purchases: 3n, can_differ: 1n, revenue: "30.00" },
    { distinct_values: 2n, purchases: 1n, can_differ: 1n, revenue: "10.00" },
  ];
  const moved: Credit = { ...credit("Meta"), first_revenue: "30.10", last_revenue: "20.05" };
  render(<ModelView dimension={dimension("campaign")} depth={depth} credit={[moved]} money={money} currency={null} />);
  const card = screen.getByText("Models can differ", { exact: true }).closest('[data-agent-component="KpiCard"]');
  expect(card?.textContent).toContain("50%");
  expect(card?.textContent).toContain("2 of 4 purchases");
  render(<>{vi.mocked(ChartCard).mock.calls.at(-1)?.[0].tableView}</>);
  // Last touch minus first touch, exactly.
  expect(screen.getByRole("columnheader", { name: /First to last change/ })).toBeTruthy();
  expect(screen.getByRole("cell", { name: money("-10.05") })).toBeTruthy();
});
