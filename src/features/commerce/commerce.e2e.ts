import { copyReportLink } from "../../../e2e/helpers";
import { appConfig } from "@/app.config";
import { expect, test } from "@playwright/test";
test("subscription availability follows the selected store and survives reload", async ({ page }) => {
  await page.goto("/subscriptions?store=sample-store-a");
  await expect(page.getByRole("img", { name: "Active subscription trend chart" })).toBeVisible();
  await page
    .getByRole("group", { name: "Active subscription trend display" })
    .getByRole("button", { name: "View as table" })
    .click();
  await expect(page.getByRole("table", { name: "Active subscription trend" }).locator("tbody tr")).toHaveCount(28);
  await page.getByRole("button", { name: /^(Switch store|Store):/ }).click();
  await page.getByRole("dialog", { name: "Switch store" }).getByRole("button", { name: "Sample Store B" }).click();
  const needs = page
    .locator('[data-slot="sidebar-group"]')
    .filter({ has: page.getByText("Needs data", { exact: true }) });
  await expect(needs.getByRole("link", { name: "Subscriptions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Subscription data is missing" })).toBeVisible();
  await page.reload();
  await expect(needs.getByRole("link", { name: "Subscriptions" })).toBeVisible();
  const sources = page.getByRole("link", { name: "Connect a data source", exact: true });
  const workspace = "https://urchin.sourcemedium.com/app";
  await expect(sources).toHaveAttribute("href", workspace);
  await page.goto("/templates?store=sample-store-b");
  await expect(sources).toHaveCount(1);
  await expect(sources).toHaveAttribute("href", workspace);
});

test("missing fulfillment offers the store connector from the report and the gallery", async ({ page }) => {
  const connect = page.getByRole("link", { name: "Connect a data source", exact: true });
  const workspace = "https://urchin.sourcemedium.com/app";
  await page.goto("/fulfillment?store=sample-store-b");
  await expect(connect).toBeVisible();
  await expect(connect).toHaveAttribute("href", workspace);
  await expect(page.getByText(/no published Shopify fulfillment records/)).toBeVisible();
  await page.goto("/templates?store=sample-store-b");
  await expect(connect).toHaveAttribute("href", workspace);
  await page.goto("/fulfillment?store=sample-store-a");
  await expect(page.getByRole("table", { name: "Open orders awaiting fulfillment" })).toBeVisible();
  await expect(connect).toHaveCount(0);
});

test("every store report opens its missing state from the gallery and is grouped in navigation", async ({ page }) => {
  const reports = appConfig.nav.filter((item) => item.group !== "Reference" && item.scope !== "all-stores");
  const gallery = "/templates?store=sample-store-c";
  await page.goto(gallery);
  const needs = page.getByRole("region", { name: "Needs data", exact: true });
  const sidebar = page
    .locator('[data-slot="sidebar-group"]')
    .filter({ has: page.getByText("Needs data", { exact: true }) });
  await expect(needs.getByRole("listitem")).toHaveCount(reports.length);
  await expect(sidebar.getByRole("link")).toHaveCount(reports.length);
  await expect(
    page.getByRole("region", { name: "Reports", exact: true }).getByRole("link", { name: "All stores" }),
  ).toBeVisible();
  // One missing store connection: one action for the whole gallery, none repeated on the cards.
  const action = page.getByRole("link", { name: "Connect a data source", exact: true });
  await expect(action).toHaveCount(1);
  await expect(action).toHaveAttribute("href", "https://urchin.sourcemedium.com/app");
  await expect(needs.getByRole("link", { name: /^Connect / })).toHaveCount(0);
  for (const report of reports) {
    await test.step(report.label, async () => {
      const card = needs
        .getByRole("listitem")
        .filter({ has: page.getByRole("link", { name: report.label, exact: true }) });
      await expect(sidebar.getByRole("link", { name: report.label, exact: true })).toBeVisible();
      await card.getByRole("link", { name: report.label, exact: true }).click();
      await expect(page.getByRole("heading", { name: report.dataNeeded + " is missing" })).toBeVisible();
      await expect(action).toHaveAttribute("href", "https://urchin.sourcemedium.com/app");
      await page.goto(gallery);
    });
  }
});

test("all five commerce modules show charts for the populated store", async ({ page }) => {
  for (const [route, chart] of [
    ["subscriptions", "Active subscription trend"],
    ["inventory", "Available units by location"],
    ["customer-service", "Incoming tickets by day"],
    ["attribution", "Orders by channel or attribution status"],
    ["fulfillment", "Orders awaiting fulfillment by age"],
  ]) {
    await page.goto("/" + route + "?store=sample-store-a");
    await expect(page.getByRole("img", { name: chart + " chart" })).toBeVisible();
  }
});

