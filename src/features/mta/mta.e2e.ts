import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../../e2e/helpers";

const PAGE = "/multi-touch-attribution?store=sample-store-a&from=2026-09-01&to=2026-09-28";

test("Multi-touch attribution shows each section and follows the model dimension", async ({ page }) => {
  await page.goto(PAGE);
  await expect(page.getByRole("heading", { name: "Multi-touch attribution", exact: true })).toBeVisible();
  for (const heading of [
    "Attribution health",
    "Credit by model: marketing channel",
    "Days to conversion",
    "Ad creatives",
  ])
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await expect(page.getByText("Modeled purchases", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Attributable purchases by dimension" })).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  await page.goto(`${PAGE}&dimension=landing_page&min=2`);
  await expect(page.getByRole("heading", { name: "Credit by model: landing page", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "First-touch landing page" })).toBeVisible();
  // At least two distinct values: the one-value bucket is gone.
  const depth = page.getByRole("table", { name: "Modeled purchases by distinct values in the journey" });
  await expect(depth.getByRole("cell", { name: "1", exact: true })).toHaveCount(0);
});
