/**
 * The animated tour at the top of README.md, recorded from the sample app.
 *
 * Each frame is composed on a stage page (camera, cursor, captions) from real
 * screenshots of the app, so a slow machine makes a take slower to record and
 * never choppier to watch.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import { LOADING_SELECTOR, ORIGIN } from "./sample-server";

export type TourTheme = "light" | "dark";
type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
/** `x` and `y` are the point of the app, in CSS pixels, at the middle of the frame. */
type Camera = Point & { scale: number };

const STAGE = { width: 1280, height: 720 };
const FRAME = { x: 40, y: 92, width: 1200, height: 604 };
// Laid out at the frame's aspect ratio and captured at 2x, so a zoom stays sharp.
const APP = { width: 1280, height: Math.round((1280 * FRAME.height) / FRAME.width) };
const TICK = 66;
const WIDE: Camera = { scale: FRAME.width / APP.width, x: APP.width / 2, y: APP.height / 2 };
const SCOPE = "store=sample-store-a&from=2026-09-01&to=2026-09-28";

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Where the app image sits inside the frame for a camera, never showing past its edges. */
function place({ scale, x, y }: Camera) {
  return {
    scale,
    left: clamp(FRAME.width / 2 - x * scale, FRAME.width - APP.width * scale, 0),
    top: clamp(FRAME.height / 2 - y * scale, FRAME.height - APP.height * scale, 0),
  };
}

const stageDocument = (theme: TourTheme) => {
  const dark = theme === "dark";
  return `<!doctype html><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: ${STAGE.width}px; height: ${STAGE.height}px; overflow: hidden; position: relative;
    font-family: -apple-system, "Segoe UI", Inter, sans-serif;
    color: ${dark ? "#f1f2ff" : "#14172e"};
    background: ${dark ? "linear-gradient(135deg,#0a0d1c,#1b1c46 55%,#0a0d1c)" : "linear-gradient(135deg,#eef0ff,#ffffff 50%,#efe9ff)"}; }
  #caption { position: absolute; left: 0; right: 0; top: 24px; text-align: center; font-size: 36px;
    font-weight: 600; letter-spacing: -0.015em; font-family: ui-serif, "New York", Georgia, serif; }
  #window { position: absolute; left: ${FRAME.x}px; top: ${FRAME.y}px; width: ${FRAME.width}px; height: ${FRAME.height}px;
    overflow: hidden; border-radius: 14px; background: ${dark ? "#0d1226" : "#fff"};
    box-shadow: 0 24px 60px ${dark ? "rgba(0,0,0,.55)" : "rgba(44,38,120,.22)"}, 0 0 0 1px ${dark ? "rgba(255,255,255,.10)" : "rgba(30,30,90,.10)"}; }
  #window img { position: absolute; left: 0; top: 0; width: ${APP.width}px; height: ${APP.height}px;
    transform-origin: 0 0; }
  #cursor { position: absolute; width: 30px; height: 30px; filter: drop-shadow(0 3px 5px rgba(0,0,0,.35)); }
  #ripple { position: absolute; border-radius: 50%; border: 3px solid #6d5df6; background: rgba(109,93,246,.18); }
  #end { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 26px; background: inherit; }
  #end h1 { font-size: 92px; letter-spacing: -0.03em; font-family: ui-serif, "New York", Georgia, serif; }
  #end p { font-size: 28px; opacity: .75; }
  #end code { font: 600 30px ui-monospace, SFMono-Regular, Menlo, monospace; color: #fff; background: #5b4ce6;
    padding: 16px 30px; border-radius: 14px; box-shadow: 0 14px 34px rgba(91,76,230,.45); }
  </style>
  <div id="caption"></div>
  <div id="window"><img id="base"><img id="over"></div>
  <div id="ripple"></div>
  <svg id="cursor" viewBox="0 0 24 24"><path d="M4 2l15.5 11.2-6.9 1.1 4 7.2-3.3 1.7-3.9-7.3L4 21z"
    fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
  <div id="end"><h1>Make it yours.</h1><p>Fifteen commerce reports. Your data, your code.</p><code>pnpm dev</code>
    <p style="font-size:22px">Sample data works immediately.</p></div>`;
};