test("current queues sit apart from the sections the dates filter", async ({ page }) => {
  for (const [route, current, period] of [
    ["fulfillment", "fulfillment", "shipping-speed"],
    ["customer-service", "customer-service", "ticket-arrivals"],
  ]) {
    await page.goto("/" + route + "?store=sample-store-a");
    const now = page.getByRole("heading", { name: "Right now", exact: true });
    const selected = page.getByRole("heading", { name: "Selected period", exact: true });
    await expect(page.getByText("The selected dates do not filter these sections.")).toBeVisible();
    const top = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())?.y ?? NaN;
    expect(await top(now)).toBeLessThan(await top(page.locator("#" + current)));
    expect(await top(page.locator("#" + current))).toBeLessThan(await top(selected));
    expect(await top(selected)).toBeLessThan(await top(page.locator("#" + period)));
  }
});

test("fulfillment queue can be paged and sorted by waiting time on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/fulfillment?store=sample-store-a");
  const queue = page.getByRole("table", { name: "Open orders awaiting fulfillment" });
  const first = queue.locator("tbody tr").first();
  const order = await first.locator("td").first().innerText();
  await expect(first).toContainText(/\d+d/);
  await page.locator("#fulfillment").getByRole("button", { name: "Next", exact: true }).click();
  await expect(first.locator("td").first()).not.toHaveText(order);
  await page
    .getByRole("combobox", { name: "Sort by column in Open orders awaiting fulfillment" })
    .selectOption({ label: "Waiting time (ascending)" });
  await expect(first.locator('td[data-mobile-label="Waiting time"]')).toHaveText(/^(Under 1h|\d+h)$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("research views show mixed coverage, completed cohorts and the full attribution denominator", async ({ page }) => {
  await page.goto("/subscriptions?store=sample-store-a");
  await expect(page.getByRole("table", { name: "Subscriber retention by signup month" })).toBeVisible();
  await expect(page.getByText("Passive endings", { exact: true }).first()).toBeVisible();
  await page.goto("/inventory?store=sample-store-b");
  await expect(page.getByRole("table", { name: "Which variants will run out first?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upcoming renewals against available stock" })).toBeVisible();
  await expect(page.locator("#renewal-stock").getByRole("link", { name: "Connect a data source" })).toHaveAttribute(
    "href",
    "https://urchin.sourcemedium.com/app",
  );
  await page.goto("/attribution?store=sample-store-a");
  await page
    .getByRole("group", { name: "Orders by channel or attribution status display" })
    .getByRole("button", { name: "View as table" })
    .click();
  await expect(page.getByRole("table", { name: "Orders by published primary attribution channel" })).toContainText(
    "No signals",
  );
});

test("purchase cohorts and endpoint selection survive a shared link", async ({ page }) => {
  await page.goto("/attribution?store=sample-store-a&from=2026-10-01&to=2026-10-28");
  const journey = page.locator("#journeys");
  const reads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/attribution" && ["fetch", "document"].includes(request.resourceType()))
      reads.push(request.url());
  });
  await journey.getByRole("link", { name: "All online" }).click();
  await expect(page).toHaveURL(/cohort=All(\+|%20)online/);
  await expect(journey.getByRole("link", { name: "All online" })).toHaveAttribute("aria-current", "true");
  await journey.getByRole("link", { name: "Affiliate", exact: true }).first().click();
  await expect(page).toHaveURL(/focus=affiliate/);
  await page.goBack();
  await expect(page).not.toHaveURL(/focus=/);
  await page.goForward();
  await expect(journey.getByRole("complementary").getByRole("heading", { name: "Affiliate" })).toBeVisible();
  expect(reads).toEqual([]);
  await page.reload();
  await expect(journey.getByRole("complementary").getByRole("heading", { name: "Affiliate" })).toBeVisible();
  await expect(journey.getByRole("link", { name: "All online" })).toHaveAttribute("aria-current", "true");
  reads.length = 0;
  await journey.getByRole("link", { name: "Repeat recurring" }).click();
  await expect(page).not.toHaveURL(/focus=/);
  await expect(journey.getByRole("link", { name: "Repeat recurring" })).toHaveAttribute("aria-current", "true");
  const assignments = journey.locator("#assignment-detail");
  await assignments.getByRole("link", { name: "Paid social", exact: true }).first().click();
  await expect(assignments.getByRole("heading", { name: "Paths for Paid social" })).toBeVisible();
  await expect(page).toHaveURL(/primary=paid_social/);
  expect(reads).toEqual([]);
  // The orders whose first and last channels differ are one selectable group, without a new query.
  await journey.getByRole("link", { name: /^Trace the [\d,]+ orders whose first and last channels differ$/ }).click();
  await expect(page).toHaveURL(/paths=changed/);
  await expect(page).not.toHaveURL(/primary=/);
  await expect(
    assignments.getByRole("heading", { name: "Paths where the first and last channels differ" }),
  ).toBeVisible();
  expect(reads).toEqual([]);
  await assignments.getByRole("link", { name: "View evidence" }).first().click();
  await expect(page.locator("#order-attribution-heading")).toBeVisible();
});

