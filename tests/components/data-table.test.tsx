import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DataTable } from "@/components/patterns/data-table";

const rows = [
  { id: "a", cells: { name: { display: "Alpha" }, n: { display: "2", sort: 2 } } },
  { id: "b", cells: { name: { display: "Beta" }, n: { display: "10", sort: 10 } } },
];
const columns = [
  { key: "name", header: "Name" },
  { key: "n", header: "Count", align: "right" as const },
];

describe("DataTable", () => {
  it("colors a change cell by its measure's tone and leaves other cells plain", () => {
    render(
      <DataTable
        caption="Changes"
        columns={[{ key: "change", header: "Change" }]}
        rows={[
          { id: "a", cells: { change: { display: "+5%", tone: "good" } } },
          { id: "b", cells: { change: { display: "+3%", tone: "bad" } } },
          { id: "c", cells: { change: { display: "+1%" } } },
        ]}
      />,
    );
    expect(screen.getByText("+5%")).toHaveClass("text-success");
    expect(screen.getByText("+3%")).toHaveClass("text-destructive");
    expect(screen.getByRole("cell", { name: "+1%" }).querySelector("span")).toBeNull();
  });

  it("needs no key on a cell's image or second line while they stream from the server", () => {
    // What a Server Component's element is on the client until its chunk arrives: React resolves it at
    // render, too late for the check that passes an element written beside its siblings.
    const streaming = (element: ReactNode) =>
      ({
        $$typeof: Symbol.for("react.lazy"),
        _payload: { status: "pending" },
        _init: () => element,
        _store: { validated: 0 },
      }) as unknown as ReactNode;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cell = (clamp: boolean, leading: boolean) => ({
      display: "Tote",
      clamp,
      leading: leading ? streaming(<i>image</i>) : undefined,
      secondary: streaming(<b>ID 1</b>),
    });
    render(
      <DataTable
        caption="Ads"
        columns={[{ key: "ad", header: "Ad" }]}
        rows={[
          { id: "a", cells: { ad: cell(true, true) } },
          { id: "b", cells: { ad: cell(false, true) } },
          { id: "c", cells: { ad: cell(false, false) } },
        ]}
      />,
    );
    expect(screen.getAllByText("ID 1").length).toBeGreaterThan(0);
    expect(errors.mock.calls.map(([message]) => String(message))).toEqual([]);
    errors.mockRestore();
  });

  it("shows the visible range as the reader moves between pages", () => {
    render(<DataTable caption="Things" columns={columns} rows={rows} pageSize={1} />);
    expect(screen.getByText("1–1 of 2 rows")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("2–2 of 2 rows")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Beta" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "Alpha" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("1–1 of 2 rows")).toBeInTheDocument();
  });

  it("keeps missing numeric values last in either sort direction", () => {
    render(
      <DataTable
        caption="Things"
        columns={columns}
        rows={[...rows, { id: "missing", cells: { name: { display: "Missing" }, n: { display: "—", sort: null } } }]}
      />,
    );
    const names = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    fireEvent.click(screen.getByRole("button", { name: /Count/ }));
    expect(names()).toEqual(["Beta", "Alpha", "Missing"]);
    fireEvent.click(screen.getByRole("button", { name: /Count/ }));
    expect(names()).toEqual(["Alpha", "Beta", "Missing"]);
  });
  it("says so when the query helper reported truncation", () => {
    render(<DataTable caption="Things" columns={columns} rows={rows} truncated />);
    expect(screen.getByText(/Showing the first 2 rows; more rows matched/)).toBeInTheDocument();
  });

  it("sorts by the raw value, not the display text", () => {
    render(<DataTable caption="Things" columns={columns} rows={rows} />);
    // Numeric columns sort largest first on the first click (TanStack's default), then flip.
    fireEvent.click(screen.getByRole("button", { name: /Count/ }));
    const [, first] = screen.getAllByRole("row");
    expect(within(first as HTMLElement).getByText("Beta")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Count/ })).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(screen.getByRole("button", { name: /Count/ }));
    const [, top] = screen.getAllByRole("row");
    expect(within(top as HTMLElement).getByText("Alpha")).toBeInTheDocument();
  });
});
