import { choose, chooseMeasure, openDates, openDisclosure } from "../../../e2e/helpers";
import { copyReportLink, switchStore } from "../../../e2e/helpers";
import { expect, test } from "@playwright/test";
import { CHART_MEMORY_COOKIE, serializeChartMemory } from "../../lib/chart-memory";
import { COMPARISON_DASH } from "../../components/ui/line-swatch";

test("overview: mobile contributions sort exact currency values and signed changes numerically", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const contributions = page.locator('[data-agent-target="Summary revenue contributions"]');
  for (const [from, to, key, column] of [
    ["2026-10-22", "2026-11-18", "current", 2],
    ["2026-10-22", "2026-11-18", "previous", 3],
    ["2026-10-01", "2026-10-28", "change", 1],
  ] as const) {
    await page.goto(`/overview?store=sample-store-a&from=${from}&to=${to}&compare=previous`);
    await openDisclosure(page, "All channel values");
    const cells = contributions.locator(`tbody tr td:nth-child(${column + 1})`);
    const amounts = async () => (await cells.allTextContents()).map((value) => Number(value.replace(/[^0-9.-]/g, "")));
    await expect(cells.first()).toBeVisible();
    await expect(contributions.getByRole("columnheader")).toHaveCount(4);
    await expect(contributions.getByRole("columnheader", { name: "Net revenue", exact: true })).toHaveCount(1);
    await expect(contributions.getByRole("columnheader").getByRole("button")).toHaveCount(0);
    const ascending = (await amounts()).toSorted((a, b) => a - b);
    expect(new Set(ascending).size).toBeGreaterThan(1);
    for (const direction of ["+", "-"] as const) {
      await contributions.getByRole("combobox").selectOption(direction + key);
      await expect.poll(amounts).toEqual(direction === "+" ? ascending : ascending.toReversed());
    }
  }
});

test("overview: a phone shows the revenue movement and opens its channel trend with the same comparison", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/overview?store=sample-store-a&from=2026-10-22&to=2026-11-18&compare=previous&compare2=year");
  const headline = page.locator('[data-agent-target="Net revenue"]');
  await expect(headline.locator('[data-slot="kpi-delta"]').first()).toHaveText(/-\$13,788\.75.*vs previous 28 days/);
  await expect(headline.locator('[data-slot="kpi-delta"]').nth(1)).toContainText("vs same period last year");
  const channels = page.getByRole("region", { name: "Revenue change by channel" });
  await expect(channels).toContainText("vs previous 28 days");
  const first = channels.getByRole("listitem").first();
  await expect(first).toContainText("Online DTC");
  await expect(first).toContainText("-$11,589.75");
  await expect(channels.getByRole("listitem").nth(1)).toContainText("-$2,199.00");
  await expect(first).toBeInViewport({ ratio: 1 });
  await channels.getByRole("link", { name: "All channel values" }).click();
  await expect(page.getByRole("table", { name: "Summary revenue contributions" })).toBeVisible();
  const group = page.getByRole("group", { name: "Comparison shown in charts and tables" });
  await group.getByRole("button", { name: "Last year" }).click();
  await expect(channels).toContainText("vs same period last year");
  await channels.getByRole("link", { name: "Online DTC" }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.hash === "#performance-trends" &&
      url.searchParams.get("sales_channel") === "online_dtc" &&
      url.searchParams.get("from") === "2026-10-22" &&
      url.searchParams.get("to") === "2026-11-18" &&
      url.searchParams.get("store") === "sample-store-a" &&
      url.searchParams.get("baseline") === "b" &&
      url.searchParams.get("metric") === "revenue",
  );
  const trends = page.getByRole("region", { name: "Performance trends" });
  const channelHeading = trends.getByRole("heading", { name: "Online DTC" });
  await expect(channelHeading).toBeInViewport();
  await expect
    .poll(() =>
      channelHeading.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.left + 2, box.top + box.height / 2));
      }),
    )
    .toBe(true);
  await expect(trends.getByRole("img", { name: "Net revenue by day chart" })).toBeVisible();
  await expect(trends).toContainText("Last year");
  await page.goto("/overview?store=sample-store-b&from=2026-09-13&to=2026-09-19&compare=previous");
  await expect(headline.locator('[data-slot="kpi-delta"]').first()).toContainText("Changes hidden");
  await expect(channels).toHaveCount(0);
});

test("overview: All channel values opens its closed section in browsers that do not expand it for a fragment", async ({
  page,
}) => {
  await page.goto("/overview?store=sample-store-a&from=2026-10-22&to=2026-11-18&compare=previous");
  const link = page
    .getByRole("region", { name: "Revenue change by channel" })
    .getByRole("link", { name: "All channel values" });
  const table = page.getByRole("table", { name: "Summary revenue contributions" });
  // Chromium opens a closed <details> for a fragment itself; with the navigation cancelled, only the report can.
  await page.evaluate(() => window.addEventListener("click", (event) => event.preventDefault(), { capture: true }));
  await expect(async () => {
    await link.click();
    await expect(table).toBeVisible({ timeout: 1_000 });
  }).toPass();
  expect(new URL(page.url()).hash).toBe("");
});

