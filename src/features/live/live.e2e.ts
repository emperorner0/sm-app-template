import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../../e2e/helpers";
test("Live keeps provisional families, settled pacing and per-store values visible", async ({ page }) => {
  await page.goto("/live?store=sample-store-a");
  await expect(page.getByRole("heading", { name: "Today (Live)", exact: true })).toBeVisible();
  await expect(page.getByText("Provisional MER", { exact: true })).toBeVisible();
  await expect(page.getByText("7.00×", { exact: true })).toBeVisible();
  await expect(page.getByText(/Today versus settled same weekday last week/)).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.goto("/live?scope=all&store=sample-store-a");
  await expect(page.getByText(/Sample Store B ·/).first()).toBeVisible();
  await expect(page.getByText(/Sample Store A ·/).first()).toBeVisible();
});
