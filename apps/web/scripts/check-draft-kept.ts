/**
 * A half-written message on the one calm screen, in a real browser against the real server.
 *
 * Each case starts its own Operator app (server/serve.ts) on a temporary state folder and opens the calm screen
 * (`?one=1`) in a phone-sized Chromium. Every project, request and word is invented and labelled SAMPLE.
 *
 *   reload       the words survive a reload
 *   offline      the connection drops while typing and comes back: nothing is moved, replaced or lost
 *   update       the host comes back on newer code: the page doesn't reload itself over the words, and after
 *                the operator's own reload onto the new build the words are back
 *   arrivals     requests that arrive while typing wait behind a small count; an urgent one is named beside
 *                the box, never over it, and the cursor and words stay put
 *   two tabs     two tabs about different subjects keep each one's words with its own subject across reloads
 *
 * The urgent request is made urgent by rewriting the host's order on its way to the page (level 1, as triage
 * gives harm happening now), because no sample source can report real harm. The "newer code" is the app-update
 * read rewritten the same way; the build itself is the same one. Neither proves anything about a real phone.
 *
 * Run from the repository root, after building arcadia-web:
 *   (cd apps/web && node scripts/build-tokens.mjs && npx vite build)
 *   node --import tsx apps/web/scripts/check-draft-kept.ts [part of a case's name]
 *
 * All cases run even when one fails; the exit code is 1 if any did.
 * ARCADIA_PROOF_DIR=<folder> also saves pictures there. CHROME_PATH names a browser when Playwright has none of its own.
 */
import assert from "node:assert/strict";
import { chromium, devices, expect, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { serveOperatorApp } from "../server/serve.ts";

const PROJECT = "sample-garden";
const OTHER = "sample-orchard";
const proof = process.env.ARCADIA_PROOF_DIR;
if (proof) mkdirSync(proof, { recursive: true });
const own = chromium.executablePath();
const browser = await chromium.launch(existsSync(own) ? {} : { executablePath: process.env.CHROME_PATH });

async function world() {
  const root = mkdtempSync(join(tmpdir(), "arcadia-draft-kept-"));
  const cleanups: (() => Promise<unknown> | void)[] = [() => rmSync(root, { recursive: true, force: true })];
  const close = async () => {
    for (const clean of cleanups.splice(0).reverse()) await clean();
  };
  try {
    const state = join(root, "state");
    const api = new LoopApi(state, {});
    for (const [slug, title] of [[PROJECT, "SAMPLE Garden"], [OTHER, "SAMPLE Orchard"]]) {
      const repo = join(root, slug);
      mkdirSync(join(repo, ".git"), { recursive: true });
      api.registerProject({ slug, title, repoPath: repo });
    }
    const served = await serveOperatorApp({ api, stateDir: state, port: 0, log: () => {}, env: { ARCADIA_OPERATOR_APP: "1" } });
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          served.server.close(() => resolve());
          served.server.closeAllConnections();
        })
    );
    const context = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "block", reducedMotion: "reduce" });
    cleanups.push(() => context.close());
    // tsx names functions through a helper the page doesn't have.
    await context.addInitScript({ content: "globalThis.__name = (fn) => fn;" });
    const tab = async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      return page;
    };
    return {
      api,
      context,
      tab,
      close,
      url: `${served.url}?one=1&world=0#/`,
      ask: (question: string) =>
        api.raiseCoordinatorCard(PROJECT, { question, body: "SAMPLE body.", options: [{ label: "SAMPLE yes", consequence: "SAMPLE." }, { label: "SAMPLE no", consequence: "SAMPLE." }] }).card
    };
  } catch (error) {
    await close();
    throw error;
  }
}
type World = Awaited<ReturnType<typeof world>>;

