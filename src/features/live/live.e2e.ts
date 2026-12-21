import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../../e2e/helpers";

test("Live leads with today's sales over the pacing chart, then cards whose sparklines open their hours", async ({
  page,
}) => {
  // A sparkline needs two local hours. Around New York midnight (EST
  // or EDT), use Los Angeles, where it is still the previous evening.
  const utcHour = new Date().getUTCHours();
  const store = utcHour >= 3 && utcHour < 7 ? "sample-store-b" : "sample-store-a";
  await page.goto(`/live?store=${store}`);
  await expect(page.getByRole("heading", { name: "Today (Live)", exact: true })).toBeVisible();
  const lead = page.locator('[data-agent-component="ChartCard"]');
  await expect(lead.getByRole("button", { name: "Measure: Gross after discounts" })).toBeVisible();
  await expect(lead.getByText("$4,200.00", { exact: true })).toBeVisible();
  await expect(lead.getByText(/^Today against .+ at the same time of day\./)).toBeVisible();
  await expect(page.getByText("Provisional MER", { exact: true })).toBeVisible();
  await expect(page.getByText("7.00x", { exact: true })).toBeVisible();
  // Cards compare with the same local hours of the comparison day.
  await expect(page.locator('[data-agent-target="Orders"] [data-slot="kpi-delta"]')).toContainText(/^\+.*vs /);
  await expectNoSeriousA11yViolations(page);
  // A card's sparkline shows that metric's hours in the lead chart, without reloading the page.
  await page.evaluate(() => Object.assign(window, { liveMark: true }));
  await page.getByRole("link", { name: "View hourly pacing for New customer orders" }).click();
  await expect(lead.getByRole("button", { name: "Measure: New customer orders" })).toBeVisible();
  await expect(page).toHaveURL(/live_metric=new_customer_order_count_summary#live-pacing$/);
  expect(await page.evaluate(() => "liveMark" in window)).toBe(true);
  await page.goto(
    "/live?store=sample-store-a&live_channel=amazon&live_metric=order_gross_revenue_after_discounts_summary",
  );
  await expect(lead.getByText("$1,050.00", { exact: true })).toBeVisible();
  await expect(page.getByText("1.75x", { exact: true })).toBeVisible();
  await page.goto("/live?scope=all&store=sample-store-a");
  await expect(page.getByText(/Sample Store B ·/).first()).toBeVisible();
  await expect(page.getByText(/Sample Store A ·/).first()).toBeVisible();
});