test("Order journeys keeps journeys, evidence and all-order coverage, and fits a phone", async ({ page }) => {
  await page.goto("/attribution?store=sample-store-a&from=2026-10-01&to=2026-10-28");
  await expect(page.getByRole("heading", { name: "Order journeys", exact: true, level: 1 })).toBeVisible();
  // The jump row is labeled and repeats each section title.
  const jump = page.getByRole("navigation", { name: "Order journeys report sections" });
  await expect(jump).toContainText("Jump to");
  const sections = ["Online purchase journeys", "All orders"];
  await expect(jump.getByRole("link")).toHaveText(sections);
  for (const name of sections) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  // Model credit and ad performance belong to Multi-touch attribution, which the Related row names with what it answers.
  for (const name of ["Published credit", "Creative performance by touch date"])
    await expect(page.getByRole("heading", { name })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Related reports" })).toContainText(
    "Multi-touch attribution model credit by channel, campaign or ad",
  );
  await expect(page.getByText("Online orders", { exact: true })).toBeVisible();
  // The section and its first card share the name All orders.
  await expect(page.locator('[data-agent-component="KpiCard"][data-agent-target="All orders"]')).toBeVisible();

  // On a phone the two journey tables stack as cards, so nothing is cut and the row's action is on screen.
  const PHONE = { width: 390, height: 844 };
  await page.setViewportSize(PHONE);
  await page.reload();
  await expect(page.getByRole("heading", { name: "All orders", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const evidence = page.locator("#assignment-detail").getByRole("link", { name: "View evidence" }).first();
  await evidence.scrollIntoViewIfNeeded();
  const box = await evidence.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= PHONE.width).toBe(true);
  // Headline cards sit two to a row.
  const cards = page.locator("#journeys [data-agent-component=KpiCard]");
  const [first, second] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
  expect(first && second && first.y === second.y && second.x > first.x).toBe(true);
});

test("local journey selections follow the report into Share, prompts and date presets", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/attribution?store=sample-store-a&from=2026-10-01&to=2026-10-28");
  const journey = page.locator("#journeys");
  await journey.getByRole("link", { name: "All online" }).click();
  await journey.getByRole("link", { name: "Affiliate", exact: true }).first().click();
  const dialog = await copyReportLink(page);
  await expect(dialog.getByText("Report link copied.", { exact: true })).toBeVisible();
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.searchParams.get("cohort")).toBe("All online");
  expect(copied.searchParams.get("focus")).toBe("affiliate");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Vibe code" }).click();
  const prompt = await page.getByRole("dialog").getByLabel("Prompt", { exact: true }).inputValue();
  expect(prompt).toContain('cohort="All online"');
  expect(prompt).toContain('focus="affiliate"');
  await page.keyboard.press("Escape");
  const preset = page.getByRole("link", { name: "Last 7 days" });
  await preset.click();
  await expect(preset).toHaveAttribute("aria-current", "true");
  await expect(journey.getByRole("link", { name: "All online" })).toHaveAttribute("aria-current", "true");
});

test("inventory explains the unit and the difference between unobserved stock and zero", async ({ page }) => {
  await page.goto("/inventory?store=sample-store-a");
  await expect(page.locator("#inventory-totals")).toContainText("one stock record at a source and location");
  await expect(page.locator("#inventory-totals")).toContainText("Latest observation");
  const risk = page.locator("#renewal-stock");
  // Unmatched demand comes before items with enough stock, on the first page.
  await expect(risk).toContainText("Unknown · variant unmatched");
  await risk
    .getByRole("link", { name: /SM-\d+/ })
    .first()
    .click();
  await expect(page).toHaveURL(/sku=SM-\d+.*#inventory/);
  await page.goto("/templates?store=sample-store-a");
  await expect(page.getByText("Required data available", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "About this data" })).toBeVisible();
});