const box = (page: Page) => page.locator(".one-dock textarea");
const front = (page: Page) => page.locator(".one-front h1").first();
/** The phone comes back to the front: the app reads the host again. */
const wake = (page: Page) => page.evaluate(() => dispatchEvent(new Event("online")));
async function open(w: World, page: Page) {
  await page.goto(w.url);
  await expect(box(page)).toBeVisible();
}
async function write(page: Page, words: string) {
  await box(page).click();
  await page.keyboard.type(words);
}
async function picture(page: Page, name: string) {
  if (proof) await page.screenshot({ path: join(proof, `${name}.png`) });
}

const cases: [string, () => Promise<string>][] = [];
const check = (name: string, run: (w: World) => Promise<string>) =>
  cases.push([
    name,
    async () => {
      const w = await world();
      try {
        return await run(w);
      } finally {
        await w.close();
      }
    }
  ]);

check("reload", async (w) => {
  const page = await w.tab();
  await open(w, page);
  await write(page, "SAMPLE half a thought");
  await page.reload();
  await expect(box(page)).toHaveValue("SAMPLE half a thought");
  return "the words came back after a reload";
});

check("offline", async (w) => {
  const page = await w.tab();
  await open(w, page);
  await write(page, "SAMPLE typed online");
  await w.context.setOffline(true);
  await page.evaluate(() => dispatchEvent(new Event("offline")));
  await page.keyboard.type(", then offline");
  // Arcadia can't be reached: the screen says so, and the words stay where they are.
  await expect(front(page)).toHaveText(/can't be reached|Checking for current work|One moment/);
  await expect(box(page)).toHaveValue("SAMPLE typed online, then offline");
  await expect(box(page)).toBeFocused();
  await w.context.setOffline(false);
  await wake(page);
  await expect(front(page)).toHaveText(/Nothing needs you/);
  await expect(box(page)).toHaveValue("SAMPLE typed online, then offline");
  await expect(box(page)).toBeFocused();
  await page.reload();
  await expect(box(page)).toHaveValue("SAMPLE typed online, then offline");
  return "the connection dropped and came back, and the words were neither moved nor replaced; a reload kept them";
});

check("update", async (w) => {
  const page = await w.tab();
  let running = "a000001";
  await page.route("**/app/update", (route) =>
    route.fulfill({ json: { on: true, running, latest: "b000002", behind: running === "a000001" ? 1 : 0, state: running === "a000001" ? "behind" : "current", waitingOn: [] } })
  );
  await open(w, page);
  await write(page, "SAMPLE words before the update");
  await page.evaluate(() => Object.assign(window, { sameLoad: true }));
  // The host restarts onto newer code; the page sees it on its next read.
  running = "b000002";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(5_000); // more than two of the page's own reload tries (every 2 s)
  assert.equal(await page.evaluate(() => (window as unknown as { sameLoad?: boolean }).sameLoad), true, "the page reloaded itself over unsent words");
  await expect(box(page)).toHaveValue("SAMPLE words before the update");
  // The operator's own press: the page reloads onto the new build.
  const updated = page.locator(".update-button").first();
  if (await updated.isVisible()) await updated.click();
  else await page.reload();
  await page.waitForFunction(() => !(window as unknown as { sameLoad?: boolean }).sameLoad);
  await expect(box(page)).toHaveValue("SAMPLE words before the update");
  return "the page held its reload over the words, and after reloading onto the new build they were back";
});

check("arrivals", async (w) => {
  const page = await w.tab();
  let urgentId: string | null = null;
  await page.route((url) => url.pathname === "/api/v1/work-priority", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { ranked?: { target: { kind: string; id: string }; level?: number | null }[] } | null;
    for (const item of body?.ranked ?? []) if (item.target.kind === "card" && item.target.id === urgentId) item.level = 1;
    await route.fulfill({ response, json: body });
  });
  await open(w, page);
  await expect(front(page)).toHaveText("Nothing needs you.");
  await write(page, "SAMPLE a message being written");
  const before = await box(page).boundingBox();
  w.ask("SAMPLE Should the sign be blue?");
  await wake(page);
  await expect(page.locator(".one-new-count")).toHaveText("1 new request");
  await expect(front(page)).toHaveText("Something new is waiting.");
  // Not in front, not in the list: nowhere on the page but the count.
  await expect(page.locator("main")).not.toContainText("sign be blue");
  await expect(page.locator(".one-urgent")).toHaveCount(0);
  urgentId = w.ask("SAMPLE Is the booking page down for clients?").id;
  await wake(page);
  await expect(page.locator(".one-new-count")).toHaveText("2 new requests");
  const warning = page.locator(".one-urgent");
  await expect(warning).toHaveText(/Urgent: SAMPLE Is the booking page down for clients\?/);
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("SAMPLE a message being written");
  await picture(page, "arrivals-urgent");
  // Beside the words, never over them: no overlap, and the middle of the box is still the box.
  const field = (await box(page).boundingBox())!;
  const told = (await warning.boundingBox())!;
  const apart = told.y + told.height <= field.y || told.y >= field.y + field.height || told.x + told.width <= field.x || told.x >= field.x + field.width;
  assert.ok(apart, `the warning ${JSON.stringify(told)} overlaps the box ${JSON.stringify(field)}`);
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, { x: field.x + field.width / 2, y: field.y + field.height / 2 });
  assert.equal(hit, "TEXTAREA", "something lies over the middle of the box");
  assert.ok(before && Math.abs(field.x - before.x) < 1.5 && Math.abs(field.width - before.width) < 1.5, "the box moved sideways or changed width");
  await page.locator(".one-new-count").click();
  await expect(front(page)).not.toHaveText("Something new is waiting.");
  await expect(box(page)).toHaveValue("SAMPLE a message being written");
  return "two arrivals waited behind the count; the urgent one was named above the box, apart from it, with the cursor and words unchanged";
});

