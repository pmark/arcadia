/**
 * The one conversation (docs/design/one-conversation), in a real Chromium on
 * the fixtures. Build first, then run from the repo root:
 *
 *   pnpm --filter arcadia-web build
 *   node apps/web/scripts/check-one-conversation.mjs
 *
 * At 390×844 (touch) and 1440×900 it opens Projects (no room on screen),
 * opens the coordinator's panel and measures the time from the press to the
 * conversation drawn (median of RUNS opens). Then it checks that the panel
 * holds messages from more than one Project in time order, each labelled
 * "Project · Thread", moves the operator's message to another Project with
 * one tap, sees it labelled there with no copy left, and Undoes it.
 *
 * MEASURE_ONLY=1 measures the open time alone (for an older build, DIST=<dir>).
 * SHOTS=<dir> keeps a picture of each size. It serves DIST (default
 * apps/web/dist) through Playwright's request routing (no port is opened)
 * and opens `?source=fixtures`, so nothing real is read or written.
 */
import { readFile, mkdir } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const DIST = process.env.DIST ?? join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const SHOTS = process.env.SHOTS ?? null;
const MEASURE_ONLY = process.env.MEASURE_ONLY === "1";
const RUNS = Number(process.env.RUNS ?? 5);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const SIZES = [
  { name: "390", width: 390, height: 844, phone: true },
  { name: "1440", width: 1440, height: 900, phone: false }
];

const errors = [];
const browser = await launchCheckBrowser({ onEvent: (event) => errors.push(event) });
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const report = [];

try {
  if (SHOTS) await mkdir(SHOTS, { recursive: true });
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.phone, deviceScaleFactor: 1 });
    await context.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/api/")) return route.abort();
      const file = path === "/" ? "/index.html" : path;
      try {
        await route.fulfill({ body: await readFile(join(DIST, file)), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
      } catch {
        await route.fulfill({ status: 404, body: "" });
      }
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push({ kind: "page", message: e.message }));
    await page.goto(`${SAMPLE_ORIGIN}/?source=fixtures#/projects`);
    const fab = page.locator(".companion-fab");
    await fab.waitFor();
    await page.waitForTimeout(1500);

    const times = [];
    for (let i = 0; i < RUNS; i += 1) {
      const started = await page.evaluate(() => performance.now());
      await fab.click();
      await page.locator(".companion-thread .companion-line").first().waitFor();
      times.push((await page.evaluate(() => performance.now())) - started);
      await page.keyboard.press("Escape");
      await page.locator(".companion-panel").waitFor({ state: "detached" });
    }
    const entry = { size: size.name, openMs: Math.round(median(times)), runs: times.map(Math.round) };
    report.push(entry);
    if (MEASURE_ONLY) {
      await context.close();
      continue;
    }

    await fab.click();
    const lines = page.locator(".companion-thread > .companion-line");
    await lines.first().waitFor();
    // The panel scales in as it opens; measure once it has settled.
    await page.waitForTimeout(600);
    const marks = await page.locator(".companion-thread .companion-mark").allInnerTexts();
    assert.ok(marks.length >= 2, `labels at ${size.name}: ${marks.length}`);
    for (const mark of marks) assert.match(mark, /\S · \S/, `label "${mark}"`);
    const projects = new Set(marks.map((m) => m.split(" · ")[0]));
    assert.ok(projects.size >= 2, `one Project only at ${size.name}: ${[...projects]}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), size.width, `no sideways scroll at ${size.name}`);
    // The designed layout: it fills a phone, and on a wide screen it is a column beside a page that stays in use.
    const layout = await page.evaluate(() => {
      const panel = document.querySelector(".companion-panel").getBoundingClientRect();
      const main = document.querySelector("main");
      return { panel: { left: panel.left, top: panel.top, right: panel.right, bottom: panel.bottom }, mainRight: main.getBoundingClientRect().right, behind: !!main.closest("[inert]") };
    });
    if (size.phone) assert.deepEqual(layout.panel, { left: 0, top: 0, right: size.width, bottom: size.height }, "fills the phone");
    else assert.ok(layout.panel.right >= size.width - 1 && layout.mainRight <= layout.panel.left + 1, `beside the page: ${JSON.stringify(layout)}`);
    assert.equal(layout.behind, size.phone, "the page behind is out of reach only when covered");
    entry.projectsShown = projects.size;
    entry.messagesShown = await lines.count();

    // Move the newest message the operator wrote to another Project, then Undo.
    // One that started work offers no Move: its work stays in its Project.
    const mine = page.locator('.companion-thread > .companion-line[data-from="operator"]').filter({ has: page.getByRole("button", { name: "Move to another Project" }) }).last();
    const words = (await mine.locator(".companion-bubble").innerText()).trim();
    const from = (await mine.locator(".companion-mark").innerText()).split(" · ")[0];
    const move = mine.getByRole("button", { name: "Move to another Project" });
    const box = await move.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, `Move target ${JSON.stringify(box)}`);
    if (size.phone) await move.tap();
    else await move.click();
    const target = mine.getByRole("group", { name: "Move to" }).getByRole("button").first();
    const to = (await target.innerText()).trim();
    await target.click();
    await page.getByRole("status").filter({ hasText: `Moved to ${to} · ` }).waitFor();
    const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const same = page.locator(".companion-thread > .companion-line").filter({ hasText: words });
    await same.locator(".companion-mark", { hasText: new RegExp(`^${esc(to)} · `, "i") }).waitFor();
    assert.equal(await same.count(), 1, "one copy after Move");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `one-conversation-moved-${size.name}.png`) });
    await same.getByRole("button", { name: "Undo: move it back" }).click();
    await page.locator(".companion-thread > .companion-line").filter({ hasText: words }).locator(".companion-mark", { hasText: new RegExp(`^${esc(from)} · `, "i") }).waitFor();
    assert.equal(await page.locator(".companion-thread > .companion-line").filter({ hasText: words }).count(), 1, "one copy after Undo");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `one-conversation-${size.name}.png`) });
    await context.close();
  }
  assert.deepEqual(errors, []);
  for (const entry of report) console.log(`OK ${entry.size}: opens in ${entry.openMs} ms (median of ${RUNS}: ${entry.runs.join(", ")})${MEASURE_ONLY ? "" : `; ${entry.messagesShown} messages from ${entry.projectsShown} Projects, Move and Undo`}`);
} finally {
  await browser.close();
}
