import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../../e2e/helpers";

const PAGE = "/multi-touch-attribution?store=sample-store-a&from=2026-09-01&to=2026-09-28";

test("Multi-touch attribution shows each section and follows the model dimension", async ({ page }) => {
  await page.goto(PAGE);
  await expect(page.getByRole("heading", { name: "Multi-touch attribution", exact: true })).toBeVisible();
  // Credit leads; the coverage behind it has its own report.
  const headings = ["Credit by model: marketing channel", "Days to conversion", "Ad creatives"];
  await expect(page.locator("#report h2")).toHaveText(headings);
  // The page has no report-wide filters: its two controls sit on the section they change.
  await expect(page.getByRole("button", { name: /^Filters/ })).toHaveCount(0);
  await expect(page.getByLabel("Break down by")).toHaveValue("marketing_channel");
  await expect(page.getByText("Creditable purchases", { exact: true })).toBeVisible();
  // The jump row is labeled and repeats each section title; the Related row says what each report answers.
  const jump = page.getByRole("navigation", { name: "Multi-touch attribution report sections" });
  await expect(jump).toContainText("Jump to");
  await expect(jump.getByRole("link")).toHaveText(headings);
  await expect(page.getByRole("navigation", { name: "Related reports" })).toContainText(
    "Order journeys channel paths and order evidence",
  );
  await expectNoSeriousA11yViolations(page);

  await page.goto(`${PAGE}&dimension=landing_page&min=2`);
  await expect(page.getByRole("heading", { name: "Credit by model: landing page", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "First-touch landing page" })).toBeVisible();
  // At least two distinct values: the one-value bucket is gone.
  await expect(page.getByLabel("Landing pages involved")).toHaveValue("2");
  const depth = page.getByRole("table", { name: "Purchases by how many landing pages were involved" });
  await expect(depth.getByRole("cell", { name: "2 landing pages", exact: true })).toBeVisible();
  await expect(depth.getByRole("cell", { name: "1 landing page", exact: true })).toHaveCount(0);

  // The control sits on the section and applies as it changes; the shortcuts jump to a section.
  await page.getByLabel("Break down by").selectOption("campaign");
  await expect(page.getByRole("heading", { name: "Credit by model: campaign", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Ad creatives", exact: true }).click();
  await expect(page).toHaveURL(/#mta-ads$/);

  // The breakdown, and nothing else of this report's own, goes to Attribution health, which marks its row and hands it back.
  const related = page.getByRole("navigation", { name: "Related reports" });
  await related.getByRole("link", { name: "Attribution health", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Attribution health", exact: true, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("dimension") === "campaign" &&
      url.searchParams.get("from") === "2026-09-01" &&
      !url.searchParams.has("min"),
  );
  const marked = page
    .getByRole("table", { name: "Creditable orders by breakdown" })
    .getByRole("row")
    .filter({ hasText: "Selected on Multi-touch attribution" });
  await expect(marked).toHaveCount(1);
  await expect(marked.getByRole("link", { name: "Campaign", exact: true })).toBeVisible();
  await related.getByRole("link", { name: "Multi-touch attribution", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Credit by model: campaign", exact: true })).toBeVisible();

  // Order journeys has no such breakdown: the link there keeps the store and dates only.
  await related.getByRole("link", { name: "Order journeys", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order journeys", exact: true, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/attribution" &&
      url.searchParams.get("from") === "2026-09-01" &&
      !url.searchParams.has("dimension"),
  );
  await page.locator("#report").getByRole("link", { name: "Multi-touch attribution", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Multi-touch attribution", exact: true })).toBeVisible();
});

test("An ad opens its creative assets, and Back returns to the same breakdown", async ({ page }) => {
  await page.goto(`${PAGE}&dimension=campaign#mta-ads`);
  const ads = page.getByRole("table", { name: "Ads by spend" });
  await ads.getByRole("row").nth(1).getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Creative assets", exact: true, level: 1 })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.get("back") === "mta" && url.searchParams.has("ad"));
  await expect(page.getByRole("list", { name: "Creative assets" }).getByRole("listitem")).not.toHaveCount(0);
  await page.getByRole("link", { name: "Back to multi-touch attribution" }).click();
  await expect(page.getByRole("heading", { name: "Credit by model: campaign", exact: true })).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("from") === "2026-09-01" && !url.searchParams.has("ad") && url.hash === "#mta-ads",
  );

  // Back never follows a path from the URL: anything but a known report returns to Creative performance.
  await page.goto("/creatives?store=sample-store-a&view=assets&back=//example.com");
  await expect(page.getByRole("link", { name: "Back to creative performance" })).toHaveAttribute(
    "href",
    /^\/creatives/,
  );
});

test("Attribution health leads with compared shares, then explains what attribution cannot credit", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const health = PAGE.replace("/multi-touch-attribution", "/attribution-health");
  await page.goto(health);
  await expect(page.getByRole("heading", { name: "Attribution health", exact: true, level: 1 })).toBeVisible();
  const cards = page.getByRole("region", { name: "Attribution health totals" });
  for (const label of ["Orders tracked", "Creditable to a channel", "More than one touch", "Order revenue"])
    await expect(cards.getByText(label, { exact: true })).toBeVisible();
  // Each card compares with the default comparison periods.
  await expect(cards.locator('[data-slot="kpi-comparison"]').first()).toBeVisible();
  await expect(page.getByText("Tracked orders by day", { exact: true }).first()).toBeVisible();
  await expect(page.locator("#report h2")).toHaveText([
    "What attribution can credit",
    "Why orders cannot be credited to a channel",
    "Tracking sources",
    "Ad spend attribution can see",
  ]);
  const reasons = page.getByRole("table", { name: "Orders not creditable to a channel by reason" });
  await expect(reasons).toBeVisible();
  // The sentence over the cards leads to the reasons, and renewals are left out until included.
  const sentence = page.getByText(/^Of [\d,]+ orders, [\d,]+ have a tracked journey/);
  await expect(sentence).toContainText("subscription renewals are left out.");
  await sentence.getByRole("link", { name: "see why" }).click();
  await expect(page).toHaveURL(/#reasons$/);
  await expect(page.getByRole("table", { name: "Tags behind Tagged, but no channel rule matches" })).toBeVisible();
  await page.getByRole("button", { name: "Copy request" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Shopify / Web");
  const excluded = await reasons.getByRole("row").count();
  const scope = page.getByRole("navigation", { name: "Subscription renewals" });
  await scope.getByRole("link", { name: "Include renewals" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("renewals") === "include");
  await expect(scope.getByRole("link", { name: "Include renewals" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByText(/^Of [\d,]+ orders/)).toContainText("Includes ");
  expect(await reasons.getByRole("row").count()).toBe(excluded);
  await expect(page.getByRole("table", { name: "Online DTC ad spend by reporting level" })).toBeVisible();
  await expect(
    page.getByText(/spend is on ads, ad groups, campaigns or channels that received credit\.$/),
  ).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  // The three attribution reports share a sidebar group.
  const sidebar = page.locator('[data-slot="sidebar-content"]');
  for (const name of ["Multi-touch attribution", "Order journeys", "Attribution health"])
    await expect(sidebar.getByRole("link", { name, exact: true })).toBeVisible();
  const coverage = page.getByRole("table", { name: "Creditable orders by breakdown" });
  await coverage.getByRole("link", { name: "Landing page", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Credit by model: landing page", exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.get("from") === "2026-09-01");
});
