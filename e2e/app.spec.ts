/**
 * Checks that hold for every page in the navigation, so they keep working as
 * you add and remove views. View-specific tests live beside each view as
 * src/features/<view>/<view>.e2e.ts.
 */
import { expect, test } from "@playwright/test";
import { appConfig } from "../app.config";
import {
  chooseAppearance,
  copyReportLink,
  expectNoSeriousA11yViolations,
  fullReport,
  openDates,
  switchStore,
  watchConsole,
} from "./helpers";
import { SOURCEMEDIUM_WEBSITE, TEMPLATE_DOCUMENTATION, TEMPLATE_REPOSITORY } from "../src/lib/template";

const home = appConfig.nav[0]?.href ?? "/";

test("template help and attribution link to the original starter without report context", async ({ page }) => {
  await page.goto(`${home}?store=sample-store-a`);
  for (const { name, href } of [
    { name: "Template docs", href: TEMPLATE_DOCUMENTATION },
    { name: "Template on GitHub", href: TEMPLATE_REPOSITORY },
    ...(appConfig.showSourceMediumAttribution ? [{ name: "Built on SourceMedium", href: SOURCEMEDIUM_WEBSITE }] : []),
  ]) {
    const link = page.getByRole("link", { name: `${name} (opens in a new tab)`, exact: true });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  const logo = page.locator('[data-slot="store-switcher"] img');
  await expect(logo).toHaveAttribute("src", "/sample-stores/store-a.svg");
  await switchStore(page, "sample-store-b");
  await expect(logo).toHaveAttribute("src", "/sample-stores/store-b.svg");
});

test("report documentation loads on demand and hands a field to the existing agent composer", async ({ page }) => {
  const problems = watchConsole(page);
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/data-dictionary?")) requests.push(request.url());
  });
  await page.goto(fullReport);
  const about = page.getByRole("button", { name: "About this data", exact: true });
  test.skip((await about.count()) === 0, "No report sources remain");
  await expect(page.getByRole("status")).toHaveCount(0);
  expect(requests).toHaveLength(0);
  const definitions = await page.locator("main [data-metric-definition]").allTextContents();
  await about.click();
  const panel = page.getByRole("dialog", { name: "About this data", exact: true });
  await expect(panel.getByLabel("Search fields")).toBeVisible();
  expect(requests).toHaveLength(1);
  const relation = new URL(requests[0] ?? "").searchParams.get("relation");
  await expect(panel).toContainText("The field list is SourceMedium's standard one");
  if (definitions.length) {
    await panel.getByText("Report metric definitions", { exact: true }).click();
    const structured = panel.getByRole("region", { name: "Structured metric definitions" });
    if (await structured.count()) {
      await structured.locator("summary").first().click();
      await expect(structured.getByText("Reviewed published definition", { exact: true }).first()).toBeVisible();
      await expect(structured.getByText("Report population", { exact: true }).first()).toBeVisible();
    } else for (const definition of definitions) await expect(panel).toContainText(definition);
  }
  await expect(page).toHaveTitle(/.+/);
  await expectNoSeriousA11yViolations(page);
  const first = panel.getByRole("button", { name: /^Use this field: / }).first();
  const name = ((await first.getAttribute("aria-label")) ?? "").replace("Use this field: ", "");
  await panel.getByLabel("Search fields").fill("no_such_field_sentinel");
  await expect(panel.getByText("No fields match your search.")).toBeVisible();
  await panel.getByLabel("Search fields").fill(name);
  await panel.getByRole("button", { name: `Use this field: ${name}`, exact: true }).click();
  const composer = page.getByRole("dialog", { name: "Vibe code" });
  await expect(panel).toBeHidden();
  await expect(composer).toBeVisible();
  await expect(composer.getByLabel("What do you need?", { exact: true })).toHaveValue("add");
  await composer.getByLabel("Your request", { exact: true }).fill("Chart this field");
  const prompt = await composer.getByLabel("Prompt", { exact: true }).inputValue();
  expect(prompt).toContain(`"relation":"${relation}"`);
  expect(prompt).toContain(`"name":"${name}"`);
  expect(prompt).toContain("Chart this field");
  await expectNoSeriousA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Vibe code" })).toBeFocused();
  await about.click();
  await expect(panel.getByLabel("Search fields")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(about).toBeFocused();
  await switchStore(page, "sample-store-b");
  await expect(page).toHaveURL(/store=sample-store-b/);
  await page.getByRole("button", { name: "Vibe code" }).click();
  await expect(composer.getByRole("button", { name: "Remove field" })).toHaveCount(0);
  expect(await composer.getByLabel("Prompt", { exact: true }).inputValue()).not.toContain("Selected warehouse field");
  expect(problems).toEqual([]);
});

