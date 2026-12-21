import { expect, test } from "@playwright/test";
import { copyReportLink, openFilters } from "../../../e2e/helpers";

test("orders: column headers stay visible while scrolling rows", async ({ page }) => {
  await page.goto("/orders");
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  const positions = await table.evaluate((element) => {
    const scroller = element.parentElement;
    const head = element.querySelector("thead");
    if (!scroller || !head) throw new Error("Expected a scrolling table with headers");
    const before = head.getBoundingClientRect().top;
    scroller.scrollTop = 240;
    return { before, after: head.getBoundingClientRect().top, scroll: scroller.scrollTop };
  });
  expect(positions.scroll).toBeGreaterThan(0);
  expect(Math.abs(positions.after - positions.before)).toBeLessThanOrEqual(1);
});

test("orders: sharing preserves encoded search input and the selected store", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/orders?store=sample-store-b&q=%23%26%25");
  await copyReportLink(page);
  await expect(page.getByText("Report link copied.", { exact: true })).toHaveCount(1);
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.searchParams.get("q")).toBe("#&%");
  expect(copied.searchParams.get("store")).toBe("sample-store-b");
  expect(copied.searchParams.get("from")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test("orders: search, open an order's details by URL, close, and page", async ({ page }) => {
  await page.goto("/orders");
  const firstLink = page.getByRole("table", { name: "Orders, newest first" }).getByRole("link").first();
  const name = (await firstLink.textContent()) ?? "";
  await page.getByLabel("Find an order").fill(name.replace("#", ""));
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/q=/);
  await page.getByRole("link", { name }).first().click();
  await expect(page).toHaveURL(/order=/);
  const drawer = page.getByRole("dialog", { name: "Order details" });
  await expect(drawer.getByText(name, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/order=/);
  await expect(page.getByRole("link", { name, exact: true }).first()).toBeFocused();
  await page.goto("/orders");
  await page.getByRole("link", { name: "Older orders" }).click();
  await expect(page).toHaveURL(/cursor=/);
  await expect(page.getByRole("link", { name: "Newest orders" })).toBeVisible();
});

test("orders: channel selection survives paging and search, and changing it resets the cursor", async ({ page }) => {
  await page.goto("/orders?store=sample-store-a&from=2026-09-01&to=2026-09-28&sales_channel=amazon");
  const table = page.getByRole("table", { name: "Orders, newest first" });
  await expect(table).toBeVisible();
  await expect(table.locator("tbody tr").first()).toContainText("Amazon");
  await page.getByRole("link", { name: "Older orders", exact: true }).click();
  await expect(page).toHaveURL(/cursor=/);
  await expect(page.getByLabel("Sales channel", { exact: true })).toHaveValue("amazon");
  await openFilters(page);
  await page.getByLabel("Sales channel", { exact: true }).selectOption("online_dtc");
  await expect(page).not.toHaveURL(/cursor=/);
  await expect(table.locator("tbody tr").first()).toContainText("Online DTC");
  const name = await table.getByRole("link").first().innerText();
  await page.getByLabel("Find an order").fill(name);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === name);
  await expect(table.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(page.getByLabel("Sales channel", { exact: true })).toHaveValue("online_dtc");
  await page.getByLabel("Sales channel", { exact: true }).selectOption("amazon");
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("q") === name && url.searchParams.get("sales_channel") === "amazon",
  );
  await expect(page.getByText("No valid orders match that search, sales channel, and date range.")).toBeVisible();
  await page.goto("/orders?store=sample-store-a&sales_channel=unknown");
  await expect(page.getByLabel("Sales channel", { exact: true })).toHaveValue("unknown");
  await openFilters(page);
  await page.getByLabel("Sales channel", { exact: true }).selectOption("");
  await expect(table).toBeVisible();
});

test("orders: closing a deep-linked drawer falls back to the list heading", async ({ page }) => {
  await page.goto("/orders");
  const href = await page
    .getByRole("table", { name: "Orders, newest first" })
    .getByRole("link")
    .first()
    .getAttribute("href");
  if (!href) throw new Error("Missing order link");
  await page.goto(`${href}&q=no-matching-order`);
  await expect(page.getByRole("dialog", { name: "Order details" })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).not.toHaveURL(/order=/);
  await expect(page.getByRole("heading", { name: "Orders, newest first", exact: true })).toBeFocused();
});

test("orders: agent prompts identify omitted search text without copying it", async ({ page }) => {
  await page.goto("/orders?q=PRIVATE_SEARCH_SENTINEL");
  await page.getByRole("button", { name: "Vibe code" }).click();
  const prompt = await page.getByRole("dialog").getByLabel("Prompt", { exact: true }).inputValue();
  expect(prompt).toContain("Not included: Search text");
  expect(prompt).not.toContain("PRIVATE_SEARCH_SENTINEL");
});

test("orders: attribution evidence is opt-in, safe and keyboard accessible", async ({ page }) => {
  await page.goto("/orders?store=sample-store-a&from=2026-09-01&to=2026-09-28");
  // A paid social order in the fixtures, so it carries UTM traffic evidence.
  await page
    .getByRole("table", { name: "Orders, newest first" })
    .getByRole("row")
    .filter({ hasText: "#50054" })
    .getByRole("link")
    .click();
  const drawer = page.getByRole("dialog", { name: "Order details" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Why attributed here?" })).toHaveCount(0);
  const inspect = drawer.getByRole("link", { name: "Why attributed here?", exact: true });
  await inspect.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/evidence=attribution/);
  await expect(drawer.getByRole("heading", { name: "Why attributed here?" })).toBeVisible();
  await expect(drawer).toContainText("One published priority-1 traffic winner.");
  await expect(drawer).toContainText("evidence, not allocated order revenue");
  // The order source and the journey's credit sit side by side, each named once.
  await expect(drawer.getByRole("heading", { name: "Order source", exact: true })).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Journey credit", exact: true })).toBeVisible();
  await expect(drawer.getByText("First creditable touch", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Last creditable touch", { exact: true })).toBeVisible();
  await expect(drawer).toContainText("Raw identifiers, URLs and survey answers are excluded.");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/order=|evidence=/);
});
