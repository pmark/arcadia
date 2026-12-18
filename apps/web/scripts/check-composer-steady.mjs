/**
 * The room's composer stays put (the Relay chat entry jumping, 2026-12-18):
 * a recorded replay in real browsers, on the fixtures. Build first, then run
 * from the repo root:
 *
 *   pnpm --filter arcadia-web build
 *   node apps/web/scripts/check-composer-steady.mjs
 *
 * At a narrow phone (360×640, 390×844) and a desk (1280×800), in Chromium and
 * WebKit, it opens a Project's room, puts the field in use (an "About" chip
 * on it, focused) and samples the bottom edge of the field's row
 * (`.room-composer .ask-composer`) on every settled frame while it plays what
 * used to move it:
 *
 *   1st letter  the prompt goes as the first letter comes: the field keeps its height
 *   typing      a message long enough to wrap, one character at a time
 *   sending     Enter: the pair just sent appears above the field, its chip goes
 *   streaming   a reply growing above the field, 24 steps
 *   live        the room's live parts above changing (a row in, a row out)
 *   folding     the pair just sent folds away (the page hidden and back)
 *   keyboard    the viewport shrinking by a phone keyboard and back
 *               (Chromium, as Android does with interactive-widget=resizes-content;
 *               iOS Safari's own keyboard can't be driven from here)
 *
 * A step passes when the field's bottom edge never moves more than 1.5 px
 * from where it was when the step began (a wrapping message grows the field
 * upward); the keyboard step passes when the field is on
 * screen while it is open and back on the same pixel once it closes. Exit
 * status 1 when a step fails. SHOTS=<dir> writes a screenshot of each size;
 * TRACE=<file> writes every step's frames as JSON.
 * It serves apps/web/dist through Playwright's request routing (no port is
 * opened) and opens `?source=fixtures`, so nothing real is read or written.
 */
import { chromium, webkit } from "@playwright/test";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = process.env.DIST ?? join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const SHOTS = process.env.SHOTS ?? null;
// TRACE=<file> writes every step's frames (the field's bottom edge, from where it began) as JSON.
const TRACE = process.env.TRACE ?? null;
const traces = [];
const SIZES = [
  { name: "phone-360", width: 360, height: 640, phone: true },
  { name: "phone-390", width: 390, height: 844, phone: true },
  { name: "desk-1280", width: 1280, height: 800, phone: false }
];
// WebKit scrolls by whole pixels under a layout measured in fractions: a pixel and a half is rounding, not a move.
const TOLERANCE = 1.5;
const FIELD = ".room-composer .ask-composer";

const results = [];
let failed = 0;