test("dictionary failure and missing documentation leave the report usable", async ({ page }) => {
  let response: "failed" | "real" | "empty" = "failed";
  await page.route("**/data-dictionary?*", async (route) => {
    if (response === "real") return route.continue();
    return route.fulfill({
      status: response === "failed" ? 503 : 200,
      contentType: "application/json",
      body: JSON.stringify(
        response === "failed" ? { error: "Unavailable" } : { mode: "sample", fields: [], truncated: false },
      ),
    });
  });
  await page.goto(fullReport);
  const about = page.getByRole("button", { name: "About this data", exact: true });
  test.skip((await about.count()) === 0, "No report sources remain");
  await expect(page.getByRole("status")).toHaveCount(0);
  await about.click();
  const panel = page.getByRole("dialog", { name: "About this data", exact: true });
  await expect(panel.getByRole("status")).toContainText("Your report is still available");
  response = "real";
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByLabel("Search fields")).toBeVisible();
  await page.keyboard.press("Escape");
  response = "empty";
  await about.click();
  await expect(panel).toContainText("No field documentation is published");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="data-error"]')).toHaveCount(0);
});

for (const width of [320, 1280])
  for (const theme of ["Light", "Dark"] as const) {
    test(`metadata states remain usable at ${width}px in ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      let response: "waiting" | "failed" | "empty" | "partial" = "waiting";
      let release!: () => void;
      const ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/data-dictionary?*", async (route) => {
        if (response === "waiting") await ready;
        if (response === "partial") {
          const original = await route.fetch();
          const payload = await original.json();
          return route.fulfill({ json: { ...payload, fields: payload.fields.slice(0, 1), truncated: true } });
        }
        return route.fulfill({
          status: response === "failed" ? 503 : 200,
          json: response === "failed" ? { error: "Unavailable" } : { mode: "sample", fields: [], truncated: false },
        });
      });
      try {
        await page.goto(fullReport);
        const about = page.getByRole("button", { name: "About this data", exact: true });
        test.skip((await about.count()) === 0, "No report sources remain");
        await chooseAppearance(page, theme);
        await about.click();
        const panel = page.getByRole("dialog", { name: "About this data", exact: true });
        const capture = async (state: string) => {
          expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
          await page.screenshot({ path: info.outputPath(`${state}-${width}-${theme}.png`), fullPage: true });
        };
        await expect(panel.getByText("Loading field documentation…", { exact: true })).toBeVisible();
        await capture("loading");
        response = "failed";
        release();
        await expect(panel.getByRole("status")).toContainText("Your report is still available");
        await capture("error");
        response = "empty";
        await panel.getByRole("button", { name: "Try again" }).click();
        await expect(panel).toContainText("No field documentation is published");
        await capture("empty");
        await page.keyboard.press("Escape");
        await expect(about).toBeFocused();
        response = "partial";
        await about.click();
        await expect(panel.getByText(/Search covers only these fields/)).toBeVisible();
        await capture("partial");
        await expectNoSeriousA11yViolations(page);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      } finally {
        release();
      }
    });
  }

for (const item of appConfig.nav) {
  test(`${item.href} renders sample data accessibly`, async ({ page }, info) => {
    const problems = watchConsole(page);
    await page.goto(item.href);
    await expect(page.getByTestId("mode-chip")).toHaveText("Sample data");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status")).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);
    await page.screenshot({ path: info.outputPath("desktop-light.png"), fullPage: true });
    const report = page.locator("main [data-agent-page]");
    if (await report.count()) {
      const context = JSON.parse((await report.getAttribute("data-agent-page")) ?? "{}");
      expect(context.pathname).toBe(item.href);
      expect(context.storeScope === "all" ? "all" : context.filters.store).toBe(
        await page.getByRole("button", { name: /^(Switch store|Store):/ }).getAttribute("data-store-id"),
      );
      const targets = await page.locator("main [data-agent-target][data-agent-component]").count();
      await page.getByRole("button", { name: "Vibe code" }).click();
      const dialog = page.getByRole("dialog", { name: "Vibe code" });
      await expect(dialog.getByLabel("Target", { exact: true }).locator("option")).toHaveCount(targets + 1);
      if (targets) {
        const targetOption = dialog.getByLabel("Target", { exact: true }).locator("option").nth(1);
        await dialog
          .getByLabel("Target", { exact: true })
          .selectOption((await targetOption.getAttribute("value")) ?? "");
        expect(await dialog.getByLabel("Prompt", { exact: true }).inputValue()).toContain("- Component:");
      }
      await page.keyboard.press("Escape");
    }
    expect(problems).toEqual([]);
  });
}

test("the home page is the first navigation entry", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`${home}$`));
});

test("filters live in the URL and survive a reload", async ({ page }) => {
  await page.goto(home);
  // A home page without a store picker or date range (dates={false}) has nothing here to keep.
  test.skip((await page.locator("[data-agent-page]").count()) === 0, "the home page has no report filters");
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toBeVisible();
  await switchStore(page, "sample-store-b");
  await expect(page).toHaveURL(/store=sample-store-b/);
  const preset = page.getByRole("link", { name: "Last 7 days" });
  test.skip((await preset.count()) === 0, "the home page has no date range");
  const href = (await preset.getAttribute("href")) ?? "";
  expect(href).toContain("store=sample-store-b");
  await preset.click();
  await expect(page).toHaveURL(href);
  await page.reload();
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toHaveAttribute(
    "data-store-id",
    "sample-store-b",
  );
  await expect(page.getByRole("link", { name: "Last 7 days" })).toHaveAttribute("aria-current", "true");
});

test("a bookmarked date preset keeps rolling through other choices until the dates are edited", async ({
  page,
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("The sample project needs a baseURL");
  await page.goto(home);
  test.skip((await page.locator("[data-agent-page]").count()) === 0, "the home page has no report filters");
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toBeVisible();
  const preset = page.getByRole("link", { name: "Last 7 days" });
  test.skip((await preset.count()) === 0, "the home page has no date range");
  await preset.click();
  await expect(page).toHaveURL(/range=last-7-days/);
  const compare = page.locator('select[name="compare"]');
  if (await compare.count()) {
    await openDates(page);
    await expect(compare).not.toHaveAttribute("inert");
    await compare.selectOption("year");
    await expect(page).toHaveURL(/compare=year/);
  }
  const bookmark = new URL(page.url());
  expect(bookmark.searchParams.get("range")).toBe("last-7-days");
  expect(bookmark.searchParams.has("from")).toBe(false);
  const other = appConfig.nav.find((item) => item.href !== home);
  if (other)
    await expect(
      page.locator('[data-slot="sidebar-menu"]').getByRole("link", { name: other.label, exact: true }),
    ).toHaveAttribute("href", /range=last-7-days/);
  // A browser with nothing remembered opens the bookmark on the same rolling preset.
  const fresh = await browser.newContext();
  try {
    const other = await fresh.newPage();
    await other.goto(`${baseURL}${bookmark.pathname}${bookmark.search}`);
    await expect(other.getByRole("link", { name: "Last 7 days" })).toHaveAttribute("aria-current", "true");
  } finally {
    await fresh.close();
  }
  // Returning an invalid draft to the applied rolling dates clears its validation error.
  const from = page.getByLabel("From", { exact: true });
  const to = page.getByLabel("To", { exact: true });
  const appliedFrom = await from.inputValue();
  const appliedTo = await to.inputValue();
  await openDates(page);
  await from.fill("2026-09-10");
  await to.fill("2026-09-01");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("start date must be on or before");
  await from.fill(appliedFrom);
  await to.fill(appliedTo);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await openDates(page);
  await page.getByLabel("From", { exact: true }).fill("2026-09-01");
  await page.getByLabel("To", { exact: true }).fill("2026-09-07");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/from=2026-09-01&to=2026-09-07/);
  expect(new URL(page.url()).searchParams.has("range")).toBe(false);
});

test("the first Tab reaches a skip link that moves focus to the report", async ({ page }) => {
  await page.goto(home);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to report", exact: true });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#report")).toBeFocused();
  await expect(page).toHaveURL(/#report$/);
});

test("keyboard users can reach the navigation", async ({ page }) => {
  const target = appConfig.nav.at(-1);
  test.skip(!target || appConfig.nav.length < 2, "needs two pages");
  await page.goto(home);
  const link = page.getByRole("link", { name: target?.label ?? "", exact: true });
  for (
    let index = 0;
    index < appConfig.nav.length + 1 && !(await link.evaluate((node) => node === document.activeElement));
    index += 1
  ) {
    await page.keyboard.press("Tab");
  }
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(target?.href ?? ""));
});

test("appearance waits for its handlers when page scripts load slowly", async ({ page }) => {
  let release: () => void = () => undefined;
  const scripts = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/_next/static/**/*.js", async (route) => {
    await scripts;
    await route.continue();
  });
  try {
    await page.goto(`${home}?store=sample-store-b`, { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: /^Appearance:/ })).toBeDisabled();
    const form = page.getByRole("form", { name: "Report filters" });
    if (await form.count()) {
      // The date button waits for scripts; a preset is a plain link and works before they arrive.
      await expect(form.getByRole("button", { name: /^Change dates/ })).toBeDisabled();
      const navigation = page.waitForURL((url) => url.searchParams.get("range") === "last-7-days", {
        waitUntil: "commit",
      });
      await form.getByRole("link", { name: "Last 7 days", exact: true }).click({ noWaitAfter: true });
      await navigation;
      expect(new URL(page.url()).searchParams.get("store")).toBe("sample-store-b");
    }
  } finally {
    release();
  }
  await expect(page.getByRole("button", { name: /^Appearance:/ })).toBeEnabled();
  await page.getByRole("button", { name: /^Appearance:/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("collapsed navigation keeps its labels available through tooltips", async ({ page }) => {
  const target = appConfig.nav[0];
  test.skip(!target, "needs a navigation entry");
  const problems = watchConsole(page);
  await page.goto(home);
  const sidebar = page.locator('[data-slot="sidebar"]').first();
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  const admin = page.locator("#report-top-bar").getByRole("link", { name: "Back to SourceMedium admin" });
  await expect(admin).toBeVisible();
  await expect(admin).toHaveAttribute("href", "https://urchin.sourcemedium.com/app");
  const back = sidebar
    .locator('[data-slot="sidebar-footer"]')
    .getByRole("link", { name: "SourceMedium Admin", exact: true });
  await expect(back).toBeInViewport();
  await back.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Back to SourceMedium Admin");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();
  await page.getByRole("link", { name: target?.label ?? "", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText(target?.label ?? "");
  const reports = sidebar.locator('[data-slot="sidebar-content"]');
  if (await reports.evaluate((el) => el.scrollHeight > el.clientHeight)) {
    await page.mouse.wheel(0, 600);
    await expect.poll(() => reports.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(back).toBeInViewport({ ratio: 1 });
  }
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
  await expect(admin).toBeHidden();
  await expect(back).toHaveAttribute("href", "https://urchin.sourcemedium.com/app");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect.poll(() => back.locator("span").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(problems).toEqual([]);
});

test("a known reporting currency is stated once, under the title", async ({ page }) => {
  await page.goto(home);
  test.skip((await page.locator("main [data-agent-page]").count()) === 0, "the home page has no report header");
  await expect(page.locator("main footer")).toContainText("Reporting currency: USD");
  await expect(page.locator('[data-slot="report-trust"]')).toHaveCount(0);
  const portfolio = appConfig.nav.find((item) => item.scope === "all-stores");
  if (portfolio) {
    await page.goto(portfolio.href);
    await expect(page.locator("main footer")).toContainText("Reporting currencies are shown per store");
  }
});

test("responses carry the private-app headers", async ({ request }) => {
  const response = await request.get(home);
  expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(response.headers()["cache-control"]).toMatch(/no-store/);
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });
  for (const item of appConfig.nav) {
    test(`${item.href} is accessible in dark mode`, async ({ page }, info) => {
      await page.goto(item.href);
      await expect(page.getByTestId("mode-chip")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
      await page.screenshot({ path: info.outputPath("desktop-dark.png"), fullPage: true });
    });
  }
});

test("appearance overrides the system, survives reloads, and can follow the system again", async ({ page }) => {
  const problems = watchConsole(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(home);
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");

  const appearance = page.getByRole("button", { name: /^Appearance:/ });
  await expect(appearance).toHaveAccessibleName("Appearance: System");
  await appearance.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "System", exact: true })).toBeChecked();
  // The trigger tooltip fades out as the menu opens. Scan the settled menu, not its exiting tooltip.
  await expect(page.getByRole("tooltip")).toBeHidden();
  await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCSS("opacity", "1");
  await expectNoSeriousA11yViolations(page);
  await page.keyboard.press("Home");
  await expect(page.getByRole("menuitemradio", { name: "Light", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(appearance).toBeFocused();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  const response = await page.reload();
  expect(await response?.text()).toContain('data-theme="light"');
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");

  const target = appConfig.nav.at(-1);
  if (target && appConfig.nav.length > 1) {
    await page.getByRole("link", { name: target.label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(target.href));
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  }
  await expect(appearance).toHaveAccessibleName("Appearance: Light");
  await appearance.click();
  await expect(page.getByRole("menuitemradio", { name: "Light", exact: true })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await expect(appearance).toHaveAccessibleName("Appearance: Dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");

  await appearance.click();
  await page.getByRole("menuitemradio", { name: "System", exact: true }).click();
  await expect(appearance).toHaveAccessibleName("Appearance: System");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await appearance.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Appearance" })).toBeHidden();
  await expect(appearance).toBeFocused();
  expect(problems).toEqual([]);
});

test("a saved appearance and the JavaScript requirement render without JavaScript", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("The sample project needs a baseURL");
  const context = await browser.newContext({ javaScriptEnabled: false, colorScheme: "light" });
  try {
    await context.addCookies([{ name: "sm-theme", value: "dark", url: baseURL }]);
    const page = await context.newPage();
    await page.goto(`${baseURL}${home}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(page.locator("noscript p")).toBeVisible();
    await expect(page.locator("noscript p")).toHaveText("Enable JavaScript to load reports and use their filters.");
  } finally {
    await context.close();
  }
});