/** Everything one frame draws over the two app images. */
type Scene = {
  camera: ReturnType<typeof place>;
  caption: { text: string; opacity: number };
  over: { opacity: number; wipe: number };
  cursor: Point & { opacity: number };
  ripple: (Point & { progress: number }) | null;
  end: number;
};

function draw(scene: Scene) {
  // Sent to the page as source, so no named helpers: the runner that loads this file would rename them.
  const [base, over, caption, pointer, ring, end] = ["base", "over", "caption", "cursor", "ripple", "end"].map(
    (id) => document.getElementById(id) as HTMLElement,
  ) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement];
  const { camera, cursor, ripple } = scene;
  base.style.transform = over.style.transform = `translate(${camera.left}px, ${camera.top}px) scale(${camera.scale})`;
  over.style.opacity = String(scene.over.opacity);
  // A slanted edge sweeping left to right; at 1 it has cleared the right side.
  const edge = scene.over.wipe * 125;
  over.style.clipPath = scene.over.wipe < 1 ? `polygon(0 0, ${edge}% 0, ${edge - 25}% 100%, 0 100%)` : "none";
  caption.textContent = scene.caption.text;
  caption.style.opacity = String(scene.caption.opacity);
  caption.style.transform = `translateY(${(1 - scene.caption.opacity) * 10}px)`;
  pointer.style.left = `${cursor.x - 5}px`;
  pointer.style.top = `${cursor.y - 3}px`;
  pointer.style.opacity = String(cursor.opacity);
  const size = ripple ? 14 + ripple.progress * 52 : 0;
  ring.style.opacity = String(ripple ? 1 - ripple.progress : 0);
  ring.style.width = ring.style.height = `${size}px`;
  if (ripple) {
    ring.style.left = `${ripple.x - size / 2}px`;
    ring.style.top = `${ripple.y - size / 2}px`;
  }
  end.style.opacity = String(scene.end);
}

class Film {
  private readonly frames: { png: Buffer; ms: number }[] = [];
  private camera = WIDE;
  private caption = { text: "", opacity: 1 };
  private over = { opacity: 0, wipe: 1 };
  private cursor = { x: APP.width * 0.62, y: APP.height * 0.8, opacity: 0 };
  private ripple: number | null = null;
  private end = 0;

  constructor(
    private readonly stage: Page,
    private readonly app: Page,
  ) {}

  /** A screenshot of the app once nothing on it is still loading. */
  private async snap(): Promise<string> {
    await this.app.waitForFunction((selector) => !document.querySelector(selector), LOADING_SELECTOR, {
      timeout: 60_000,
    });
    const image = await this.app.screenshot({ type: "jpeg", quality: 93, caret: "hide" });
    return `data:image/jpeg;base64,${image.toString("base64")}`;
  }

  private async load(layer: "base" | "over", source: string): Promise<void> {
    await this.stage.evaluate(
      async ([id, src]) => {
        const image = document.getElementById(id ?? "") as HTMLImageElement;
        image.src = src ?? "";
        await image.decode();
      },
      [layer, source],
    );
  }

  private async frame(ms = TICK): Promise<void> {
    const at = (point: Point) => {
      const { scale, left, top } = place(this.camera);
      return { x: FRAME.x + left + point.x * scale, y: FRAME.y + top + point.y * scale };
    };
    await this.stage.evaluate(draw, {
      camera: place(this.camera),
      caption: this.caption,
      over: this.over,
      cursor: { ...at(this.cursor), opacity: this.cursor.opacity },
      ripple: this.ripple === null ? null : { ...at(this.cursor), progress: this.ripple },
      end: this.end,
    } satisfies Scene);
    const png = await this.stage.screenshot({ type: "png" });
    const last = this.frames.at(-1);
    if (last?.png.equals(png)) last.ms += ms;
    else this.frames.push({ png, ms });
  }

