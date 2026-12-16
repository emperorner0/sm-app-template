/**
 * The animated tour at the top of README.md, recorded from the sample app.
 *
 * Each frame is composed on a stage page (camera, cursor, captions) from real
 * screenshots of the app, so a slow machine makes a take slower to record and
 * never choppier to watch. The last scene is the second copy of the app that
 * changed-app.ts builds, so the change it shows is real and running.
 *
 * The file holds, for each frame, only the rectangle that changed since the one
 * before. That rectangle is computed exactly and assembled here because img2webp
 * also keeps old pixels it judges close enough, which left faint copies of the
 * previous screen on flat white.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import { CHANGED_ORIGIN, LOADING_SELECTOR, ORIGIN } from "./sample-server";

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
/** The room the camera leaves around whatever it is asked to look at, on each side. */
const MARGIN = 24;
const WIDE: Camera = { scale: FRAME.width / APP.width, x: APP.width / 2, y: APP.height / 2 };
const SCOPE = "store=sample-store-a&from=2026-09-01&to=2026-09-28";

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The smallest rectangle, on even pixels as WebP places them, holding every change. */
async function changed(png: string): Promise<Box | null> {
  // Sent to the page as source, so no named helpers: the runner that loads this file would rename them.
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const paint = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true });
  if (!paint) throw new Error("No canvas to compare frames on.");
  paint.drawImage(image, 0, 0);
  const now = new Uint32Array(paint.getImageData(0, 0, image.width, image.height).data.buffer);
  const page = window as unknown as { previousFrame?: Uint32Array };
  const before = page.previousFrame;
  page.previousFrame = now;
  if (!before) return { x: 0, y: 0, width: image.width, height: image.height };
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  for (let at = 0; at < now.length; at++) {
    if (now[at] === before[at]) continue;
    const x = at % image.width;
    const y = (at - x) / image.width;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (right < 0) return null;
  const x = left - (left % 2);
  const y = top - (top % 2);
  return { x, y, width: right + 1 - x, height: bottom + 1 - y };
}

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
  <div id="window"><img id="base"></div>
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
  cursor: Point & { opacity: number };
  ripple: (Point & { progress: number }) | null;
  end: boolean;
};

function draw(scene: Scene) {
  // Sent to the page as source, so no named helpers: the runner that loads this file would rename them.
  const [base, caption, pointer, ring, end] = ["base", "caption", "cursor", "ripple", "end"].map(
    (id) => document.getElementById(id) as HTMLElement,
  ) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement];
  const { camera, cursor, ripple } = scene;
  base.style.transform = `translate(${camera.left}px, ${camera.top}px) scale(${camera.scale})`;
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
  end.style.opacity = scene.end ? "1" : "0";
}

class Film {
  private readonly frames: { png: Buffer; area: Box; ms: number }[] = [];
  private camera = WIDE;
  private caption = { text: "", opacity: 1 };
  private cursor = { x: APP.width * 0.62, y: APP.height * 0.8, opacity: 0 };
  private ripple: number | null = null;
  private end = false;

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

  private async frame(ms = TICK): Promise<void> {
    const at = (point: Point) => {
      const { scale, left, top } = place(this.camera);
      return { x: FRAME.x + left + point.x * scale, y: FRAME.y + top + point.y * scale };
    };
    await this.stage.evaluate(draw, {
      camera: place(this.camera),
      caption: this.caption,
      cursor: { ...at(this.cursor), opacity: this.cursor.opacity },
      ripple: this.ripple === null ? null : { ...at(this.cursor), progress: this.ripple },
      end: this.end,
    } satisfies Scene);
    const png = await this.stage.screenshot({ type: "png" });
    const area = await this.stage.evaluate(changed, png.toString("base64"));
    const last = this.frames.at(-1);
    if (!area && last) last.ms += ms;
    else this.frames.push({ png, area: area ?? { x: 0, y: 0, ...STAGE }, ms });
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
    await this.stage.evaluate(
      async (source) => {
        const image = document.getElementById("base") as HTMLImageElement;
        image.src = source;
        await image.decode();
      },
      await this.snap(),
    );
  }