test("copy link freezes applied defaults and ignores unapplied filter edits", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${home}?from=invalid&to=invalid`);
  test.skip((await page.getByLabel("From", { exact: true }).count()) === 0, "the home page has no date range");
  const store = await page.getByRole("button", { name: /^(Switch store|Store):/ }).getAttribute("data-store-id");
  const from = await page.getByLabel("From", { exact: true }).inputValue();
  const to = await page.getByLabel("To", { exact: true }).inputValue();
  await openDates(page);
  await page.getByLabel("From", { exact: true }).fill("2020-01-01");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const copy = page.getByRole("dialog", { name: "Share this view" }).getByRole("button", { name: "Copy link" });
  const bounds = await copy.boundingBox();
  await copy.click();
  await expect(page.getByText("Report link copied.", { exact: true })).toHaveCount(1);
  await expect.poll(() => copy.boundingBox()).toEqual(bounds);
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.origin).toBe(new URL(page.url()).origin);
  expect(copied.pathname).toBe(home);
  const compare = page.locator('select[name="compare"]');
  const compare2 = page.locator('select[name="compare2"]');
  expect(Object.fromEntries(copied.searchParams)).toEqual({
    store,
    from,
    to,
    ...((await compare.count()) ? { compare: await compare.inputValue() } : {}),
    ...((await compare2.count()) ? { compare2: await compare2.inputValue() } : {}),
    ...(["/overview", "/performance"].includes(home) ? { sales_channel: "" } : {}),
  });
  await page.goto(copied.href);
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toHaveAttribute(
    "data-store-id",
    store ?? "",
  );
  await expect(page.getByLabel("From", { exact: true })).toHaveValue(from);
  await expect(page.getByLabel("To", { exact: true })).toHaveValue(to);
});

test("the agent prompt carries the page, its filters, and the request", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${home}?from=2026-09-01&to=2026-09-07`);
  const title = await page.getByRole("heading", { level: 1 }).innerText();
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog", { name: "Vibe code" });
  await dialog.getByLabel("What do you need?").selectOption("check");
  await dialog.getByLabel("Your request").fill("The first number looks too high.");
  await expectNoSeriousA11yViolations(page);
  await dialog.getByRole("button", { name: "Copy prompt" }).click();
  await expect(dialog.getByText("Prompt copied.", { exact: true })).toHaveCount(1);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(await dialog.getByLabel("Prompt").inputValue());
  expect(copied).toContain(`- Page: ${JSON.stringify(title)} (${home})`);
  if (await page.getByLabel("From", { exact: true }).count())
    expect(copied).toContain('from="2026-09-01", to="2026-09-07"');
  expect(copied).toContain("The first number looks too high.");
  expect(copied).toContain("- Data mode: sample data");
  expect(copied).toContain("Read AGENTS.md first");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Vibe code" })).toBeFocused();
});