test("overview: scoped channel links fit the phone and land below its header even on the same report", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const params = new URLSearchParams({
    store: "sample-store-a",
    from: "2026-10-22",
    to: "2026-11-18",
    compare: "previous",
    metric: "revenue",
    sales_channel: JSON.stringify(["online_dtc", "X".repeat(100)]),
  });
  await page.goto("/overview?" + params);
  const channels = page.getByRole("region", { name: "Revenue change by channel" });
  await expect(channels).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const link = channels.getByRole("link", { name: "Online DTC" });
  const href = await link.getAttribute("href");
  if (!href) throw new Error("Missing channel trend link");
  const url = new URL(href, page.url());
  url.hash = "";
  await page.goto(url.href);
  await link.click();
  const heading = page.locator("#performance-trends h2");
  await expect(heading).toBeInViewport();
  const clearsHeader = () =>
    heading.evaluate(
      (el) =>
        el.getBoundingClientRect().top >=
        (document.getElementById("report-top-bar")?.getBoundingClientRect().bottom ?? 0) - 1,
    );
  await expect.poll(clearsHeader).toBe(true);
  // A store picker can gain a second row after the browser follows the fragment.
  await page.locator("#report-top-bar").evaluate((bar) => {
    bar.style.minHeight = bar.getBoundingClientRect().height + 40 + "px";
  });
  await expect.poll(clearsHeader).toBe(true);
});

test("overview: cumulative trends and revenue highlights preserve scope and exact accessible values", async ({
  page,
}, testInfo) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&compare=previous");
  const totals = await page.locator('[data-slot="kpi-value"]').allTextContents();
  await choose(page, "Trend values", "cumulative");
  await expect(page).toHaveURL(/trend=cumulative/);
  expect(new URL(page.url()).searchParams.get("store")).toBe("sample-store-a");
  expect(new URL(page.url()).searchParams.get("compare")).toBe("previous");
  expect(await page.locator('[data-slot="kpi-value"]').allTextContents()).toEqual(totals);
  const card = page.locator('[data-slot="card"]', { hasText: "Net revenue to date" });
  await card.getByRole("button", { name: "View as table", exact: true }).click();
  const table = card.getByRole("table", { name: "Net revenue to date", exact: true });
  await expect(table).toBeVisible();
  const last = table.getByRole("row").last();
  await expect(last).toContainText(totals[0] ?? "missing revenue");
  await expect(page.getByRole("table", { name: "Largest daily revenue changes", exact: true })).toBeVisible();
  await card.getByRole("button", { name: "View as chart", exact: true }).click();
  await expect(page.getByRole("img", { name: "Net revenue to date chart", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("foundation-overview.png"), fullPage: true });
  await page.reload();
  await expect(page.getByLabel("Trend values", { exact: true })).toHaveValue("cumulative");
  await choose(page, "Compare with", "off");
  await expect(page.getByRole("table", { name: "Largest daily revenue changes", exact: true })).toHaveCount(0);
});
test("overview: revenue detail is opt-in and preserves signed deductions and comparisons", async ({ page }) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-28&compare=previous");
  const revenue = page.getByRole("table", { name: "Revenue and deductions", exact: true });
  await expect(revenue).toBeHidden();
  await expect(page.getByRole("region", { name: "Acquisition economics", exact: true })).toHaveCount(0);
  await page
    .locator("summary")
    .filter({ hasText: /^Revenue and deductions$/ })
    .click();
  await expect(revenue).toBeVisible();
  await expect(revenue.getByRole("row", { name: /Discounts/ })).toContainText("-");
  await expect(revenue.getByRole("columnheader", { name: "Change vs comparison", exact: true })).toBeVisible();
  await page
    .locator("summary")
    .filter({ hasText: /^Revenue and deductions$/ })
    .click();
  await expect(revenue).toBeHidden();
  await choose(page, "Sales channel", "online_dtc");
  await expect(page).toHaveURL(/sales_channel=online_dtc/);
  await expect(page.getByRole("region", { name: "Acquisition economics", exact: true })).toHaveCount(0);
});
import { appConfig } from "@/app.config";
import { expectNoSeriousA11yViolations, expectTextContained, watchConsole } from "../../../e2e/helpers";

test("overview: full money values and comparison text stay inside their cards", async ({ page }) => {
  await page.goto("/overview");
  await expect(page.locator('[data-slot="kpi-value"]:visible')).toHaveCount(4);
  // Exercise the layout with a valid large NUMERIC display, independently of the sample's small totals.
  await page
    .locator('[data-slot="kpi-value"]')
    .first()
    .evaluate((node) => {
      node.textContent = "$12,345,678,901,234,567,890.12";
    });
  await page
    .locator('[data-slot="kpi-comparison"]')
    .first()
    .evaluate((node) => {
      // The change is the row's first span; its label follows.
      const display = node.querySelector("li span");
      if (!display) throw new Error("Missing change text");
      display.textContent = "+$1,234,567,890,123,456.78 (+123.45%)";
    });
  for (const width of [320, 640, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectTextContained(page.locator('[data-slot="kpi-value"]:visible, [data-slot="kpi-comparison"]:visible'));
  }
  await expect(page.locator('[data-slot="kpi-value"]').first()).toHaveText("$12,345,678,901,234,567,890.12");
});

test("overview: a revenue driver amount never breaks across lines", async ({ page }) => {
  // At laptop width the column is narrow enough that a number once broke mid-digit and read as two.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-28");
  const amounts = page.getByRole("region", { name: "Revenue drivers" }).locator("dd > span:last-child");
  await expect(amounts).toHaveCount(3);
  for (const amount of await amounts.all()) {
    const lines = await amount.evaluate((node) => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight));
    expect(lines).toBeLessThan(1.5);
  }
});

