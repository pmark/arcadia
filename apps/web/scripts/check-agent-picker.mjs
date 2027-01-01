/**
 * The room composer's @ agent picker by touch, in WebKit at iPhone widths
 * (320×568, 390×844), on the fixtures. Build first, then run from the repo root:
 *
 *   pnpm --filter arcadia-web build
 *   node apps/web/scripts/check-agent-picker.mjs
 *
 * It types a plain request and checks the draft keeps its words with no
 * suggestion chips, taps @ and checks all nine rows (insignia, name, specialty)
 * fit the screen, searches "programming" and "review code", taps Ellis and
 * checks "@Ellis" lands in the draft with the field focused and nothing sent.
 * Exit 1 when a step fails. SHOTS=<dir> writes a screenshot of each size.
 * It serves apps/web/dist through Playwright's request routing (no port is
 * opened) and opens `?source=fixtures`, so nothing real is read or written.
 */
import { webkit } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = process.env.DIST ?? join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const SHOTS = process.env.SHOTS ?? null;
const SIZES = [{ width: 320, height: 568 }, { width: 390, height: 844 }];
const FORM = '[data-composer="room"] form.ask-composer';
const NINE = ["Rowan", "Iris", "Mira", "Ellis", "Nadia", "Sage", "Quinn", "Clara", "Vida"];

let failed = 0;
const check = (size, what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} webkit ${size.width}px  ${what}${detail ? `: ${detail}` : ""}`);
};

async function run(browser, size) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: true });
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
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://app.test/?source=fixtures#/p/arcadia");
  const field = page.locator(`${FORM} textarea`);
  await field.waitFor();
  const sentBefore = await page.locator(".room-routed").count();

  const words = "Can you program the search? Review my code too.";
  await field.tap();
  await field.fill(words);
  check(size, "plain request keeps its words", (await field.inputValue()) === words);
  check(size, "no suggestion chips", (await page.locator(".ask-agent-hints").count()) === 0);

  await field.fill("Can you help?");
  await field.evaluate((el) => el.setSelectionRange(3, 3));
  await page.locator(`${FORM} .ask-mention-button`).tap();
  const rows = page.locator(`${FORM} .ask-mention-choice`);
  await rows.first().waitFor();
  const names = await rows.locator("strong").allTextContents();
  const labels = await rows.locator(".t-small").allTextContents();
  const insignias = await rows.locator('svg[aria-hidden="true"]').count();
  check(size, "nine names", JSON.stringify(names) === JSON.stringify(NINE), names.join(", "));
  check(size, "nine specialties and insignias", labels.length === 9 && labels.every(Boolean) && insignias === 9, `${labels.length} labels, ${insignias} insignias`);
  const search = page.locator(`${FORM} input[type="search"]`);
  check(size, "search field focused", await search.evaluate((el) => el === document.activeElement));
  const picker = await page.locator(`${FORM} .ask-mention-picker`).boundingBox();
  check(size, "picker inside the screen", !!picker && picker.x >= 0 && picker.x + picker.width <= size.width + 0.5 && picker.y >= 0, JSON.stringify(picker));
  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `agent-picker-webkit-${size.width}.png`) });
  }

  await search.fill("review code");
  check(size, "review code finds Sage", (await rows.first().innerText()).startsWith("Sage"));
  await search.fill("programming");
  const first = rows.first();
  check(size, "programming finds Ellis", (await first.innerText()).startsWith("Ellis"));
  await first.tap();
  await page.waitForFunction((sel) => document.querySelector(sel)?.value.includes("@Ellis"), `${FORM} textarea`, { timeout: 5000 }).catch(() => {});
  check(size, "tap inserts the mention", (await field.inputValue()) === "Can @Ellis you help?", await field.inputValue());
  check(size, "focus back in the draft", await field.evaluate((el) => el === document.activeElement));
  check(size, "picker closed", (await rows.count()) === 0);
  check(size, "nothing sent", (await page.locator(".room-routed").count()) === sentBefore);
  check(size, "no page errors", errors.length === 0, errors.join("; "));
  await context.close();
}

const browser = await webkit.launch();
for (const size of SIZES) await run(browser, size);
await browser.close();
console.log(failed ? `\n${failed} step(s) failed.` : "\nThe agent picker works by touch at every size.");
process.exit(failed ? 1 : 0);