test("agent context follows an applied store and ignores pending date edits", async ({ page }) => {
  await page.goto(home);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  test.skip((await page.locator("main [data-agent-page]").count()) === 0, "the home page has no report context");
  const store = page.getByRole("button", { name: /^(Switch store|Store):/ });
  await expect(store).toBeVisible();
  const appliedStore =
    (await store.getAttribute("data-store-id")) === "sample-store-a" ? "sample-store-b" : "sample-store-a";
  await switchStore(page, appliedStore);
  await expect(page).toHaveURL(new RegExp(`store=${appliedStore}`));
  await expect(page.locator("main [data-agent-page]")).toHaveAttribute(
    "data-agent-page",
    new RegExp(`"store":"${appliedStore}"`),
  );
  const from = page.getByLabel("From", { exact: true });
  const appliedFrom = (await from.count()) ? await from.inputValue() : null;
  if (appliedFrom) {
    await openDates(page);
    await from.fill("2020-01-01");
  }
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog", { name: "Vibe code" });
  const prompt = await dialog.getByLabel("Prompt", { exact: true }).inputValue();
  expect(prompt).toContain(`store=${JSON.stringify(appliedStore)}`);
  if (appliedFrom) expect(prompt).toContain(`from=${JSON.stringify(appliedFrom)}`);
  expect(prompt).not.toContain("2020-01-01");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("button", { name: "Vibe code" })).toBeFocused();
});

