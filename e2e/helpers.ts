import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { appConfig } from "../app.config";

/**
 * A report with filters, comparisons and documented sources: Overview in the template. The home
 * page is the first nav entry, which an owner may set to a view without them.
 */
export const fullReport =
  appConfig.nav.find((item) => item.comparisons && item.scope !== "all-stores")?.href ?? appConfig.nav[0]?.href ?? "/";

/** Page-level overflow misses text clipped by a card or colliding with its next metric cell. */
export async function expectTextContained(locator: Locator) {
  const overflow = await locator.evaluateAll((elements) =>
    elements.flatMap((element) => {
      const box = element.getBoundingClientRect();
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const problems: string[] = [];
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        if ([...range.getClientRects()].some((rect) => rect.left < box.left - 1 || rect.right > box.right + 1)) {
          problems.push(walker.currentNode.textContent);
        }
      }
      return problems;
    }),
  );
  expect(overflow, "Text must fit its own card content or metric cell").toEqual([]);
}

/**
 * Console errors and hydration warnings. Only creative images may fail to
 * load: the sample's deliberately expired link and ad-platform links (another
 * origin), which expire and show the creative's text instead. A failed
 * script, style, or route on the app's own origin is a problem.
 */
export function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    const url = message.location().url;
    if (
      message.type() === "error" &&
      /Failed to load resource/.test(text) &&
      (url.endsWith("/sample-creatives/expired-link.svg") ||
        (URL.canParse(url) && new URL(url).origin !== new URL(page.url()).origin))
    )
      return;
    if (message.type() === "error" || /hydrat/i.test(text)) problems.push(text);
  });
  page.on("pageerror", (error) => problems.push(error.message));
  return problems;
}

export async function expectNoSeriousA11yViolations(page: Page): Promise<void> {
  // App Router streams route metadata after a filter navigation. Assert that
  // the title arrived before scanning the completed report, without skipping it.
  await expect(page).toHaveTitle(/\S/);
  // axe's target-size rule reads geometry at scan time. A control scrolled
  // partly under the sticky top bar reports as "partially obscured", and a
  // half-open overlay can look like it covers a control behind it. Scan from
  // the top of the page after running animations finish, so results depend on
  // the layout rather than on where the test happened to scroll.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page
    .waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"), null, {
      timeout: 5000,
    })
    .catch(() => undefined);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical",
  );
  expect(
    serious.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`),
  ).toEqual([]);
}

/** Store selection uses applied report state, independently of editable date fields. */
export async function switchStore(page: Page, id: string) {
  await page.getByRole("button", { name: /^(Switch store|Store):/ }).click();
  await page.getByRole("dialog", { name: "Switch store" }).locator(`[data-store-option="${id}"]`).click();
  await expect(page.getByRole("button", { name: /^(Switch store|Store):/ })).toHaveAttribute("data-store-id", id);
}

/** The date fields fold behind the applied range, so changing dates starts by unfolding them. */
export async function openDates(page: Page) {
  const from = page.getByLabel("From", { exact: true });
  if (await from.isVisible()) return;
  await page.getByRole("button", { name: /^Change dates/ }).click();
  await expect(from).toBeVisible();
}

/** A report's own filters fold behind one button that keeps its place across choices. */
export async function openFilters(page: Page) {
  // The button is named by its chips: "Filters : Amazon, Online DTC · Daily values".
  const toggle = page.getByRole("button", { name: /^Filters\b/ });
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

/** Programmatic selection ignores inert; wait until a person could use the hydrated control. */
export async function choose(page: Page, label: string, value: Parameters<Locator["selectOption"]>[0]) {
  const select = page.getByLabel(label, { exact: true });
  const comparison = ["compare", "compare2"].includes((await select.getAttribute("name")) ?? "");
  if (!(await select.isVisible())) {
    if (comparison) await openDates(page);
    else await openFilters(page);
  }
  await expect(select).toBeVisible();
  await expect(select).not.toHaveAttribute("inert");
  await select.selectOption(value);
}

/** Picks a chart's measure from its title menu, which accepts a choice once hydrated. */
export async function chooseMeasure(page: Page, current: string, next: string) {
  const menu = page.getByRole("button", { name: `Measure: ${current}`, exact: true });
  await expect(menu).not.toHaveAttribute("inert");
  await menu.click();
  await page.getByRole("menuitemradio", { name: next, exact: true }).click();
  await expect(page.getByRole("button", { name: `Measure: ${next}`, exact: true })).toBeVisible();
}

/** Disclosures are intentionally reset when a new filtered data region mounts. */
export async function openDisclosure(page: Page, summary: string) {
  const details = page
    .locator("details")
    .filter({ has: page.locator("summary").filter({ hasText: new RegExp(`^${summary}$`) }) })
    .first();
  await expect(details.locator(":scope > summary")).toBeVisible();
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open)))
    await details.locator(":scope > summary").click();
  await expect(details).toHaveAttribute("open", "");
}

/** Copy the report link from Share; returns the Share dialog, which stays open. */
export async function copyReportLink(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share this view", exact: true });
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  return dialog;
}

/**
 * Appearance sits in the sidebar footer. On a phone the sidebar is a sheet
 * opened from the top bar, so this opens it first.
 */
export async function appearanceControl(page: Page): Promise<Locator> {
  const button = page.getByRole("button", { name: /^Appearance:/ });
  if (!(await button.isVisible())) {
    await page.getByRole("button", { name: "Toggle navigation" }).click();
    await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
  }
  return button;
}

/** Choose an appearance, then close the phone's navigation sheet so the report is usable again. */
export async function chooseAppearance(page: Page, theme: "Light" | "Dark" | "System") {
  await (await appearanceControl(page)).click();
  await page.getByRole("menuitemradio", { name: theme, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Sidebar" });
  if (await sheet.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  }
}
