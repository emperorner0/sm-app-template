import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { REPLIED_WITHIN, SHIPPED_WITHIN } from "./modules";
import { CommerceWorklist, matchingRecords } from "./worklist";

const header = (name: string) => screen.queryByRole("columnheader", { name: new RegExp("^" + name) });

it("totals each billing status before its 50-row list, per currency", () => {
  const failed = Array.from({ length: 50 }, (_, i) => [
    "Failed",
    "CH-" + i,
    "2026-11-30",
    "USD",
    "10",
    "card_declined",
    "Unknown",
    "53",
    "CAD:7.5;USD:521",
  ]);
  render(
    <CommerceWorklist
      section="billing-queue"
      rows={[...failed, ["Scheduled", "CH-S", "2026-12-01", "EUR", "5", "Unknown", "Unknown", "1", "EUR:5"]]}
    />,
  );
  expect(screen.getByText("53 failed charges · CA$7.50 · $521.00 · showing newest 50")).toBeVisible();
  expect(screen.getByText("1 charge scheduled in the next 30 days · €5.00")).toBeVisible();
  // The totals are said once, not as table columns.
  expect(header("Charges in status")).toBeNull();
  expect(header("Amount due in status")).toBeNull();
});

it("prints one-decimal percentages with one decimal", () => {
  render(<CommerceWorklist section="first-renewal" rows={[["2026-01-01", "120", "95", "79.2"]]} />);
  expect(screen.getByRole("cell", { name: "79.2" })).toBeVisible();
});

it("shows each share within target beside its median, with one decimal, and none before any is due", () => {
  const { container, unmount } = render(
    <CommerceWorklist
      section="shipping-speed"
      rows={[
        ["2026-11-30", "4", "1", "20.0", "0", "Unknown", "Unknown"],
        ["2026-11-23", "5", "3", "24.0", "2", "24.0", "90"],
      ]}
    />,
  );
  const headings = [...container.querySelectorAll("thead th")].map((cell) => cell.textContent ?? "");
  expect(headings.findIndex((text) => text.startsWith(SHIPPED_WITHIN))).toBe(
    headings.findIndex((text) => text.startsWith("Median hours to first shipment")) + 1,
  );
  expect(screen.getByRole("cell", { name: "90.0" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "None due yet" })).toBeVisible();
  unmount();
  render(
    <CommerceWorklist
      section="first-reply"
      rows={[
        ["gorgias", "email", "7", "3", "6.0", "60"],
        ["gorgias", "chat", "1", "0", "2.0", "Unknown"],
      ]}
    />,
  );
  expect(header(REPLIED_WITHIN.replace(/[()]/g, "\\$&"))).toBeVisible();
  expect(screen.getByRole("cell", { name: "60.0" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "None due yet" })).toBeVisible();
});

it("names variants without eligible stock and variants sold only through other sources", () => {
  const { unmount } = render(
    <CommerceWorklist section="renewal-stock" rows={[["Tote", "Natural", "6", "Unknown", "Unknown", "2026-12-03"]]} />,
  );
  expect(screen.getAllByText("Unknown · no eligible stock position")).toHaveLength(2);
  unmount();
  render(
    <CommerceWorklist
      section="stock-cover"
      rows={[
        ["Tote", "Natural", "10", "0", "20", "Unknown"],
        ["Bag", "SKU-2", "5", "0", "0", "Unknown"],
      ]}
    />,
  );
  expect(screen.getByText("Sold only through other sources")).toBeVisible();
  expect(screen.getByText("No recent sales")).toBeVisible();
});

it("says how current the open orders are and how many closed tickets have no close time", () => {
  const { unmount } = render(
    <CommerceWorklist
      section="fulfillment"
      rows={[["#1001", "Tote", "Unfulfilled", "1", "30", "2026-12-01 14:40:00+00"]]}
    />,
  );
  expect(screen.getByText("Includes Shopify updates through Dec 1, 2026, 2:40 PM UTC.")).toBeVisible();
  expect(header("Shopify updates through")).toBeNull();
  unmount();
  const quality = ["gorgias", "Care", "email", "6", "3", "6.0", "33.3", "4.5", "2", "33.3"];
  const { container } = render(<CommerceWorklist section="service-quality" rows={[[...quality, "81"]]} />);
  expect(
    screen.getByText("81 closed tickets created in this period have no close time and are not counted."),
  ).toBeVisible();
  expect(within(container).getByRole("columnheader", { name: /^Median resolution, agent-handled/ })).toBeVisible();
  expect(header("Closed without close time")).toBeNull();
});

