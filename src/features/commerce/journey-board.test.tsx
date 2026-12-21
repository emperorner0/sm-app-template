import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { JourneyBoard } from "./journey-board";
import { journeyViews } from "./journey-view";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

const originalUrl = window.location.href;
afterEach(() => {
  window.history.replaceState(null, "", originalUrl);
});

it("keeps the channel page for a selection but resets it for a smaller cohort", () => {
  const row = (cohort: string, channel: string) => [
    cohort,
    "Comparable",
    channel,
    channel,
    channel,
    "email",
    "1",
    "1",
    "1",
    "1",
    "0",
    "0",
    "1",
    "0",
    "1",
    "0",
    "0",
  ];
  const rows = Array.from({ length: 9 }, (_, i) => row("First purchase", "source_" + i));
  rows.push(row("Repeat other", "repeat_channel"));
  render(<JourneyBoard views={journeyViews(rows, {})} params={{}} />);
  const table = () =>
    within(screen.getByRole("table", { name: "Credit by channel, orders with credit under every model" }));
  const follow = (name: string) => {
    const link = screen.getByRole("link", { name });
    window.history.replaceState(null, "", (link as HTMLAnchorElement).href);
    fireEvent.popState(window);
  };
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  follow("Source 8");
  expect(table().getByRole("link", { name: "Source 8" })).toBeVisible();
  follow("Repeat other");
  expect(table().getByRole("link", { name: "Repeat channel" })).toBeVisible();
});

/** One sample row: an order counted once on its first channel, with full first, linear and last credit. */
const path = (first: string, last: string, channel: string, counted: boolean) => [
  "First purchase",
  "Comparable",
  first,
  last,
  channel,
  "email",
  ...[counted, channel === first, 1, channel === last, false, false, counted, false, counted, false, false].map(
    (value) => String(Number(value)),
  ),
];

it("uses a store owner's words on the cards and counts with their unit", () => {
  render(<JourneyBoard views={journeyViews([path("email", "email", "email", true)], {})} params={{}} />);
  for (const label of ["Online orders", "Orders with credit under every model", "Back to the first channel"])
    expect(screen.getByText(label, { exact: true })).toBeVisible();
  expect(screen.queryByText(/valid orders|comparable|opener/i)).toBeNull();
  expect(screen.getByRole("cell", { name: "Email · 1 order" })).toBeVisible();
  // About this data reads these from the page, so the definitions the notes dropped are still listed.
  const defined = [...document.querySelectorAll("[data-metric-definition]")].map((element) =>
    element.getAttribute("data-metric-definition"),
  );
  expect(defined).toEqual(expect.arrayContaining(["Online orders", "Repeat recurring", "Survey evidence"]));
  // Online orders are valid orders only, and the definition says what that leaves out.
  expect(document.querySelector('[data-metric-definition="Online orders"]')?.textContent).toMatch(
    /leaving out orders on excluded sales channels or with a missing, voided, cancelled, uncollectible, draft or refunded payment status, fraud or declined cancellations/,
  );
});

it("shows a selected channel's other channels only where it has some, and says nothing about zero", () => {
  // Every order starts on email and ends on affiliate. Affiliate, selected first, has arrivals and nothing that left.
  const rows = [path("email", "affiliate", "email", true), path("email", "affiliate", "affiliate", false)];
  render(<JourneyBoard views={journeyViews(rows, {})} params={{}} />);
  const panel = within(screen.getByRole("complementary", { name: "Selected channel paths" }));
  expect(panel.getByRole("heading", { name: "Affiliate" })).toBeVisible();
  expect(panel.getByRole("heading", { name: "1 arrived from other channels" })).toBeVisible();
  expect(panel.queryByRole("heading", { name: /finished elsewhere/ })).toBeNull();
  expect(panel.queryByText(/only in the middle/)).toBeNull();
});

it("narrows the paths to orders whose first and last channels differ, and back", () => {
  // Two orders open on email and close on affiliate; one starts and ends on meta.
  const rows = [
    path("email", "affiliate", "email", true),
    path("email", "affiliate", "affiliate", false),
    path("email", "affiliate", "email", true),
    path("email", "affiliate", "affiliate", false),
    path("meta", "meta", "meta", true),
  ];
  render(<JourneyBoard views={journeyViews(rows, {})} params={{}} />);
  const follow = (name: string) => {
    const link = screen.getByRole("link", { name });
    window.history.replaceState(null, "", (link as HTMLAnchorElement).href);
    fireEvent.popState(window);
  };
  follow("Trace the 2 orders whose first and last channels differ");
  expect(new URL(window.location.href).searchParams.get("paths")).toBe("changed");
  const table = within(screen.getByRole("table", { name: "Paths whose first and last channels differ" }));
  const data = table.getAllByRole("row").slice(1);
  expect(data).toHaveLength(1);
  expect(within(data[0] as HTMLElement).getByRole("cell", { name: "Email" })).toBeVisible();
  expect(within(data[0] as HTMLElement).getByRole("cell", { name: "Affiliate" })).toBeVisible();
  expect(table.queryByText("Meta")).toBeNull();
  follow("Show every primary label");
  expect(new URL(window.location.href).searchParams.get("paths")).toBeNull();
  expect(screen.getByRole("table", { name: "Primary assignment and modeled discovery" })).toBeVisible();
});
