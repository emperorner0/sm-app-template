import { render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ChartCard } from "@/components/charts/chart-card";
import { balanceChanges, CommerceVisuals } from "./visuals";

/** The selected period for sections whose rows are not dated. */
const OCTOBER = { from: "2026-10-01", to: "2026-10-28" };
/** A store date after every period below, so each is closed unless a test says otherwise. */
const TODAY = "2026-11-15";

// Inspect the actual series passed to the renderer without relying on measured SVG layout.
vi.mock("@/components/charts/chart-card", () => ({ ChartCard: vi.fn(() => null) }));
beforeEach(() => vi.mocked(ChartCard).mockClear());

it("names the remaining-channels bar only when the chart has one", () => {
  render(
    <CommerceVisuals section="attribution" rows={[["Email", "3"]]} range={OCTOBER} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  const chart = vi.mocked(ChartCard).mock.calls.at(-1)?.[0];
  expect(chart?.data.map((row) => row.label)).toEqual(["Email"]);
  expect(chart?.description).not.toContain("All other channels");
});

it("charts the top attribution bars, every status, and the remaining channels in one bar", () => {
  const rows = [
    ...Array.from({ length: 12 }, (_, i) => ["Channel " + i, String(100 - i)]),
    ["No signals", "5"],
    ["Conflicting primary channels", "2"],
  ];
  render(
    <CommerceVisuals section="attribution" rows={rows} range={OCTOBER} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  const plotted = vi.mocked(ChartCard).mock.calls[0]?.[0].data ?? [];
  expect(plotted.map((row) => row.label)).toEqual([
    ...Array.from({ length: 7 }, (_, i) => "Channel " + i),
    "No signals",
    "Conflicting primary channels",
    "All other channels",
  ]);
  expect(plotted.at(-1)).toMatchObject({ v1: 93 + 92 + 91 + 90 + 89 });
  expect(plotted.reduce((sum, row) => sum + Number(row.v1), 0)).toBe(
    rows.reduce((sum, row) => sum + Number(row[1]), 0),
  );
});

it("orders the all-order cards as the total, the three parts that add up to it, then the placeholder subset", () => {
  const rows = [
    ["email", "30"],
    ["(none)", "6"],
    ["No signals", "4"],
    ["No primary channel", "2"],
    ["Conflicting primary channels", "1"],
  ];
  const { container } = render(
    <CommerceVisuals section="attribution" rows={rows} range={OCTOBER} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  const cards = [...container.querySelectorAll("[data-agent-component=KpiCard]")].map((card) => [
    card.getAttribute("data-agent-target"),
    card.querySelector("[data-slot=kpi-value]")?.textContent,
  ]);
  expect(cards).toEqual([
    ["All orders", "43"],
    ["One primary label", "36"],
    ["No signals", "4"],
    ["Missing or conflicting primary channel", "3"],
    ["Placeholder labels", "6"],
  ]);
  expect(container.textContent).not.toMatch(/eligible/i);
  // The section is titled All orders, so the card's definition says which orders the valid-order filter leaves out.
  expect(container.querySelector("h2, h3")?.textContent).toBe("All orders");
  expect(container.querySelector('[data-metric-definition="All orders"]')?.textContent).toMatch(
    /leaving out orders on excluded sales channels or with a missing, voided, cancelled, uncollectible, draft or refunded payment status, fraud or declined cancellations/,
  );
});

it("uses the measured opening balance even when no starts or cancellations explain the drop", () => {
  const day = "2026-10-02";
  const view = (opening: string) => (
    <CommerceVisuals
      section="subscriptions"
      rows={[[day, "90", "0", "0", "0", opening]]}
      range={{ from: day, to: day }}
      today={TODAY}
    >
      {null}
    </CommerceVisuals>
  );
  const { getByText, rerender } = render(view("100"));
  expect(getByText("100")).toBeVisible();
  expect(getByText("90")).toBeVisible();
  rerender(view("Unknown"));
  expect(getByText("Opening active subscriptions").closest("[data-agent-target]")).toHaveTextContent("—");
});

it("flags subscription totals over a missing day instead of reconciling them", () => {
  const days = ["2026-10-05", "2026-10-03", "2026-10-02"].map((day) => [day, "100", "1", "1", "0"]);
  const range = { from: "2026-10-02", to: "2026-10-05" };
  const { getByText, rerender } = render(
    <CommerceVisuals section="subscriptions" rows={days} range={range} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  expect(
    getByText(
      "1 day in this period has no published record, so these totals are incomplete. Opening plus these changes does not add up to the closing balance.",
    ),
  ).toBeVisible();
  rerender(
    <CommerceVisuals section="subscriber-movement" rows={days.map((row) => [...row, "0"])} range={range} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  expect(vi.mocked(ChartCard).mock.calls.at(-1)?.[0].description).toContain(
    "1 day in this period has no published record, so these totals are incomplete.",
  );
});

it("counts the selected period's unpublished first and last days, and labels the totals incomplete", () => {
  // Published without a gap from Oct 3 to Oct 4, for a period of Oct 1 to Oct 5.
  const days = ["2026-10-04", "2026-10-03"].map((day) => [day, "100", "1", "1", "0"]);
  const range = { from: "2026-10-01", to: "2026-10-05" };
  const { getAllByText, getByText, queryByText, rerender } = render(
    <CommerceVisuals section="subscriptions" rows={days} range={range} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  // The first published day cannot supply the opening balance of a period that starts earlier.
  expect(getByText("Opening active subscriptions").closest("[data-agent-target]")).toHaveTextContent("—");
  expect(getByText("3 days in this period have no published record, so these totals are incomplete.")).toBeVisible();
  expect(queryByText(/does not add up/)).toBeNull();
  expect(getAllByText("Incomplete period")).toHaveLength(3);
  expect(queryByText("Selected period")).toBeNull();
  rerender(
    <CommerceVisuals section="subscriber-movement" rows={days.map((row) => [...row, "0"])} range={range} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  expect(vi.mocked(ChartCard).mock.calls.at(-1)?.[0].description).toContain(
    "3 days in this period have no published record, so these totals are incomplete.",
  );
  // Every day of the period published: the totals are the period's.
  rerender(
    <CommerceVisuals section="subscriptions" rows={days} range={{ from: "2026-10-03", to: "2026-10-04" }} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  expect(queryByText(/no published record/)).toBeNull();
  expect(getAllByText("Selected period")).toHaveLength(2);
});

it("counts a period in progress only through its latest published day", () => {
  // Today is Oct 6: Oct 5 and Oct 6 are not published yet, and Oct 3 is a gap.
  const days = ["2026-10-04", "2026-10-02", "2026-10-01"].map((day) => [day, "100", "1", "1", "0"]);
  const { getByText } = render(
    <CommerceVisuals
      section="subscriptions"
      rows={days}
      range={{ from: "2026-10-01", to: "2026-10-06" }}
      today="2026-10-06"
    >
      {null}
    </CommerceVisuals>,
  );
  expect(
    getByText(
      "1 day in this period has no published record, so these totals are incomplete. Opening plus these changes does not add up to the closing balance.",
    ),
  ).toBeVisible();
});

it("says how current the open order count is", () => {
  const { getByText } = render(
    <CommerceVisuals
      section="fulfillment-age"
      rows={[["Under 1 day", "2", "6", "2026-12-01 14:40:00+00", "49", "13", "3"]]}
      range={OCTOBER}
      today={TODAY}
    >
      {null}
    </CommerceVisuals>,
  );
  expect(getByText("Includes Shopify updates through Dec 1, 2026, 2:40 PM UTC.")).toBeVisible();
  expect(getByText("2d 1h")).toBeVisible();
  expect(getByText("13")).toBeVisible();
  expect(getByText("3")).toBeVisible();
});

it("shows ticket wait and unassigned count without a Shopify timestamp", () => {
  const { getByText } = render(
    <CommerceVisuals section="service-age" rows={[["Under 1 day", "2", "8", "35", "4"]]} range={OCTOBER} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  expect(getByText("1d 11h")).toBeVisible();
  expect(getByText("4")).toBeVisible();
});

it.each([
  ["closed-tickets", ["Unknown", "0", "1"]],
  [
    "service-quality",
    ["Unknown", "Unassigned", "Unknown", "0", "0", "Unknown", "Unknown", "Unknown", "0", "Unknown", "1"],
  ],
] as const)("shows the undated-only warning for %s without plotting a fictitious closure", (section, row) => {
  const result = render(
    <CommerceVisuals section={section} rows={[[...row]]} range={OCTOBER} today={TODAY}>
      {null}
    </CommerceVisuals>,
  );
  expect(
    result.getByText("1 closed ticket created in this period has no close time and is not counted."),
  ).toBeDefined();
  expect(ChartCard).not.toHaveBeenCalled();
});

it("uses the prior close and isolates movement outside starts and endings", () => {
  const range = { from: "2026-10-03", to: "2026-10-03" };
  const row = [range.from, "100", "5", "2", "1"];
  expect(balanceChanges([row], range, TODAY).opening).toBeNull();
  expect(balanceChanges([[...row, "107"]], range, TODAY)).toMatchObject({ opening: 107n, other: -9n });
});