test("overview: a chart tooltip separates its label and formatted money", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/overview");
  const chart = page.getByRole("img", { name: "Net revenue by day chart", exact: true });
  await expect(chart.locator(".recharts-line-curve").first()).toBeVisible();
  await chart.locator(".recharts-surface").hover({ position: { x: 150, y: 100 } });
  const tooltip = chart.locator('[data-slot="chart-tooltip"]:visible');
  await expect(tooltip).toBeVisible();
  const value = tooltip.locator('[data-slot="chart-tooltip-value"]').first();
  await expect(value).toHaveText(/\d[\d,]*\.\d{2}/);
  const labelBounds = await tooltip.getByText("Net revenue", { exact: true }).boundingBox();
  const valueBounds = await value.boundingBox();
  if (!labelBounds || !valueBounds) throw new Error("Missing tooltip content");
  expect(valueBounds.x - labelBounds.x - labelBounds.width).toBeGreaterThanOrEqual(8);
  await expectTextContained(tooltip);
});

test("overview: period and year comparisons survive links, navigation, and refresh", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07");
  const comparison = page.locator('details[aria-label="Comparison periods"]');
  await expect(comparison).toContainText("Aug 25, 2026 – Aug 31, 2026");
  await expect(page.locator('[data-slot="kpi-comparison"]:visible')).toHaveCount(4);
  await choose(page, "Compare with", "year");
  await expect(page).toHaveURL(/compare=year/);
  await copyReportLink(page);
  await expect(page.getByText("Report link copied.", { exact: true })).toBeVisible();
  expect(new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get("compare")).toBe("year");
  await expect(comparison).toContainText("Sep 1, 2025 – Sep 7, 2025");
  await page.reload();
  await expect(page.getByLabel("Compare with")).toHaveValue("year");
  await copyReportLink(page);
  await expect(page.getByText("Report link copied.", { exact: true })).toBeVisible();
  expect(new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get("compare")).toBe("year");
  const refresh = page.getByRole("button", { name: "Refresh data", exact: true });
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(page.getByLabel("Compare with")).toHaveValue("year");
  const preset = page.getByRole("link", { name: "Last 7 days" });
  const presetHref = await preset.getAttribute("href");
  if (!presetHref) throw new Error("Missing date preset link");
  await preset.click();
  await expect(page).toHaveURL(presetHref);
  const other = appConfig.nav.find((item) => item.href !== "/overview" && "comparisons" in item && item.comparisons);
  if (other) {
    // An empty channel is not a material filter and needs no transition disclosure.
    await page.getByRole("link", { name: other.label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${other.href}\\?`));
    expect(new URL(page.url()).searchParams.get("compare")).toBe("year");
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page).toHaveURL(/\/overview\?/);
  }
  await expect(page.getByLabel("Compare with")).toHaveValue("year");
  await choose(page, "Compare with", "off");
  await expect(page).toHaveURL(/compare=off/);
  await expect(comparison).toHaveCount(0);
  await expect(page.locator('[data-slot="kpi-comparison"]:visible')).toHaveCount(0);
});

test("overview: calendar YoY explains different day counts across leap years", async ({ page }) => {
  await page.goto("/overview?from=2025-02-28&to=2025-03-01&compare=year");
  const comparison = page.locator('details[aria-label="Comparison periods"]');
  await expect(comparison).toContainText("Feb 28, 2024 – Mar 1, 2024 (same period last year, 3 days, calendar dates)");
  await expect(comparison).toContainText("2 selected days vs 3 days (same period last year)");
  await expect(comparison).toContainText("Last year compares calendar dates, not matched weekdays");
  // A calendar-aligned comparison allows the different day counts: the changes still show.
  await expect(
    page
      .getByRole("region", { name: "Period totals" })
      .locator('[data-slot="kpi-delta"]', { hasText: "Changes hidden" }),
  ).toHaveCount(0);
});

test("overview: metric definitions open and close by keyboard", async ({ page }) => {
  await page.goto("/overview");
  const definition = page
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: "Marketing efficiency (MER)" }) });
  await expect(definition.locator("summary")).toBeVisible();
  await definition.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(definition.getByText(/Net revenue divided by ad spend/)).toBeVisible();
  await expect(page).toHaveTitle(/Overview/);
  await expectNoSeriousA11yViolations(page);
  await page.keyboard.press("Enter");
  await expect(definition.getByText(/Net revenue divided by ad spend/)).toBeHidden();
});

test("overview: a chart opens as an accessible table", async ({ page }) => {
  await page.goto("/overview");
  await chooseMeasure(page, "Net revenue", "Orders");
  const card = page.locator('[data-slot="card"]', { hasText: "Orders by day" });
  await card.getByRole("button", { name: "View as table" }).click();
  await expect(card.getByRole("table", { name: "Orders by day" })).toBeVisible();
  await expect(card.getByRole("columnheader", { name: "Orders" })).toBeVisible();
});

test("overview: the trend exposes daily values and purchase measures follow filters and comparisons", async ({
  page,
}) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&compare=previous&grain=week");
  const trends = page.getByRole("region", { name: "Performance trends", exact: true });
  await choose(page, "Trend values", "cumulative");
  await expect(trends.getByRole("img", { name: "Net revenue to date chart" })).toBeVisible();
  await page.getByRole("button", { name: "Last year", exact: true }).click();
  await chooseMeasure(page, "Net revenue", "Orders");
  await page.getByRole("button", { name: "Show all trends" }).click();
  await trends.getByRole("link", { name: "Open daily business summary", exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.hash === "#summary-heading" &&
      url.searchParams.get("grain") === "day" &&
      url.searchParams.get("baseline") === "b" &&
      url.searchParams.get("trend") === "cumulative" &&
      url.searchParams.get("metric") === "orders" &&
      url.searchParams.get("show_trends") === "all",
  );
  await expect(page.locator("#summary-heading")).toBeInViewport();
  const daily = page.getByRole("table", { name: "Business summary", exact: true });
  await expect(daily).toBeVisible();
  await expect(daily.getByRole("row")).toHaveCount(9);
  await expect(daily.getByRole("cell", { name: "Sep 1, 2026", exact: true })).toBeVisible();
  await expect(daily.getByRole("columnheader", { name: "Revenue / order", exact: true })).toBeVisible();
  await page.getByText("More metrics", { exact: true }).click();
  const purchases = page.getByRole("table", { name: "New vs repeat purchases", exact: true });
  await expect(purchases.getByRole("columnheader", { name: "Revenue change", exact: true })).toBeVisible();
  const first = purchases.getByRole("row").filter({ hasText: "New-customer orders" });
  const revenueText = await first.getByRole("cell").nth(1).innerText();
  // selectOption sets the value programmatically, even while inert blocks real pointer/keyboard input.
  await expect(page.getByLabel("Sales channel", { exact: true })).not.toHaveAttribute("inert");
  await choose(page, "Sales channel", "amazon");
  await expect(page).toHaveURL(/sales_channel=amazon/);
  await openDisclosure(page, "More metrics");
  await expect(first.getByRole("cell").nth(1)).not.toHaveText(revenueText);
  await choose(page, "Compare with", "off");
  await expect(purchases.getByRole("columnheader", { name: "Revenue change", exact: true })).toHaveCount(0);
  await expect(trends.getByRole("img", { name: "Net revenue to date chart" })).toBeVisible();
  await expect(page).toHaveTitle(/Overview/);
  await expectNoSeriousA11yViolations(page);
});

test("overview: chart labels and lines remain readable in both themes", async ({ page }) => {
  await page.goto("/overview");
  const chart = page.getByRole("img", { name: "Net revenue by day chart", exact: true });
  await expect(chart.locator(".recharts-line-curve").first()).toBeVisible();
  for (const theme of ["light", "dark"]) {
    await page.getByRole("button", { name: /^Appearance:/ }).click();
    await page.getByRole("menuitemradio", { name: theme === "light" ? "Light" : "Dark", exact: true }).click();
    const contrast = await chart.evaluate((element) => {
      function luminance(color: string) {
        const [r, g, b] = (color.match(/[\d.]+/g) ?? []).map((channel) => {
          const value = Number(channel) / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        if (r === undefined || g === undefined || b === undefined) throw new Error(`Expected RGB: ${color}`);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const card = element.closest('[data-slot="card"]');
      if (!card) throw new Error("The chart must have a card background");
      const background = luminance(getComputedStyle(card).backgroundColor);
      function ratio(color: string) {
        const foreground = luminance(color);
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      }
      return {
        labels: [...element.querySelectorAll("text")].map((label) => ratio(getComputedStyle(label).fill)),
        lines: [...element.querySelectorAll(".recharts-line-curve")].map((line) =>
          ratio(getComputedStyle(line).stroke),
        ),
      };
    });
    expect(contrast.labels.length).toBeGreaterThan(0);
    for (const ratio of contrast.labels) expect(ratio, `${theme} chart label`).toBeGreaterThanOrEqual(4.5);
    for (const ratio of contrast.lines) expect(ratio, `${theme} chart line`).toBeGreaterThanOrEqual(3);
  }
});

test("unknown stores remain unselected until the viewer chooses a valid store", async ({ page }) => {
  await page.goto("/overview?store=unknown-store");
  await expect(page.getByText("This store is not in the store list")).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toHaveAttribute(
    "data-store-id",
    "unknown-store",
  );
  await expect(page.locator('[data-slot="kpi-value"]')).toHaveCount(0);
  // Without a listed store there is no time zone, so no date to offer ranges from.
  await expect(page.getByRole("link", { name: "Last 7 days" })).toHaveCount(0);
  await expect(page.getByRole("form", { name: "Report filters" })).toBeHidden();
  await expect(page).toHaveURL(/store=unknown-store/);
  await expect(page.getByText("This store is not in the store list")).toBeVisible();
  await switchStore(page, "sample-store-b");
  await expect(page).toHaveURL(/store=sample-store-b/);
  await expect(page.getByText("This store is not in the store list")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Last 7 days" })).toHaveAttribute("href", /store=sample-store-b/);
  await expect(page.getByText("Dates are calendar dates in the store's time zone, America/Los_Angeles.")).toBeVisible();
  // Load times are in the store's zone too, and say which.
  await expect(page.locator('[data-slot="data-loaded-at"]').first()).toHaveText(/ P[DS]T$/);
});

test("overview: comparison dates and the dashed baseline survive the table toggle", async ({ page }) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-02&to=2026-09-08&compare=previous");
  const card = page.locator('[data-slot="card"]', { hasText: "Net revenue by day" });
  await expect(card.locator(`.recharts-line-curve[stroke-dasharray="${COMPARISON_DASH}"]`)).toBeVisible();
  await card.getByRole("button", { name: "View as table" }).click();
  await expect(card.getByRole("columnheader", { name: "Previous 7 days", exact: true })).toBeVisible();
  await expect(card.getByRole("cell").filter({ hasText: "Aug 26, 2026" })).toBeVisible();
  await choose(page, "Compare with", "off");
  await expect(page).toHaveURL(/compare=off/);
  await expect(card.locator(`.recharts-line-curve[stroke-dasharray="${COMPARISON_DASH}"]`)).toHaveCount(0);
});

test("overview: channel and grain filter the summary and raw export together", async ({ page, request }) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-02&to=2026-09-08&compare=year");
  await choose(page, "Sales channel", "amazon");
  await expect(page).toHaveURL(/sales_channel=amazon/);
  await page.getByText("Daily summary and downloads", { exact: true }).click();
  await choose(page, "Summary rows", "week");
  await expect(page).toHaveURL(/grain=week/);
  expect(new URL(page.url()).searchParams.get("compare")).toBe("year");
  await openDisclosure(page, "Daily summary and downloads");
  const table = page.getByRole("table", { name: "Business summary", exact: true });
  await expect(table.getByRole("cell", { name: "Sep 2, 2026 – Sep 6, 2026", exact: true })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "Selected period total" })).toBeVisible();
  const href = await page.getByRole("link", { name: "Download CSV" }).getAttribute("href");
  if (!href) throw new Error("Missing summary download");
  await openDates(page);
  await page.getByLabel("From", { exact: true }).fill("2020-01-01");
  const response = await request.get(href);
  expect(response.status()).toBe(200);
  const lines = (await response.text()).trimEnd().split("\r\n");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain('"row_type","period_from","period_to","net_revenue"');
  expect(lines[1]).toContain('"amazon","week","period","2026-09-02","2026-09-06"');
  expect(lines[3]).toContain('"amazon","week","total","2026-09-02","2026-09-08"');
  await expect(page).toHaveTitle(/Overview/);
  await expectNoSeriousA11yViolations(page);
});

test("overview: an unknown channel stays explicit and can be reset", async ({ page }) => {
  await page.goto("/overview?store=sample-store-a&sales_channel=unknown");
  await expect(page.getByText("No rows match this store, sales channel, and date range.")).toBeVisible();
  await expect(page.getByLabel("Sales channel", { exact: true })).toHaveValue("unknown");
  await choose(page, "Sales channel", "");
  await page.getByText("Daily summary and downloads", { exact: true }).click();
  await expect(page.getByRole("table", { name: "Business summary", exact: true })).toBeVisible();
});

test("overview: a channel applies by itself while a date draft waits, and invalid ranges never silently change", async ({
  page,
}) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-09&to=2026-09-28");
  await openDates(page);
  await page.getByLabel("From", { exact: true }).fill("2026-09-30");
  await choose(page, "Sales channel", "amazon");
  // The channel applies alone: the invalid date draft neither travels with it nor blocks it.
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("from") === "2026-09-09" && url.searchParams.get("sales_channel") === "amazon",
  );
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  // Sidebar links carry the applied channel to reports that share its population, and not to others.
  const sidebar = page.locator('[data-sidebar="sidebar"]');
  await expect(sidebar.getByRole("link", { name: "Products", exact: true })).toHaveAttribute(
    "href",
    /sales_channel=amazon/,
  );
  await expect(sidebar.getByRole("link", { name: "Paid marketing", exact: true })).not.toHaveAttribute(
    "href",
    /sales_channel/,
  );
  await openDates(page);
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-09-30");
  await page.getByRole("form", { name: "Report filters" }).getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("start date must be on or before");
  await expect(page).toHaveURL(/from=2026-09-09/);
  await expect(page.getByLabel("From", { exact: true })).toBeFocused();
  // An explicit All carries too, so the next report does not fall back to its own default channels.
  await choose(page, "Sales channel", "");
  await expect(page).toHaveURL((url) => url.searchParams.get("sales_channel") === "");
  await expect(sidebar.getByRole("link", { name: "Products", exact: true })).toHaveAttribute(
    "href",
    /sales_channel=(&|$)/,
  );
  await page.getByLabel("From", { exact: true }).fill("2025-01-01");
  await page.getByRole("form", { name: "Report filters" }).getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("366 days or fewer");
  for (const dates of ["from=2026-09-30&to=2026-09-01", "from=2025-01-01&to=2026-09-30", "from=bad&to=bad"]) {
    await page.goto(`/overview?store=sample-store-a&${dates}`);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Check the date range");
    await expect(page.locator('[data-slot="kpi-value"]')).toHaveCount(0);
  }
  await page.getByRole("form", { name: "Report filters" }).getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(page.locator('[data-slot="kpi-value"]')).toHaveCount(6);
});

test("overview: the first KPI and full-width chart notes are readable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/overview");
  await expect(page.locator('[data-slot="kpi-value"]').first()).toBeVisible();
  const answer = page.locator('[data-slot="kpi-value"]').first();
  const bounds = await answer.boundingBox();
  expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThan(844);
  await page.goto("/products");
  await openDisclosure(page, "Compare leaders on a chart");
  const card = page.locator('[data-slot="card"]', { hasText: "Net revenue by product" });
  const description = await card.locator('[data-slot="card-description"]:visible').boundingBox();
  const header = await card.locator('[data-slot="card-header"]:visible').boundingBox();
  expect(description?.width).toBeGreaterThan((header?.width ?? 0) * 0.7);
});

test("overview: the agent prompt identifies a KPI and an invalid date state", async ({ page }) => {
  await page.goto("/overview");
  await page.locator('[data-agent-target="Net revenue"]').waitFor();
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Target", { exact: true }).selectOption({ label: "Net revenue (KPI)" });
  await expect(dialog.getByLabel("Prompt", { exact: true })).toHaveValue(/Component: "KpiCard"/);
  await page.keyboard.press("Escape");
  await page.goto("/overview?from=invalid&to=invalid");
  await page.getByRole("button", { name: "Vibe code" }).click();
  const prompt = await page.getByRole("dialog").getByLabel("Prompt", { exact: true }).inputValue();
  expect(prompt).toContain("Report not loaded: Choose a valid start and end date.");
  expect(prompt).not.toContain("from=");
  expect(prompt).not.toContain("to=");
});

test("overview: hides period changes only when the selected period's last days have no rows", async ({ page }) => {
  // Sample store B has no rows on 3, 11, 13 and 19 September.
  await page.goto("/overview?store=sample-store-b&from=2026-09-13&to=2026-09-19&compare=previous");
  const totals = page.getByRole("region", { name: "Period totals" });
  // The selected period's missing last day hides both baselines for the same reason, so it is said once.
  await expect(page.locator("[data-comparison-issue]")).toHaveCount(1);
  await expect(page.locator("[data-comparison-issue]")).toHaveText(
    /^Changes are hidden because the selected period has no rows for its last 1 day, while the comparison has rows through its end/,
  );
  await expect(totals.locator('[data-slot="kpi-value"]').first()).toBeVisible();
  // Each card says so in one row instead of showing a change; the caption above gives the reason.
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "Changes hidden" })).toHaveCount(4);
  await expect(totals.locator('[data-slot="kpi-delta"]')).toHaveCount(4);
  // Per-day lines align date by date, so the dashed comparison still shows.
  const card = page.locator('[data-slot="card"]', { hasText: "Net revenue by day" });
  await expect(card.locator(`.recharts-line-curve[stroke-dasharray="${COMPARISON_DASH}"]`)).toBeVisible();

  // A gap before the end is not a day still loading: changes show, with the caution note.
  await page.goto("/overview?store=sample-store-b&from=2026-09-01&to=2026-09-07&compare=previous");
  await expect(page.locator("[data-comparison-issue]")).toHaveCount(0);
  await expect(page.getByText("Some dates have no rows.", { exact: false })).toBeVisible();
  await expect(totals.locator('[data-slot="kpi-comparison"]')).toHaveCount(4);
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "Changes hidden" })).toHaveCount(0);
});

test("overview: every headline shows two comparison rows, and the overlay switch changes the chart", async ({
  page,
}) => {
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07");
  const totals = page.getByRole("region", { name: "Period totals" });
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "vs previous 7 days" })).toHaveCount(4);
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "vs same period last year" })).toHaveCount(4);
  await expect(page.getByLabel("Second comparison")).toHaveValue("year");
  const caption = page.locator('details[aria-label="Comparison periods"]');
  await expect(caption).toContainText("Aug 25, 2026 – Aug 31, 2026 (previous 7 days, 7 days)");
  await expect(caption).toContainText("Sep 1, 2025 – Sep 7, 2025 (same period last year, 7 days, calendar dates)");
  const card = page.locator('[data-slot="card"]', { hasText: "Net revenue by day" });
  await expect(card).toContainText("Previous 7 days");
  const group = page.getByRole("group", { name: "Comparison shown in charts and tables" });
  await group.getByRole("button", { name: "Last year" }).click();
  await expect(page).toHaveURL(/baseline=b/);
  await expect(card).toContainText("Last year");
  // The second slot is a duplicate of the first: cards show it once and the comparison dates say why.
  await choose(page, "Second comparison", "previous");
  await expect(caption).toContainText("This matches the first comparison");
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "vs previous 7 days" })).toHaveCount(4);
  await expect(group).toBeHidden();
});

test("overview: the report form stays in place when the first filter applies", async ({ page }) => {
  // The first visit names no store; the filter adds one. Replacing the form then would drop a choice made meanwhile.
  await page.goto("/overview");
  // selectOption can change an inert select before hydration. This assertion
  // covers client navigation, so wait for the form and its streamed control.
  await expect(page.getByLabel("Compare with", { exact: true })).not.toHaveAttribute("inert");
  await openDisclosure(page, "Daily summary and downloads");
  const summaryRows = page.getByLabel("Summary rows", { exact: true });
  await expect(summaryRows).not.toHaveAttribute("inert");
  const form = await page.locator("#report-filters").elementHandle();
  await summaryRows.selectOption("week");
  await expect(page).toHaveURL(/store=sample-store-a.*grain=week|grain=week.*store=sample-store-a/);
  expect(await form?.evaluate((node) => node.isConnected)).toBe(true);
});

test("overview: a new range gets its own second comparison unless one was chosen", async ({ page }) => {
  await page.goto("/overview?store=sample-store-a");
  const totals = page.getByRole("region", { name: "Period totals" });
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "vs same period last year" })).toHaveCount(4);
  await page.getByRole("button", { name: /^Change dates/ }).click();
  await page.getByRole("link", { name: "Yesterday", exact: true }).click();
  await expect(page).toHaveURL(/range=yesterday/);
  await expect(page).not.toHaveURL(/compare2=/);
  // A single day's date last year is usually another weekday, so its default matches weekdays.
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "vs same weekday last year" })).toHaveCount(4);
  await choose(page, "Second comparison", "year");
  await expect(page).toHaveURL(/compare2=year/);
  await expect(totals.locator('[data-slot="kpi-delta"]', { hasText: "vs same date last year" })).toHaveCount(4);
});

test("overview: baseline overlays follow chart history, copied links and applied filters", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07");
  const group = page.getByRole("group", { name: "Comparison shown in charts and tables" });
  const previous = group.getByRole("button", { name: "Previous 7 days", exact: true });
  const year = group.getByRole("button", { name: "Last year", exact: true });
  await expect(year).not.toHaveAttribute("inert");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (["fetch", "xhr", "document"].includes(request.resourceType())) requests.push(request.url());
  });
  await year.click();
  await chooseMeasure(page, "Net revenue", "Orders");
  await previous.click();
  await page.goBack();
  await expect(year).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-slot="card"]', { hasText: "Net revenue by day" })).toContainText("Last year");
  await page.goForward();
  await expect(previous).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-slot="card"]', { hasText: "Orders by day" })).toContainText("Previous 7 days");
  expect(requests).toEqual([]);
  await year.click();
  await copyReportLink(page);
  await expect(page.getByText("Report link copied.", { exact: true })).toBeVisible();
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(shared).searchParams.get("baseline")).toBe("b");
  await page.goto(shared);
  await expect(year).toHaveAttribute("aria-pressed", "true");
  await choose(page, "Sales channel", "amazon");
  await expect(year).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("baseline") === "b" && url.searchParams.get("sales_channel") === "amazon",
  );
});

test("overview: Vibe code picks an element without activating it and supports keyboard selection and cancellation", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto("/overview");
  const chart = page.locator('main [data-agent-component="ChartCard"]').first();
  await expect(chart).toBeVisible();
  const chartLabel = await chart.getAttribute("data-agent-target");
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog", { name: "Vibe code" });
  await dialog.getByLabel("Your request").fill("Make this easier to read.");
  await dialog.getByRole("button", { name: "Pick an element" }).click();
  await expect(dialog).toBeHidden();
  const banner = page.getByRole("region", { name: "Pick a report element" });
  await expect(banner).toBeVisible();
  await chart.getByRole("button", { name: "View as table" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Prompt")).toContainText(`Target: "${chartLabel} (Chart) · View as table"`);
  await expect(dialog.getByLabel("Your request")).toHaveValue("Make this easier to read.");
  await expect(dialog.getByLabel("Your request")).toBeFocused();
  await expect(chart.getByRole("button", { name: "View as chart", includeHidden: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dialog.getByRole("button", { name: "Pick an element" }).click();
  await expect(banner.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: /^Select .+/ })).toBeFocused();
  const focusedTarget = (await page.getByRole("button", { name: /^Select .+/ }).getAttribute("aria-label")) ?? "";
  await page.mouse.move(1, 1);
  await expect(page.getByRole("button", { name: focusedTarget })).toBeFocused();
  await expect(page.getByRole("button", { name: focusedTarget })).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  const prompt = await dialog.getByLabel("Prompt").inputValue();
  expect(prompt).toContain(`Target: ${JSON.stringify(focusedTarget.replace(/^Select /, ""))}`);
  await dialog.getByRole("button", { name: "Pick an element" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog.getByLabel("Prompt")).toHaveValue(prompt);
  await expect(dialog.getByLabel("Your request")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Vibe code" })).toBeFocused();
  expect(problems).toEqual([]);
});

test("overview: Show all trends waits for its handlers when scripts load slowly", async ({ page }) => {
  let release: () => void = () => undefined;
  const scripts = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/_next/static/**/*.js", async (route) => {
    await scripts;
    await route.continue();
  });
  const showAll = page.getByRole("button", { name: "Show all trends", exact: true, includeHidden: true });
  try {
    await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&compare=off", {
      waitUntil: "commit",
    });
    await expect(showAll).toHaveAttribute("inert");
  } finally {
    release();
  }
  await expect(showAll).not.toHaveAttribute("inert");
  await showAll.click();
  await expect(page.getByRole("button", { name: "View as table", exact: true })).toHaveCount(6);
  await expect(page).toHaveURL((url) => url.searchParams.get("show_trends") === "all");
});

test("overview changes loaded series without a server request and restores it on back and refresh", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&compare=off");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (["fetch", "xhr", "document"].includes(request.resourceType())) requests.push(request.url());
  });
  await chooseMeasure(page, "Net revenue", "Orders");
  await expect(page.getByRole("img", { name: "Orders by day chart", exact: true })).toBeVisible();
  await chooseMeasure(page, "Orders", "Ad spend");
  await expect(page.getByRole("img", { name: "Ad spend by day chart", exact: true })).toBeVisible();
  expect(requests).toEqual([]);
  await copyReportLink(page);
  await expect(page.getByText("Report link copied.", { exact: true })).toBeVisible();
  const shared = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(shared.searchParams.get("metric")).toBe("spend");
  expect(shared.searchParams.get("store")).toBe("sample-store-a");
  expect(shared.searchParams.get("from")).toBe("2026-09-01");
  expect(shared.searchParams.get("compare")).toBe("off");
  await page.goBack();
  await expect(page.getByRole("img", { name: "Orders by day chart", exact: true })).toBeVisible();
  // The link's measure wins over the one this browser remembered last (Ad spend).
  await page.reload();
  await expect(page.getByRole("img", { name: "Orders by day chart", exact: true })).toBeVisible();
  // The first entry was named on load, so Back returns to the default rather than the remembered measure.
  await page.goBack();
  await expect(page.getByRole("img", { name: "Net revenue by day chart", exact: true })).toBeVisible();
  const showAll = page.getByRole("button", { name: "Show all trends", exact: true });
  await showAll.click();
  await expect(page.getByRole("button", { name: "View as table", exact: true })).toHaveCount(6);
  await page.getByRole("button", { name: "Show selected trend", exact: true }).click();
  await expect(page.getByRole("img", { name: "Net revenue by day chart", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "View as table", exact: true })).toHaveCount(1);
  await expect(page).toHaveURL((url) => !url.searchParams.has("show_trends"));
});

test("overview: all trends shares and submits the untouched default measure", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&compare=off");
  await expect(page.getByRole("button", { name: "Measure: Net revenue", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show all trends", exact: true }).click();
  await expect(page.getByRole("button", { name: "View as table", exact: true })).toHaveCount(6);
  await copyReportLink(page);
  await expect(page.getByText("Report link copied.", { exact: true })).toBeVisible();
  const shared = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(shared.searchParams.getAll("metric")).toEqual(["revenue"]);
  expect(shared.searchParams.get("show_trends")).toBe("all");
  await choose(page, "Trend values", "cumulative");
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("metric") === "revenue" && url.searchParams.get("show_trends") === "all",
  );

  // A recipient's remembered choice must not change the link's selected trend.
  const recipient = await browser.newContext();
  try {
    await recipient.addCookies([
      { name: CHART_MEMORY_COOKIE, value: serializeChartMemory({ "/overview:metric": "orders" }), url: shared.origin },
    ]);
    const received = await recipient.newPage();
    await received.goto(shared.href);
    await received.getByRole("button", { name: "Show selected trend", exact: true }).click();
    await expect(received.getByRole("img", { name: "Net revenue by day chart", exact: true })).toBeVisible();
  } finally {
    await recipient.close();
  }
});

test("sidebar links carry shared store and dates, start the next report fresh, and back restores the investigation", async ({
  page,
}) => {
  const other = appConfig.nav.find((item) => item.href !== "/overview" && item.scope !== "all-stores");
  if (!other) {
    test.skip(true, "No other report remains");
    return;
  }
  await page.goto("/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&sales_channel=amazon&compare=off");
  await page.getByRole("link", { name: other.label, exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === other.href &&
      url.searchParams.get("store") === "sample-store-a" &&
      url.searchParams.get("from") === "2026-09-01" &&
      url.searchParams.get("to") === "2026-09-07",
  );
  const next = new URL(page.url()).searchParams;
  // The channel goes only to a report that reads it (app.config.ts `salesChannel`).
  expect(next.get("sales_channel")).toBe(other.salesChannel ? "amazon" : null);
  expect(next.get("compare")).toBe(other.comparisons ? "off" : null);
  await page.goBack();
  await expect(page).toHaveURL(/sales_channel=amazon/);
  // The applied control and its streamed replacement briefly coexist while the report re-renders.
  await expect(page.getByLabel("Sales channel", { exact: true })).toHaveCount(1);
  await expect(page.getByLabel("Sales channel", { exact: true })).toHaveValue("amazon");
});

test("overview: the geography link carries a multi-channel scope and Geography names it", async ({ page }) => {
  test.skip(!appConfig.nav.some((item) => item.href === "/geography"), "No Geography view");
  const scope = '["amazon","online_dtc"]';
  await page.goto(
    `/overview?store=sample-store-a&from=2026-09-01&to=2026-09-07&sales_channel=${encodeURIComponent(scope)}`,
  );
  await page.getByRole("link", { name: "Explore sales by geography", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/geography" && url.searchParams.get("sales_channel") === scope,
  );
  await expect(page.getByRole("button", { name: /^Filters\b.* · Amazon, Online DTC$/ })).toBeVisible();
});

test("overview: a date preset's comparison follows the preset, even when its dates look like another's", async ({
  page,
}) => {
  // In a quarter's first month, quarter to date has the same dates as month to date.
  await page.goto("/overview?store=sample-store-a&range=quarter-to-date");
  const caption = page.locator('[data-slot="comparison-caption"]').first();
  await expect(caption).toContainText(/previous quarter/);
  await expect(caption).not.toContainText(/previous month/);
  await page.goto("/overview?store=sample-store-a&range=month-to-date");
  await expect(page.locator('[data-slot="comparison-caption"]').first()).toContainText(/previous month/);
});

test("overview: product decliners follow the active comparison and respect the detail date limit", async ({ page }) => {
  test.skip(!appConfig.nav.some((item) => item.href === "/products"), "Products is disabled");
  const decliners = page.getByRole("link", { name: "Which products lost ground?" });
  const overview = "/overview?store=sample-store-a&";
  for (const dates of ["from=2026-07-01&to=2026-10-01", "range=last-365-days", "range=last-28-days&compare=off"]) {
    await page.goto(overview + dates);
    await expect(page.getByRole("navigation", { name: "Investigate performance" })).toBeVisible();
    await expect(decliners).toHaveCount(0);
  }
  await page.goto(overview + "range=last-90-days");
  await expect(decliners).toHaveAttribute("href", /range=last-90-days/);
  await page.goto(overview + "from=2026-07-01&to=2026-09-30&compare=previous&compare2=year");
  await expect(decliners).toHaveAttribute("href", /compare=previous/);
  await page
    .getByRole("group", { name: "Comparison shown in charts and tables" })
    .getByRole("button", { name: "Last year" })
    .click();
  await expect(decliners).toHaveAttribute("href", /compare=year/);
  await decliners.click();
  await expect(page).toHaveURL(/ranking=decliners/);
  await expect(
    page
      .getByRole("table", { name: "Net revenue by product details", exact: true })
      .getByRole("columnheader", { name: "Change vs last year" }),
  ).toBeVisible();
});
