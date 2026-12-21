import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../../e2e/helpers";

const PAGE = "/multi-touch-attribution?store=sample-store-a&from=2026-09-01&to=2026-09-28";

test("Multi-touch attribution shows each section and follows the model dimension", async ({ page }) => {
  await page.goto(PAGE);
  await expect(page.getByRole("heading", { name: "Multi-touch attribution", exact: true })).toBeVisible();
  // Credit leads; the coverage behind it has its own report.
  const headings = ["Credit by model: marketing channel", "Ad creatives", "Days to conversion"];
  await expect(page.locator("#report h2")).toHaveText(headings);
  // The order filters fold behind the same button as every report's, which says what is applied.
  await expect(page.getByRole("button", { name: /^Filters/ })).toHaveAccessibleName(/Renewals left out/);
  const breakdown = page.getByRole("navigation", { name: "Break down by" });
  await expect(breakdown.getByRole("link", { name: "Marketing channel" })).toHaveAttribute("aria-current", "true");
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
  await breakdown.getByRole("link", { name: "Campaign", exact: true }).click();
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
  for (const label of ["Orders tracked", "With a visit before purchase", "Creditable to a channel", "Order revenue"])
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
  const reasons = page.getByRole("table", { name: "Orders not creditable to a channel: worth checking" });
  await expect(reasons).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Orders not creditable to a channel: not credited by design" }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Attribution health report sections" })
    .getByRole("link", { name: "Why orders cannot be credited to a channel" })
    .click();
  await expect(page).toHaveURL(/#reasons$/);
  await expect(page.getByRole("table", { name: "Tags behind Tagged, but no channel rule matches" })).toBeVisible();
  await page.getByRole("button", { name: "Copy request" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Shopify / Web");
  const excluded = await reasons.getByRole("row").count();
  // Renewals are left out until included, from the note that counts them or from the filters.
  const left = page.getByText(/^[\d,]+ subscription renewals are left out\./);
  await left.getByRole("link", { name: "Include them" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("renewals") === "include");
  await expect(page.getByRole("button", { name: /^Filters/ })).toHaveAccessibleName(/Renewals included/);
  await expect(left).toHaveCount(0);
  expect(await reasons.getByRole("row").count()).toBe(excluded);
  await expect(page.getByRole("table", { name: "Online DTC ad spend by reporting level" })).toBeVisible();
  await expect(
    page.getByText(/spend is on ads, ad groups, campaigns or channels that received credit\.$/),
  ).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await reasons.getByRole("link", { name: "Tagged, but no channel rule matches" }).click();
  const examples = page.getByRole("table", { name: "Orders behind this reason" });
  await expect(examples.getByRole("columnheader", { name: /Visit example/ })).toBeVisible();
  await expect(examples.getByRole("columnheader", { name: /Order source \/ medium/ })).toBeVisible();
  // The three attribution reports share a sidebar group.
  const sidebar = page.locator('[data-slot="sidebar-content"]');
  for (const name of ["Multi-touch attribution", "Order journeys", "Attribution health"])
    await expect(sidebar.getByRole("link", { name, exact: true })).toBeVisible();
  const coverage = page.getByRole("table", { name: "Creditable orders by breakdown" });
  await coverage.getByRole("link", { name: "Landing page", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Credit by model: landing page", exact: true })).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("from") === "2026-09-01" && url.searchParams.get("renewals") === "include",
  );
});

test("keeps the selected orders between models, Compare and Health, including on a phone", async ({ page }) => {
  await page.goto(PAGE);
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByLabel("Purchase", { exact: true }).selectOption("repeat");
  await expect(page).toHaveURL(/purchase=repeat/);
  await page.getByLabel("Subscription", { exact: true }).selectOption("first");
  await expect(page).toHaveURL(/subscription=first/);
  await page.getByRole("button", { name: "Exclude all three" }).click();
  await expect(page.getByRole("button", { name: "Restore all three" })).toBeVisible();
  await page.getByRole("link", { name: "Compare order sources" }).click();
  await expect(page.getByRole("heading", { name: "Order source vs. journey last touch" })).toBeVisible();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/multi-touch-attribution") requests.push(request.url());
  });
  await page.getByRole("link", { name: /No journey credit/ }).click();
  await expect(page).toHaveURL(/group=uncredited/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Different channel" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "No journey credit" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Orders by comparison" })).toBeVisible();
  expect(requests).toEqual([]);
  // Changing the orders keeps the chosen group.
  await page.getByLabel("Subscription renewals", { exact: true }).selectOption("include");
  await expect(page).toHaveURL(/renewals=include/);
  await expect(page).toHaveURL(/group=uncredited/);
  await expectNoSeriousA11yViolations(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("navigation", { name: "Related reports" })
    .getByRole("link", { name: "Attribution health", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Attribution health", exact: true })).toBeVisible();
  const filters = page.getByRole("button", { name: /^Filters/ });
  await expect(filters).toHaveAccessibleName(/Purchase: Repeat order.*Subscription: First subscription/);
  await filters.click();
  await expect(page.getByLabel("Purchase", { exact: true })).toHaveValue("repeat");
  // Untagged orders are what Health explains, so it has no shortcut that leaves them all out.
  await expect(page.getByRole("button", { name: /all three/ })).toHaveCount(0);
  await page.getByLabel("(direct) / (none)", { exact: true }).selectOption("all");
  await expect(filters).not.toHaveAccessibleName(/Without \(direct\)/);
  await page.getByRole("link", { name: "Email or SMS, no creditable channel" }).click();
  await expect(page.getByText(/Review Email & SMS credit first/)).toBeVisible();
  await expect(page.getByRole("table", { name: "Orders behind this reason" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("lets a customer recover from an empty order search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(PAGE);
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("searchbox", { name: "Referral domain" }).fill("NoMatches.example");
  await page.getByRole("button", { name: "Apply text" }).click();
  await expect(page).toHaveURL(/referrer=NoMatches.example/);
  const context = page.locator("main [data-agent-page]");
  await expect(context).toHaveAttribute("data-agent-page", /Referral domain search/);
  await expect(context).not.toHaveAttribute("data-agent-page", /NoMatches/);
  await page.getByRole("link", { name: "Compare order sources" }).click();
  await expect(page.getByText("No valid Online DTC orders match these dates and filters.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Filters/ })).toHaveAccessibleName(
    /Referral domain: NoMatches.example/,
  );
  await page.getByRole("link", { name: "Reset order filters" }).click();
  await expect(page.getByRole("table", { name: "Orders by comparison" })).toBeVisible();
  await expect(page).not.toHaveURL(/referrer=/);
});
