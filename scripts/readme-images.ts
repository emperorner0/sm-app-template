/**
 * Retakes the screenshots README.md shows, into docs/images:
 *
 *   pnpm readme-images [<name> ...]
 *
 * Builds the app and reads only sample data, so no shot can come from a warehouse.
 * Fixed store and dates keep a retake comparable with the last one.
 */
import { resolve } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "@playwright/test";
import {
  assertPortFree,
  buildSampleApp,
  LOADING_SELECTOR,
  ORIGIN,
  serveSampleApp,
  stopSampleApp,
} from "./lib/sample-server";

const IMAGES = resolve(import.meta.dirname, "../docs/images");
const SCOPE = "store=sample-store-a&from=2026-09-01&to=2026-09-28";
const RETARGETING = encodeURIComponent(
  JSON.stringify([{ field: "campaign", operator: "contains", values: ["[retargeting]"] }]),
);

type Shot = {
  name: string;
  path: string;
  size?: [width: number, height: number];
  theme?: "light" | "dark";
  /** Brings the view to the pictured state and returns what to capture. */
  prepare: (page: Page) => Promise<Locator | Page>;
};

const viewport = (page: Page) => Promise.resolve(page);
const geography = { path: `/geography?${SCOPE}`, size: [1440, 1100] as [number, number], prepare: viewport };

const SHOTS: Shot[] = [
  { name: "overview-light", path: `/overview?${SCOPE}`, prepare: viewport },
  { name: "overview-dark", path: `/overview?${SCOPE}`, theme: "dark", prepare: viewport },
  { name: "geography-light", ...geography },
  { name: "geography-dark", ...geography, theme: "dark" },
  {
    name: "about-number",
    path: `/overview?${SCOPE}`,
    size: [1440, 2000],
    prepare: async (page) => {
      const summary = page.locator("summary").filter({ hasText: /^About this number$/ });
      await summary.first().click();
      return summary.first().locator("xpath=ancestor::*[@data-slot='card'][1]");
    },
  },
  {
    name: "attribution",
    path: `/orders?${SCOPE}`,
    size: [1440, 1600],
    prepare: async (page) => {
      const orders = await page
        .getByRole("table", { name: "Orders, newest first" })
        .getByRole("link")
        .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
      // The caption shows a winner with its UTMs beside survey evidence; not every order has both.
      for (const order of orders) {
        await page.goto(order, { waitUntil: "networkidle" });
        const drawer = page.getByRole("dialog", { name: "Order details" });
        await drawer.getByRole("link", { name: "Why attributed here?", exact: true }).click();
        const heading = drawer.getByRole("heading", { name: "Why attributed here?" });
        await heading.waitFor();
        const evidence = heading.locator("xpath=..");
        const survey = evidence.getByText("Contextual survey / zero-party evidence");
        const utm = evidence.getByText("raw_utm", { exact: true });
        await evidence.getByText("Published primary winner").or(survey).first().waitFor();
        if ((await survey.count()) && (await utm.count())) return evidence;
      }
      throw new Error("No listed order has both a UTM winner and survey evidence.");
    },
  },
  {
    name: "data",
    path: "/data?store=sample-store-a&q=revenue",
    size: [1440, 1100],
    prepare: async (page) => {
      const list = page.getByRole("list", { name: "Published metrics" });
      await list.getByRole("button", { name: /^Order Net Revenue(?! Before)/ }).click();
      const drawer = page.getByRole("dialog", { name: "Order Net Revenue", exact: true });
      await drawer.getByText("Technical details").click();
      return page;
    },
  },
  {
    name: "creatives-compare",
    path: `/creatives?${SCOPE}`,
    size: [1280, 1500],
    prepare: async (page) => {
      const ads = page.getByRole("list", { name: "Ad creatives" }).getByRole("listitem");
      const bar = page.getByRole("complementary", { name: "Your comparison" });
      for (const title of ["How it's made", "Gift it this season"]) {
        await ads.filter({ hasText: title }).getByRole("link", { name: "Compare creative", exact: true }).click();
        await bar.getByText(title).waitFor();
      }
      await bar.getByRole("link", { name: "View comparison" }).click();
      const heading = page.getByRole("heading", { name: /^Creative comparison/ });
      await heading.waitFor();
      return heading.locator("xpath=ancestor::section[1]");
    },
  },
  {
    name: "stores",
    path: `/stores?${SCOPE}`,
    size: [1440, 640],
    prepare: async (page) => {
      await page.getByRole("button", { name: /^(Switch store|Store):/ }).click();
      await page.getByRole("dialog", { name: "Switch store" }).waitFor();
      return page;
    },
  },
  {
    name: "creatives",
    path: `/creatives?${SCOPE}&names=${RETARGETING}`,
    size: [1440, 1100],
    prepare: async (page) => {
      await page.getByRole("button", { name: /^Filters\b/ }).click();
      await page.getByText("Matching names", { exact: true }).click();
      return page;
    },
  },
  // Tall enough to reach the foot of the cohort matrix.
  { name: "retention", path: "/retention?store=sample-store-a", size: [1440, 1850], prepare: viewport },
  {
    name: "vibe-code",
    path: `/overview?${SCOPE}`,
    prepare: async (page) => {
      await page.getByRole("button", { name: "Vibe code" }).click();
      const panel = page.getByRole("dialog", { name: "Vibe code" });
      await panel.getByLabel("Your request").fill("Add new-customer revenue beside Orders, compared the same way.");
      return panel;
    },
  },
];

async function take(browser: Browser, shot: Shot): Promise<void> {
  const [width, height] = shot.size ?? [1440, 900];
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1.5,
    colorScheme: shot.theme ?? "light",
  });
  try {
    const page = await context.newPage();
    await page.goto(`${ORIGIN}${shot.path}`, { waitUntil: "networkidle" });
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 30_000 });
    const target = await shot.prepare(page);
    await page.waitForLoadState("networkidle");
    // A section still loading fails the take rather than being pictured.
    await page.waitForFunction((selector) => !document.querySelector(selector), LOADING_SELECTOR, { timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(800);
    await target.screenshot({
      path: resolve(IMAGES, `${shot.name}.jpg`),
      type: "jpeg",
      quality: 85,
      animations: "disabled",
      caret: "hide",
    });
    console.log(`docs/images/${shot.name}.jpg`);
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  const names = process.argv.slice(2);
  const unknown = names.filter((name) => !SHOTS.some((shot) => shot.name === name));
  if (unknown.length) {
    throw new Error(`Unknown image ${unknown.join(", ")}; the names are ${SHOTS.map((s) => s.name).join(", ")}.`);
  }
  await assertPortFree();
  buildSampleApp();
  const server = await serveSampleApp();
  const interrupted = () => {
    stopSampleApp(server);
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    for (const shot of SHOTS) if (!names.length || names.includes(shot.name)) await take(browser, shot);
  } finally {
    await browser?.close();
    stopSampleApp(server);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