async function open(browser, size) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 1,
    hasTouch: size.phone,
    isMobile: size.phone && browser.browserType().name() === "chromium"
  });
  const page = await context.newPage();
  await page.route("http://app.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = path === "/" ? "/index.html" : path;
    try {
      await route.fulfill({ body: await readFile(join(DIST, file)), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    } catch {
      await route.fulfill({ status: 404, body: "" });
    }
  });
  page.on("pageerror", (e) => record(size, browser, "page", false, `page error: ${e.message}`));
  await page.goto("http://app.test/?source=fixtures#/p/arcadia");
  await page.waitForSelector(FIELD);
  await page.waitForTimeout(1600);
  // Where the field's top is on every settled frame. A frame in which the page
  // changed is skipped: a read in requestAnimationFrame would see a layout the
  // app hasn't settled yet (its ResizeObservers run later in that frame,
  // before paint). A move the app failed to pay back stays on screen, so the
  // next frame reads it.
  await page.evaluate((sel) => {
    window.__tops = [];
    let dirty = false;
    new MutationObserver(() => (dirty = true)).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    const tick = () => {
      const el = document.querySelector(sel);
      if (!dirty && el) window.__tops.push(el.getBoundingClientRect().bottom);
      dirty = false;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, FIELD);
  return { context, page };
}

const top = (page) => page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().bottom, FIELD);
const frames = async (page, n = 3) => {
  for (let i = 0; i < n; i++) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
};

/** Plays one step and reports the field's largest move from where it began. */
async function step(page, size, browser, name, play) {
  await frames(page);
  const start = await top(page);
  await page.evaluate(() => (window.__tops = []));
  await play();
  await frames(page, 4);
  const tops = await page.evaluate(() => window.__tops);
  tops.push(await top(page));
  const worst = Math.max(...tops.map((t) => Math.abs(t - start)));
  traces.push({ browser: browser.browserType().name(), size: size.name, step: name, moves: tops.map((t) => +(t - start).toFixed(2)) });
  record(size, browser, name, worst <= TOLERANCE, `moved at most ${worst.toFixed(1)} px over ${tops.length} frames`);
}

function record(size, browser, name, ok, detail) {
  const line = `${browser.browserType().name().padEnd(8)} ${size.name.padEnd(9)} ${name.padEnd(10)} ${ok ? "ok  " : "FAIL"} ${detail}`;
  results.push(line);
  if (!ok) failed++;
  console.log(`  ${line}`);
}

async function run(browser, size) {
  const { context, page } = await open(browser, size);
  const field = page.locator(`${FIELD} textarea`);
  // In use, as an operator has it: an "Ask about this" chip on it, the field focused and on screen.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("arcadia:composer-about", { detail: { slug: "arcadia", about: { kind: "topic", id: "x" }, label: "A long title for the thing this is about" } }))
  );
  await field.focus();
  await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await frames(page);

  // The first letter replaces the prompt (two lines on a phone): the field keeps its height.
  const tall = () => page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().height, FIELD);
  const empty = await tall();
  await field.press("W");
  await frames(page);
  const typed = await tall();
  record(size, browser, "1st letter", Math.abs(typed - empty) <= TOLERANCE, `field ${empty.toFixed(1)} px tall empty, ${typed.toFixed(1)} px with a letter`);
  await field.press("Backspace");
  await frames(page);

  await step(page, size, browser, "typing", () => field.pressSequentially("Where does the composer go when I type a longer message, one that wraps onto a second line and a third?", { delay: 10 }));

  await step(page, size, browser, "sending", async () => {
    await field.press("Enter");
    await page.waitForSelector(".room-routed");
    await page.waitForTimeout(600);
  });

  await step(page, size, browser, "streaming", async () => {
    for (let i = 0; i < 24; i++) {
      await page.evaluate((i) => {
        const pair = document.querySelector(".room-routed");
        let grow = pair.querySelector("[data-replay-reply]");
        if (!grow) {
          grow = document.createElement("p");
          grow.setAttribute("data-replay-reply", "");
          pair.append(grow);
        }
        grow.textContent += `Word ${i} of a reply arriving a few words at a time, the way a coordinator's answer streams in. `;
      }, i);
      await page.waitForTimeout(40);
    }
  });

  await step(page, size, browser, "live", async () => {
    await page.evaluate(() => {
      const row = document.createElement("div");
      row.setAttribute("data-replay-live", "");
      row.style.height = "96px";
      document.querySelector(".project-head").after(row);
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => document.querySelector("[data-replay-live]").remove());
    await page.waitForTimeout(200);
  });

  await step(page, size, browser, "folding", async () => {
    await page.evaluate(() => document.querySelector("[data-replay-reply]")?.remove());
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(400);
  });

  if (size.phone && browser.browserType().name() === "chromium") {
    const before = await top(page);
    const keyboard = Math.round(size.height * 0.42);
    await page.setViewportSize({ width: size.width, height: size.height - keyboard });
    await page.waitForTimeout(300);
    const open = await page.evaluate((sel) => {
      const r = document.querySelector(sel).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: window.innerHeight };
    }, FIELD);
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(300);
    const after = await top(page);
    const shown = open.top >= 0 && open.bottom <= open.height;
    const back = Math.abs(after - before);
    record(size, browser, "keyboard", shown && back <= TOLERANCE, `${shown ? "on screen" : "hidden"} while open; ${back.toFixed(1)} px from before once closed`);
  }

  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `composer-${browser.browserType().name()}-${size.name}.png`) });
  }
  await context.close();
}

for (const type of [chromium, webkit]) {
  const browser = await type.launch();
  for (const size of SIZES) await run(browser, size);
  await browser.close();
}
if (TRACE) await writeFile(TRACE, JSON.stringify(traces));
console.log(failed ? `\n${failed} step(s) moved the field.` : "\nThe field stayed put in every step.");
process.exit(failed ? 1 : 0);