  private async animate(ms: number, step: (t: number) => void): Promise<void> {
    const ticks = Math.max(1, Math.round(ms / TICK));
    for (let tick = 1; tick <= ticks; tick++) {
      step(ease(tick / ticks));
      await this.frame();
    }
  }

  /** Replaces the picture at once. */
  async cut(): Promise<void> {
    await this.load("base", await this.snap());
  }

  hold(ms: number): Promise<void> {
    return this.frame(ms);
  }

  async fade(ms = 300): Promise<void> {
    const next = await this.snap();
    await this.load("over", next);
    await this.animate(ms, (t) => (this.over = { opacity: t, wipe: 1 }));
    await this.load("base", next);
    this.over = { opacity: 0, wipe: 1 };
  }

  async wipe(ms: number): Promise<void> {
    const next = await this.snap();
    await this.load("over", next);
    this.over = { opacity: 1, wipe: 0 };
    await this.animate(ms, (t) => (this.over = { opacity: 1, wipe: t }));
    await this.load("base", next);
    this.over = { opacity: 0, wipe: 1 };
  }

  async say(text: string): Promise<void> {
    if (this.caption.text) await this.animate(150, (t) => (this.caption = { ...this.caption, opacity: 1 - t }));
    await this.animate(200, (t) => (this.caption = { text, opacity: t }));
  }

  /** Moves the camera to frame a part of the app, or back to all of it. */
  async look(target: Box | "wide", ms = 900, zoomLimit = 1.75): Promise<void> {
    const from = this.camera;
    const to =
      target === "wide"
        ? WIDE
        : {
            scale: clamp(
              Math.min(FRAME.width / (target.width + 48), FRAME.height / (target.height + 48)),
              WIDE.scale,
              zoomLimit,
            ),
            x: target.x + target.width / 2,
            y: target.y + target.height / 2,
          };
    await this.animate(ms, (t) => {
      this.camera = { scale: mix(from.scale, to.scale, t), x: mix(from.x, to.x, t), y: mix(from.y, to.y, t) };
    });
  }

  /** Glides the cursor to an element, moving the real pointer with it so hover states show. */
  async point(target: Locator, ms = 650): Promise<void> {
    const box = await boxOf(target);
    const from = { ...this.cursor };
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await this.animate(ms, (t) => {
      this.cursor = {
        x: mix(from.x, to.x, t),
        y: mix(from.y, to.y, t),
        opacity: Math.max(from.opacity, Math.min(1, t * 3)),
      };
    });
    await this.app.mouse.move(to.x, to.y);
  }

  async click(target: Locator, ms = 650): Promise<void> {
    await this.point(target, ms);
    await target.click();
    for (const progress of [0.15, 0.35, 0.55, 0.75, 0.95]) {
      this.ripple = progress;
      await this.frame();
    }
    this.ripple = null;
  }

  async away(): Promise<void> {
    const opacity = this.cursor.opacity;
    await this.animate(200, (t) => (this.cursor = { ...this.cursor, opacity: opacity * (1 - t) }));
  }

  /** Scrolls the real page, photographing each step, so sticky headers behave as they do. */
  async scrollTo(top: number, ms = 800): Promise<void> {
    const from = await this.app.evaluate(() => window.scrollY);
    const ticks = Math.round(ms / TICK);
    for (let tick = 1; tick <= ticks; tick++) {
      await this.app.evaluate(
        (y) => window.scrollTo({ top: y, behavior: "instant" }),
        mix(from, top, ease(tick / ticks)),
      );
      await this.cut();
      await this.frame();
    }
  }

  /** The page scroll that puts an element this far below the top of the window. */
  async topOf(target: Locator, offset: number): Promise<number> {
    const box = await boxOf(target);
    return this.app.evaluate((delta) => window.scrollY + delta, box.y - offset);
  }

  async type(field: Locator, text: string): Promise<void> {
    for (let length = 3; length < text.length + 3; length += 3) {
      await field.fill(text.slice(0, length));
      await this.cut();
      await this.frame(70);
    }
  }