test("agent context matches first-value URL parsing and excludes unrelated query values", async ({ page }) => {
  await page.goto(`${home}?store=sample-store-a&store=sample-store-b&access_token=TOKEN_SENTINEL`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  test.skip((await page.locator("main [data-agent-page]").count()) === 0, "the home page has no report context");
  const store = page.getByRole("button", { name: /^(Switch store|Store):/ });
  await expect(store).toHaveAttribute("data-store-id", "sample-store-a");
  await page.getByRole("button", { name: "Vibe code" }).click();
  const prompt = await page.getByRole("dialog").getByLabel("Prompt", { exact: true }).inputValue();
  expect(prompt).toContain('store="sample-store-a"');
  expect(prompt).not.toContain("sample-store-b");
  expect(prompt).not.toContain("TOKEN_SENTINEL");
  expect(prompt).not.toContain("access_token");
});

test("copy failure offers the complete applied link for manual copying", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    });
  });
  await page.goto(home);
  test.skip((await page.getByRole("button", { name: "Share", exact: true }).count()) === 0, "no report to share");
  await copyReportLink(page);
  await expect(page.getByText("Could not copy. Select and copy the link below.")).toBeVisible();
  const manual = new URL(await page.getByRole("textbox", { name: "Report link" }).inputValue());
  expect(manual.searchParams.get("store")).toBe(
    await page.getByRole("button", { name: /^(Switch store|Store):/ }).getAttribute("data-store-id"),
  );
  await expectNoSeriousA11yViolations(page);
});