test("each backlog age band labels the count available in its table", async ({ page }) => {
  await page.goto("/customer-service?store=sample-store-a");
  const section = page.locator("#service-age");
  const labels = section.locator(".recharts-label-list text");
  await expect(labels.first()).toBeVisible();
  const shown = await labels.allTextContents();
  await section.getByRole("button", { name: "View as table" }).click();
  expect(shown).toEqual(await section.locator("tbody tr td:last-child").allTextContents());
  await section.getByRole("link", { name: /Under 1 day/ }).click();
  await expect(page).toHaveURL(/age=under-1-day.*#customer-service/);
  await expect(page.locator("#customer-service").getByRole("combobox", { name: "Waiting" })).toHaveValue("under-1-day");
});

test("a partial week and the stock quantity stay readable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/subscriptions?store=sample-store-a&from=2026-11-03&to=2026-11-30");
  const movement = page.locator("#subscriber-movement");
  await expect(movement.getByText(/Partial weeks: .*Nov 30 \(1 day\)/)).toBeVisible();
  // Responsive ticks preserve both ends; the middle weeks that fit depend on the browser's font metrics.
  const chart = movement.getByRole("img", { name: "Subscriber movement chart" });
  await expect(chart.getByText("Nov 3", { exact: true })).toBeVisible();
  await expect(chart.getByText("Nov 30", { exact: true })).toBeVisible();
  const ticks = await chart.locator(".recharts-xAxis-tick-labels text").evaluateAll((labels) =>
    labels.map((label) => {
      const { left, right } = label.getBoundingClientRect();
      return { left, right };
    }),
  );
  expect(ticks.length).toBeGreaterThanOrEqual(2);
  for (let i = 1; i < ticks.length; i++) expect(ticks[i]?.left).toBeGreaterThanOrEqual(ticks[i - 1]?.right ?? 0);
  await movement.getByRole("button", { name: "View as table" }).click();
  await expect(movement.getByRole("table").locator("tbody tr").first()).toContainText("Nov 30, 2026");
  await page.goto("/inventory?store=sample-store-a");
  const stock = page.getByRole("table", { name: "Which variants will run out first?" });
  const units = stock.locator('tbody tr td[data-mobile-label="Available units"]').first();
  await expect(units).toBeVisible();
  expect(await units.evaluate((cell) => cell.getBoundingClientRect().right <= innerWidth)).toBe(true);
});

test("worklist filters narrow the whole open queue and clear back to it", async ({ page }) => {
  await page.goto("/customer-service?store=sample-store-a");
  const section = page.locator("#customer-service");
  const queue = section.getByRole("table", { name: "Current open tickets, oldest first" });
  await expect(queue).toBeVisible();
  await section.getByRole("combobox", { name: "Team" }).selectOption("__none__");
  await expect(page).toHaveURL(/team=__none__/);
  await expect(section.getByText(/^\d+ matching open tickets?\.$/)).toBeVisible();
  for (const team of await queue.locator('tbody td[data-mobile-label="Team"]').allTextContents())
    expect(team).toBe("Unassigned");
  await section.getByRole("searchbox", { name: "Find a ticket" }).fill("no such subject");
  await section.getByRole("button", { name: "Search" }).click();
  await expect(section.getByText("No open tickets match these filters.")).toBeVisible();
  // The filters stay in reach on an empty result.
  await expect(section.getByRole("combobox", { name: "Team" })).toBeVisible();
  await section.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).not.toHaveURL(/team=|q=/);
  await expect(queue).toBeVisible();
});

test("a SKU opens its stock at every location", async ({ page }) => {
  await page.goto("/inventory?store=sample-store-a");
  const section = page.locator("#inventory");
  const sku = section.getByRole("link", { name: /^SM-\d+$/ }).first();
  const name = await sku.innerText();
  await sku.click();
  await expect(section.getByText("Stock for SKU " + name + " at every location.")).toBeVisible();
  const skus = await section.locator('tbody td[data-mobile-label="SKU"]').allTextContents();
  expect(skus.length).toBeGreaterThan(1);
  expect(new Set(skus)).toEqual(new Set([name]));
  await section.getByRole("link", { name: "Show all SKUs" }).click();
  await expect(page).not.toHaveURL(/sku=/);
});

test("subscription sections are grouped by what they cover", async ({ page }) => {
  await page.goto("/subscriptions?store=sample-store-a");
  const top = async (selector: string) => (await page.locator(selector).boundingBox())?.y ?? NaN;
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });
  const position = async (name: string) => (await heading(name).boundingBox())?.y ?? NaN;
  expect(await position("Right now")).toBeLessThan(await top("#mrr-exposure"));
  expect(await top("#billing-queue")).toBeLessThan(await position("Selected period"));
  expect(await position("Selected period")).toBeLessThan(await top("#subscriptions"));
  expect(await top("#subscription-list")).toBeLessThan(await position("Signup cohorts"));
  expect(await position("Signup cohorts")).toBeLessThan(await top("#subscriber-cohorts"));
});