it("links each record to its source system and says how many match beyond the list", () => {
  const ticket = (id: string, url: string) => [
    id,
    "Refund for order",
    "open",
    "30",
    "high",
    "Unknown",
    "email",
    "Alex Rivera",
    "240",
    url,
  ];
  render(
    <CommerceWorklist
      section="customer-service"
      filtered
      rows={[
        ticket("11", "https://acme.gorgias.com/app/ticket/11"),
        // Only a web page becomes a link.
        ticket("12", "javascript:alert(1)"),
      ]}
    />,
  );
  const link = screen.getByRole("link", { name: "11" });
  expect(link).toHaveAttribute("href", "https://acme.gorgias.com/app/ticket/11");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.queryByRole("link", { name: "12" })).toBeNull();
  expect(screen.getByText("Showing the oldest 2 of 240 matching open tickets.")).toBeVisible();
  // The link, the match count and an all-open status are said once or not at all, never as columns.
  for (const name of ["Help desk link", "Matching records", "Status"]) expect(header(name)).toBeNull();
  expect(screen.getAllByText("Unassigned")).toHaveLength(2);
  expect(screen.getAllByText("High")).toHaveLength(2);
});

it("drills into one SKU's stock and leaves unreported quantities blank", () => {
  render(
    <CommerceWorklist
      section="inventory"
      skuHref={(sku) => "/inventory?sku=" + sku}
      rows={[
        ["SM-1001", "Tote", "Austin", "2026-12-01 08:00:00+00", "3", "5", "2", "Unknown", "2"],
        ["Unknown", "Bag", "Austin", "2026-12-01 08:00:00+00", "0", "Unknown", "Unknown", "Unknown", "2"],
      ]}
    />,
  );
  expect(screen.getByRole("link", { name: "SM-1001" })).toHaveAttribute("href", "/inventory?sku=SM-1001");
  expect(screen.getByRole("link", { name: "SM-1001" })).not.toHaveAttribute("target");
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(header("Incoming")).toBeVisible();
  // Every match is listed, unfiltered: no count to state.
  expect(screen.queryByText(/matching/)).toBeNull();
});

it("says when a list had more rows than it shows, and only then", () => {
  const row = ["Unknown", "Product", "Variant", "Monthly", "3"];
  const { rerender } = render(<CommerceWorklist section="cancel-reasons" rows={[row]} truncated />);
  expect(screen.getByText("Showing the first 1; the rest are not listed.")).toBeVisible();
  rerender(<CommerceWorklist section="cancel-reasons" rows={[row]} />);
  expect(screen.queryByText(/the rest are not listed/)).toBeNull();
});

it("states the exact total when the worklist counts its matches, instead of saying the rest are not listed", () => {
  const ticket = [
    "11",
    "Refund for order",
    "open",
    "30",
    "high",
    "Unknown",
    "email",
    "Alex Rivera",
    "240",
    "https://acme.gorgias.com/app/ticket/11",
  ];
  render(<CommerceWorklist section="customer-service" rows={[ticket]} filtered truncated />);
  expect(screen.getByText("Showing the oldest 1 of 240 matching open tickets.")).toBeVisible();
  expect(screen.queryByText(/the rest are not listed/)).toBeNull();
});

it("words the match count by whether the list is filtered, and says nothing when every record is listed", () => {
  const ticket = (matching: string) => [
    "11",
    "Refund for order",
    "open",
    "30",
    "high",
    "Unknown",
    "email",
    "Alex Rivera",
    matching,
    "https://acme.gorgias.com/app/ticket/11",
  ];
  expect(matchingRecords("customer-service", [ticket("240")], false)).toBe("Showing the oldest 1 of 240 open tickets.");
  expect(matchingRecords("customer-service", [ticket("240")], true)).toBe(
    "Showing the oldest 1 of 240 matching open tickets.",
  );
  expect(matchingRecords("customer-service", [ticket("1")], false)).toBeUndefined();
  expect(matchingRecords("customer-service", [ticket("1")], true)).toBe("1 matching open ticket.");
  // No rows, a count that is not a number and a section that does not count its matches say nothing.
  expect(matchingRecords("customer-service", [], true)).toBeUndefined();
  expect(matchingRecords("customer-service", [ticket("many")], true)).toBeUndefined();
  expect(matchingRecords("billing-queue", [ticket("240")], true)).toBeUndefined();
});

it("keeps small fractional paid credits distinct from missing values", () => {
  render(
    <CommerceWorklist
      section="paid-attribution"
      currency="USD"
      rows={[["meta_ads", "Summer", "Tote", "Ad", "10.25", "Unknown", "0", "4e-7", "1", "10", "0.671", "Unknown"]]}
    />,
  );
  expect(screen.getByText("Showing 1 of 10 placements, covering 67.10% of spend.")).toBeVisible();
  expect(screen.getByRole("cell", { name: "<0.000001" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "—" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "$10.25" })).toBeVisible();
});