test("refresh re-reads the report, shows progress, and keeps applied filters", async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto(`${home}?store=sample-store-b&from=2026-09-01&to=2026-09-07`);
  const refresh = page.getByRole("button", { name: "Refresh data", exact: true });
  test.skip((await refresh.count()) === 0, "the home page does not use ReportPage");
  test.skip((await page.locator('[data-slot="data-loaded-at"]').count()) === 0, "the home page has no data region");
  const timestamp = page.locator('[data-slot="data-loaded-at"]:visible').first();
  await expect(timestamp).toBeVisible();
  const before = await timestamp.getAttribute("datetime");
  const url = page.url();
  const from = page.getByLabel("From", { exact: true });
  if (await from.count()) {
    await openDates(page);
    await from.fill("2020-01-01");
  }

  // Hold the real server response so pending behavior is observable without a timing race. Refresh is
  // one server action whose response carries the re-rendered page; a second page request would be a
  // second render.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let refreshRequests = 0;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const action = request.method() === "POST" && Boolean(request.headers()["next-action"]);
    const render = request.headers().rsc === "1" && request.headers()["next-router-prefetch"] !== "1";
    if ((action || render) && new URL(request.url()).pathname === home) {
      refreshRequests += 1;
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });
  try {
    await refresh.click();
    await expect(refresh).toBeDisabled();
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    await expect(page.getByText("Refreshing report data.", { exact: true })).toHaveCount(1);
    await expect(timestamp).toHaveAttribute("datetime", before ?? "");
    await expect(page).toHaveURL(url);
  } finally {
    release();
  }
  await expect(refresh).toBeEnabled();
  await expect(timestamp).not.toHaveAttribute("datetime", before ?? "");
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toHaveAttribute(
    "data-store-id",
    "sample-store-b",
  );
  if (await from.count()) await expect(from).toHaveValue("2020-01-01");
  expect(refreshRequests).toBe(1);
  expect(problems).toEqual([]);
});