  hold(ms: number): Promise<void> {
    return this.frame(ms);
  }

  /** The first caption is there from the first frame, which is what shows while the file loads. */
  async say(text: string): Promise<void> {
    if (!this.caption.text) {
      this.caption = { text, opacity: 1 };
      return;
    }
    await this.animate(150, (t) => (this.caption = { ...this.caption, opacity: 1 - t }));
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
              Math.min(FRAME.width / (target.width + 2 * MARGIN), FRAME.height / (target.height + 2 * MARGIN)),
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

  /** Cuts to the page scrolled so that an element sits this far below the top of the window. */
  async cutTo(target: Locator, offset: number): Promise<void> {
    const box = await boxOf(target);
    await this.app.evaluate(
      (delta) => window.scrollTo({ top: window.scrollY + delta, behavior: "instant" }),
      box.y - offset,
    );
    await settle(this.app);
    await this.cut();
  }

  async type(field: Locator, text: string): Promise<void> {
    for (let length = 3; length < text.length + 3; length += 3) {
      await field.fill(text.slice(0, length));
      await this.cut();
      await this.frame(70);
    }
  }

  finish(ms: number): Promise<void> {
    this.end = true;
    this.cursor = { ...this.cursor, opacity: 0 };
    return this.hold(ms);
  }

  save(path: string): void {
    const directory = mkdtempSync(join(tmpdir(), "readme-tour-"));
    const run = (command: string, args: string[]) => {
      const result = spawnSync(command, args, { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
      if (result.error) throw new Error(`The tour needs ${command} (macOS: brew install webp).`);
      if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${result.stderr.slice(0, 400)}`);
    };
    try {
      const frames = this.frames.flatMap(({ png, area, ms }, index) => {
        const name = join(directory, String(index).padStart(4, "0"));
        writeFileSync(`${name}.png`, png);
        const crop = ["-crop", area.x, area.y, area.width, area.height].map(String);
        run("cwebp", ["-quiet", "-q", "86", "-m", "6", "-sharp_yuv", ...crop, `${name}.png`, "-o", `${name}.webp`]);
        // Replaces its rectangle outright: nothing blended, nothing cleared.
        return ["-frame", `${name}.webp`, `+${ms}+${area.x}+${area.y}+0-b`];
      });
      // One argument per line in a file: a take has more frames than a command line holds.
      const argumentsFile = join(directory, "arguments.txt");
      writeFileSync(argumentsFile, [...frames, "-loop", "0", "-o", path].join("\n"));
      run("webpmux", [argumentsFile]);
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

/** The way back to SourceMedium's admin means nothing to a reader who has not signed up. */
export async function hideAdminLink(app: Page): Promise<void> {
  // By text, not by role: an open drawer takes the sidebar out of the accessibility tree.
  await app
    .locator("a", { hasText: "SourceMedium Admin" })
    .evaluateAll((links) => links.forEach((link) => ((link.closest("li") ?? link).style.display = "none")));
}

async function open(app: Page, path: string, origin = ORIGIN): Promise<void> {
  await app.goto(`${origin}${path}`, { waitUntil: "networkidle" });
  await app.locator("h1").first().waitFor({ state: "visible", timeout: 60_000 });
  await app.evaluate(() => document.fonts.ready);
  await hideAdminLink(app);
  await app.mouse.move(0, 0);
  await app.waitForTimeout(700);
}

/** Lets a change in the app land before it is photographed. */
async function settle(app: Page): Promise<void> {
  await app.waitForLoadState("networkidle");
  await app.waitForTimeout(600);
}

/** A target that puts exactly this part of the page in the frame, so no neighbor shows partway. */
function windowOn(left: number, right: number, top: number): Box {
  const height = ((right - left) * FRAME.height) / FRAME.width;
  return { x: left + MARGIN, y: top + MARGIN, width: right - left - 2 * MARGIN, height: height - 2 * MARGIN };
}

/** A band of the page as wide as an element, for a zoom that crops no line of it. */
const band = (box: Box, height: number, from = box.y): Box => ({ x: box.x, y: from, width: box.width, height });

async function perform(film: Film, app: Page): Promise<void> {
  // What it is.
  await open(app, `/overview?${SCOPE}`);
  await film.cut();
  await film.say("An open-source store dashboard your coding agent can change.");
  await film.hold(1900);

  // The ads themselves, beside what each one earned.
  await open(app, `/creatives?${SCOPE}`);
  const ads = app.getByRole("list", { name: "Ad creatives" }).getByRole("listitem");
  await film.cutTo(ads.first(), 70);
  await film.say("See which ads earn their spend.");
  const first = await boxOf(ads.first());
  const third = await boxOf(ads.nth(2));
  // Down to the changes under the second row of numbers, which costs a few pixels off the top of the pictures.
  await film.look(windowOn(first.x - MARGIN, third.x + third.width + MARGIN, first.y + 14), 700);
  await film.hold(1500);

  // Retention: the first six months, large enough to read.
  await open(app, "/retention?store=sample-store-a");
  const matrix = app.locator('[data-agent-component="CohortMatrix"]').locator("xpath=..");
  await film.cutTo(matrix, 70);
  await film.look("wide", 0);
  await film.say("Watch customers come back.");
  const table = await boxOf(matrix);
  const sixth = await boxOf(matrix.getByRole("columnheader", { name: "Month 6", exact: true }));
  await film.look(windowOn(table.x - MARGIN, sixth.x + sixth.width, table.y - 14), 800);
  await film.hold(1300);

  // What sets it apart: point at a card and say what to change.
  await open(app, `/overview?${SCOPE}`);
  const orders = app.locator('main [data-agent-target="Orders"]').first();
  await film.cutTo(orders, 250);
  await film.look("wide", 0);
  await film.say("Point at a card.");
  await film.click(app.getByRole("button", { name: "Vibe code" }), 450);
  const panel = app.getByRole("dialog", { name: "Vibe code" });
  await panel.waitFor();
  await settle(app);
  await film.cut();
  await film.click(panel.getByRole("button", { name: "Pick an element" }), 400);
  await app.getByRole("region", { name: "Pick a report element" }).waitFor();
  await settle(app);
  await film.cut();
  await film.point(orders, 550);
  await app.waitForTimeout(300);
  await film.cut();
  await film.hold(700);
  await film.click(orders, 60);
  await panel.waitFor();
  await settle(app);
  await film.cut();
  const field = panel.getByLabel("Your request");
  await film.say("Describe the change.");
  await film.click(field, 350);
  await film.away();
  const box = await boxOf(panel);
  await film.look(band(box, 390), 500, 1.5);
  await film.type(field, "Add new-customer revenue beside Orders.");
  await film.hold(300);
  await film.look(band(box, 390, box.y + box.height - 390), 350, 1.5);
  await film.click(panel.getByRole("button", { name: "Copy prompt" }), 400);
  await panel.getByRole("button", { name: "Copied" }).waitFor();
  await film.cut();
  await film.say("Paste it into your coding agent.");
  await film.hold(1200);
  await film.away();

  // The same spot, once that change is built: the new card sits where it was asked for.
  await open(app, `/overview?${SCOPE}`, CHANGED_ORIGIN);
  const beside = app.locator('main [data-agent-target="Orders"]').first();
  // A take without the new card must fail, not record an ending with nothing added.
  await app.locator('main [data-agent-target="New-customer revenue"]').first().waitFor();
  await film.cutTo(beside, 250);
  await film.look("wide", 0);
  await film.say("Your agent adds it.");
  await film.hold(700);
  // Orders, the new card in the middle, and the one after it.
  const start = await boxOf(beside);
  const end = await boxOf(app.locator('main [data-agent-target="Ad spend"]').first());
  await film.look(windowOn(start.x - MARGIN, end.x + end.width, start.y - 8), 800);
  await film.hold(1900);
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
  // A busy machine takes longer over each frame and still plays back the same.
  for (const context of [appContext, stageContext]) context.setDefaultTimeout(180_000);
  try {
    const app = await appContext.newPage();
    const stage = await stageContext.newPage();
    await stage.setContent(stageDocument(theme));
    const film = new Film(stage, app);
    await perform(film, app);
    film.save(path);
  } finally {
    await appContext.close();
    await stageContext.close();
  }
}
