import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { OverviewPurchases } from "./purchases";
import { formatMoney, EMPTY_VALUE } from "@/lib/format";

it("uses each group's own order count for its ratio", () => {
  render(
    <OverviewPurchases
      current={{
        first: { netRevenue: "300", orders: 3 },
        repeat: { netRevenue: "240", orders: 2 },
      }}
      totals={{ netRevenue: "510", orders: 7 }}
      previous={null}
      currency={null}
    />,
  );
  const table = screen.getByRole("table", { name: "New vs repeat purchases" });
  const first = within(table).getByRole("row", { name: /New-customer orders/ });
  const repeat = within(table).getByRole("row", { name: /Repeat-customer orders/ });
  expect(within(first).getAllByRole("cell")[3]).toHaveTextContent(formatMoney(100));
  expect(within(repeat).getAllByRole("cell")[3]).toHaveTextContent(formatMoney(120));
  const balance = within(within(table).getByRole("row", { name: /Unclassified balance/ })).getAllByRole("cell");
  expect(balance[1]).toHaveTextContent(formatMoney(-30));
  expect(balance[2]).toHaveTextContent("2");
  expect(balance[3]).toHaveTextContent(EMPTY_VALUE);
  expect(within(table).queryByRole("columnheader", { name: "Revenue change" })).not.toBeInTheDocument();
});

it("keeps exact revenue and missing measures intact; zero orders have no ratio", () => {
  render(
    <OverviewPurchases
      current={{
        first: { netRevenue: "123456789012345678.123456789", orders: 0 },
        repeat: { netRevenue: null, orders: null },
      }}
      previous={null}
      currency={null}
      comparedTo="Prior period"
    />,
  );
  const first = screen.getByRole("row", { name: /New-customer orders/ });
  const repeat = screen.getByRole("row", { name: /Repeat-customer orders/ });
  expect(within(first).getAllByRole("cell")[1]).toHaveTextContent(formatMoney("123456789012345678.123456789"));
  expect(within(first).getAllByRole("cell")[3]).toHaveTextContent(EMPTY_VALUE);
  for (const cell of within(repeat).getAllByRole("cell").slice(1, 4)) expect(cell).toHaveTextContent(EMPTY_VALUE);
});