test("connection checks run on demand and produce a safe, accessible sample report", async ({ page, context }) => {
  const problems = watchConsole(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let checks = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/connection/check")) checks++;
  });
  await page.goto(home);
  await page.getByTestId("mode-chip").click();
  await expect(page.getByRole("heading", { name: "Connection", exact: true })).toBeVisible();
  await expect(page).toHaveTitle(/^Connection · /);
  // The currency note describes the metadata source used after connecting live data.
  const currencyNote = page.getByRole("region", { name: "Reporting currency", exact: true });
  await expect(currencyNote).toContainText("Sample stores report in USD");
  await expect(currencyNote).toContainText("dim_stores");
  expect(checks).toBe(0);
  await page.getByRole("button", { name: "Check connection", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Sample mode is ready.");
  expect(checks).toBe(1);
  await page.getByRole("button", { name: "Copy safe report" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("No Google requests were made.");
  await expectNoSeriousA11yViolations(page);
  expect(problems).toEqual([]);
});

test("connection checks reject cross-origin requests", async ({ request }) => {
  const response = await request.post("/connection/check", { headers: { Origin: "https://untrusted.example" } });
  expect(response.status()).toBe(403);
  expect(response.headers()["cache-control"]).toContain("no-store");
});

test("sample mode offers both ways to connect your data", async ({ page }) => {
  await page.goto("/connection");
  const connect = page.getByRole("region", { name: "Connect this app" });
  await expect(connect).toContainText("pnpm signin");
  await expect(connect).toContainText("Host it yourself on the Reporting App");
  await expect(connect).toContainText("SM_CONNECTION");
});

test("connection failures can be retried without leaving stale success on screen", async ({ page }) => {
  await page.goto("/connection");
  await page.route("**/connection/check", (route) => route.fulfill({ status: 503, body: "Unavailable" }), { times: 1 });
  await page.getByRole("button", { name: "Check connection", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The check could not finish.");
  await page.getByRole("button", { name: "Check connection", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Sample mode is ready.");
  await expect(page.getByRole("status")).not.toContainText("The check could not finish.");
});

test("Vibe code follows browser history while open and copies current report context", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${home}?store=sample-store-a&from=2026-09-01&to=2026-09-07`);
  await switchStore(page, "sample-store-b");
  await expect(page.locator("main [data-agent-page]")).toHaveAttribute("data-agent-page", /"store":"sample-store-b"/);
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog", { name: "Vibe code" });
  await dialog.getByLabel("Your request").fill("Make this easier to scan.");
  await page.goBack();
  await expect(page.locator("main [data-agent-page]")).toHaveAttribute("data-agent-page", /"store":"sample-store-a"/);
  await expect(dialog.getByLabel("Your request")).toHaveValue("Make this easier to scan.");
  await expect(dialog.getByLabel("Prompt")).toHaveValue(/store="sample-store-a"/);
  await expect(dialog.getByRole("region", { name: "Current report" })).toContainText("sample-store-a");
  await dialog.getByRole("button", { name: "Copy prompt" }).click();
  await expect(dialog.getByText("Prompt copied.", { exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('store="sample-store-a"');
});

test("Vibe code explains unsupported picks and can select the Refresh control", async ({ page }) => {
  await page.goto(home);
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog", { name: "Vibe code" });
  await dialog.getByRole("button", { name: "Pick an element" }).click();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByText("That area isn't selectable. Try a report control, chart, or card.")).toBeVisible();
  await page.getByRole("button", { name: "Refresh data", exact: true }).click();
  await expect(dialog.getByLabel("Prompt")).toHaveValue(/Target: "Refresh data \(Button\)"/);
});

test("Vibe code opens and focuses a manual preview when clipboard access fails", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    }),
  );
  await page.goto(home);
  await page.getByRole("button", { name: "Vibe code" }).click();
  const dialog = page.getByRole("dialog", { name: "Vibe code" });
  await dialog.getByLabel("Your request").fill("Make this easier to read.");
  await dialog.getByRole("button", { name: "Copy prompt" }).click();
  await expect(dialog.getByText("Could not copy. Select the prompt above and copy it.")).toBeVisible();
  await expect(dialog.getByLabel("Prompt")).toBeVisible();
  await expect(dialog.getByLabel("Prompt")).toBeFocused();
  expect(
    await dialog
      .getByLabel("Prompt")
      .evaluate((element: HTMLTextAreaElement) => element.selectionEnd - element.selectionStart),
  ).toBeGreaterThan(100);
});
