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
  const table = () => within(screen.getByRole("table", { name: "Credit by channel on comparable orders" }));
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