  async finish(ms: number): Promise<void> {
    await this.animate(450, (t) => {
      this.end = t;
      this.caption = { ...this.caption, opacity: 1 - t };
      this.cursor = { ...this.cursor, opacity: Math.min(this.cursor.opacity, 1 - t) };
    });
    await this.hold(ms);
  }

  save(path: string): void {
    const directory = mkdtempSync(join(tmpdir(), "readme-tour-"));
    try {
      const frames = this.frames.flatMap(({ png, ms }, index) => {
        const file = join(directory, `${String(index).padStart(4, "0")}.png`);
        writeFileSync(file, png);
        return ["-d", String(ms), "-lossy", "-q", "62", "-m", "6", file];
      });
      // One argument per line in a file: a take has more frames than a command line holds.
      const argumentsFile = join(directory, "arguments.txt");
      writeFileSync(argumentsFile, ["-loop", "0", "-min_size", ...frames, "-o", path].join("\n"));
      const result = spawnSync("img2webp", [argumentsFile], { stdio: ["ignore", "ignore", "inherit"] });
      if (result.error) throw new Error("The tour needs img2webp (macOS: brew install webp).");
      if (result.status !== 0) throw new Error(`img2webp failed (${result.status}).`);
      const seconds = this.frames.reduce((total, frame) => total + frame.ms, 0) / 1000;
      console.log(`${path}: ${this.frames.length} frames, ${seconds}s, ${(statSync(path).size / 1e6).toFixed(1)} MB`);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}

async function boxOf(target: Locator): Promise<Box> {
  await target.waitFor({ state: "visible" });
  const box = await target.boundingBox();
  if (!box) throw new Error(`Nothing to point at: ${target}`);
  return box;
}

async function open(app: Page, path: string): Promise<void> {
  await app.goto(`${ORIGIN}${path}`, { waitUntil: "networkidle" });
  await app.locator("h1").first().waitFor({ state: "visible", timeout: 60_000 });
  await app.evaluate(() => document.fonts.ready);
  await app.mouse.move(0, 0);
  await app.waitForTimeout(700);
}

/** Lets a change in the app land before it is photographed. */
async function settle(app: Page): Promise<void> {
  await app.waitForLoadState("networkidle");
  await app.waitForTimeout(600);
}

/** A band of the page as wide as an element, for a zoom that crops no line of it. */
const band = (box: Box, height: number, from = box.y): Box => ({ x: box.x, y: from, width: box.width, height });

async function perform(film: Film, app: Page, theme: TourTheme): Promise<void> {
  // Overview: the numbers, then the comparison they are read against.
  await open(app, `/overview?${SCOPE}`);
  await film.cut();
  await film.say("Your store's numbers, ready to run.");
  await film.hold(500);
  await film.say("Every number against last period and last year.");
  await film.look({ x: 262, y: 225, width: 980, height: 330 }, 800);
  await film.hold(500);
  await film.click(app.getByRole("button", { name: "Last year", exact: true }).first(), 500);
  await settle(app);
  await film.fade(250);
  await film.hold(600);
  await film.away();

  // Its definition, one click from the chart.
  await film.look("wide", 500);
  await film.say("Every number explains itself.");
  const about = app
    .locator("summary")
    .filter({ hasText: /^About this number$/ })
    .first();
  await film.scrollTo(await film.topOf(about, 420), 600);
  await film.click(about, 450);
  await settle(app);
  await film.fade(200);
  await film.scrollTo(await film.topOf(about, 80), 450);
  await film.away();
  const definition = about.locator("xpath=ancestor::*[@data-slot='card'][1]");
  await film.look(band(await boxOf(definition), 420, 60), 600);
  await film.hold(700);
  await film.look("wide", 350);

  // Creatives: the ads themselves, then two of them side by side.
  await open(app, `/creatives?${SCOPE}`);
  const ads = app.getByRole("list", { name: "Ad creatives" }).getByRole("listitem");
  await film.say("Find the ads that earn their spend.");
  await film.fade(250);
  await film.scrollTo(await film.topOf(ads.first(), 70), 700);
  await film.hold(350);
  const bar = app.getByRole("complementary", { name: "Your comparison" });
  for (const title of ["How it's made", "Gift it this season"]) {
    await film.click(ads.filter({ hasText: title }).getByRole("link", { name: "Compare creative", exact: true }), 350);
    await bar.getByText(title).waitFor();
    await settle(app);
    await film.fade(150);
  }
  await film.click(bar.getByRole("link", { name: "View comparison" }), 400);
  const comparison = app.getByRole("heading", { name: /^Creative comparison/ });
  await comparison.waitFor();
  await settle(app);
  await film.away();
  await film.fade(200);
  await film.scrollTo(await film.topOf(comparison, 70), 400);
  await film.hold(800);

  // Geography: the map, then one country's states.
  await open(app, `/geography?${SCOPE}`);
  await film.say("See where orders ship.");
  await film.fade(250);
  await film.scrollTo(await film.topOf(app.getByText("Where orders ship", { exact: true }), 90), 500);
  await film.click(app.getByRole("link", { name: "United States of America", exact: true }).first(), 450);
  await settle(app);
  await film.away();
  await film.fade(300);
  await film.hold(700);

  // Retention: the cohort matrix.
  await open(app, "/retention?store=sample-store-a");
  await film.say("Watch every cohort come back.");
  await film.fade(250);
  const matrix = app.locator('[data-agent-component="CohortMatrix"]').locator("xpath=..");
  await film.scrollTo(await film.topOf(matrix, 90), 700);
  await film.look(band(await boxOf(matrix), 470, 60), 600);
  await film.hold(600);

  // Both themes.
  const other = theme === "light" ? "dark" : "light";
  await open(app, `/overview?${SCOPE}`);
  await film.say("Light or dark.");
  await film.look("wide", 350);
  await film.fade(250);
  await app.emulateMedia({ colorScheme: other });
  await app.waitForTimeout(500);
  await film.wipe(700);
  await film.hold(500);
  await app.emulateMedia({ colorScheme: theme });
  await app.waitForTimeout(500);
  await film.wipe(550);

  // The part that makes it the owner's: point at a card and say what to change.
  await film.say("Point, describe, and your coding agent builds it.");
  const orders = app.locator('main [data-agent-target="Orders"]').first();
  await film.scrollTo(await film.topOf(orders, 250), 500);
  await film.click(app.getByRole("button", { name: "Vibe code" }), 450);
  const panel = app.getByRole("dialog", { name: "Vibe code" });
  await panel.waitFor();
  await settle(app);
  await film.fade(200);
  await film.click(panel.getByRole("button", { name: "Pick an element" }), 450);
  await app.getByRole("region", { name: "Pick a report element" }).waitFor();
  await settle(app);
  await film.fade(150);
  await film.point(orders, 600);
  await app.waitForTimeout(300);
  await film.cut();
  await film.hold(500);
  await film.click(orders, 60);
  await panel.waitFor();
  await settle(app);
  await film.fade(200);
  const field = panel.getByLabel("Your request");
  await film.click(field, 450);
  await film.away();
  const box = await boxOf(panel);
  await film.look(band(box, 390), 600, 1.45);
  await film.type(field, "Add new-customer revenue beside Orders, compared the same way.");
  await film.hold(350);
  await film.look(band(box, 390, box.y + box.height - 390), 450, 1.45);
  await film.click(panel.getByRole("button", { name: "Copy prompt" }), 450);
  await panel.getByRole("button", { name: "Copied" }).waitFor();
  await film.cut();
  await film.hold(600);
  await film.finish(1800);
}

export async function recordTour(browser: Browser, theme: TourTheme, path: string): Promise<void> {
  const appContext = await browser.newContext({
    viewport: APP,
    deviceScaleFactor: 2,
    colorScheme: theme,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const stageContext = await browser.newContext({ viewport: STAGE, deviceScaleFactor: 1 });
  try {
    const app = await appContext.newPage();
    const stage = await stageContext.newPage();
    await stage.setContent(stageDocument(theme));
    const film = new Film(stage, app);
    await perform(film, app, theme);
    film.save(path);
  } finally {
    await appContext.close();
    await stageContext.close();
  }
}
