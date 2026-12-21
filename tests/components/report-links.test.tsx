import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { JumpLinks } from "@/components/patterns/jump-links";
import { RelatedReports } from "@/components/patterns/related-reports";

it("tells the Related row from the jump row: one says what each report answers, the other is labeled Jump to", () => {
  render(
    <>
      <RelatedReports
        reports={[{ label: "Order journeys", answers: "channel paths and order evidence", href: "/attribution" }]}
      />
      <JumpLinks report="Order journeys" sections={[{ id: "journeys", title: "Online purchase journeys" }]} />
    </>,
  );
  const related = within(screen.getByRole("navigation", { name: "Related reports" }));
  expect(related.getByText("Related")).toBeVisible();
  expect(related.getByRole("link", { name: "Order journeys" }).getAttribute("href")).toBe("/attribution");
  expect(related.getByText("channel paths and order evidence")).toBeVisible();
  const jump = within(screen.getByRole("navigation", { name: "Order journeys report sections" }));
  expect(jump.getByText("Jump to")).toBeVisible();
  expect(jump.getByRole("link", { name: "Online purchase journeys" }).getAttribute("href")).toBe("#journeys");
});