check("two tabs", async (w) => {
  const subject = (slug: string, id: string, label: string) => ({ slug, about: { kind: "topic", id }, label });
  const mine = subject(PROJECT, "sample-sign", "SAMPLE the sign");
  const theirs = subject(OTHER, "sample-fence", "SAMPLE the fence");
  const a = await w.tab();
  const b = await w.tab();
  await open(w, a);
  await open(w, b);
  // Each tab is given its subject the way the screen keeps it, then reloaded to read it back.
  const choose = (page: Page, chosen: typeof mine) =>
    page.evaluate((s) => {
      sessionStorage.setItem("arcadia.one.about", JSON.stringify(s));
      localStorage.setItem("arcadia.one.about", JSON.stringify(s));
    }, chosen);
  await choose(a, mine);
  await a.reload();
  await expect(a.locator(".one-dock .ask-about-text")).toHaveText(mine.label);
  await write(a, "SAMPLE words about the sign");
  await choose(b, theirs);
  await b.reload();
  await expect(b.locator(".one-dock .ask-about-text")).toHaveText(theirs.label);
  await expect(box(b)).toHaveValue("");
  await write(b, "SAMPLE words about the fence");
  // B wrote last, and its subject is now the device's. A reload of either keeps its own pair.
  await a.reload();
  await expect(a.locator(".one-dock .ask-about-text")).toHaveText(mine.label);
  await expect(box(a)).toHaveValue("SAMPLE words about the sign");
  await b.reload();
  await expect(b.locator(".one-dock .ask-about-text")).toHaveText(theirs.label);
  await expect(box(b)).toHaveValue("SAMPLE words about the fence");
  // A third tab, opened afresh, takes the last subject with its own words, never the other tab's.
  const c = await w.tab();
  await open(w, c);
  await expect(c.locator(".one-dock .ask-about-text")).toHaveText(theirs.label);
  await expect(box(c)).toHaveValue("SAMPLE words about the fence");
  return "each tab kept its words with its own subject across reloads; a fresh tab paired the last subject with its own words";
});

const only = process.argv[2];
let failed = 0;
for (const [name, run] of cases) {
  if (only && !name.includes(only)) continue;
  try {
    console.log(`PASS ${name}: ${await run()}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message.split("\n").slice(0, 6).join("\n") : String(error)}`);
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
