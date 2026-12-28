// Build arcadia-web first. This checks the built app's protected focus (F01) with sample data and opens no port.
//
// For one step in each sample Project (each Project's room), in the light and dark schemes, at phone and laptop sizes:
// "Protect this focus" on the Focus Board makes the whole page one solid view. No board text, merge button, badge,
// companion, catch-up or notice is in the page; every point of the screen is the protected view's own opaque canvas;
// a reload keeps it, and only "End focus" ends it.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { launchCheckBrowser } from "./check-browser.mjs";

const built = process.env.ARCADIA_WEB_DIST ? pathToFileURL(`${process.env.ARCADIA_WEB_DIST}/`) : new URL("../dist/", import.meta.url);
const shots = process.env.SHOTS ?? null;
if (shots) mkdirSync(shots, { recursive: true });
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  laptop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }
};
// One open step from each sample Project.
const STEPS = { arcadia: "AR-1", ppn: "PPN-1", midi: "MO-1", numbertrek: "NT-1" };
const SCHEMES = ["light", "dark"];
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };

const browser = await launchCheckBrowser();
let checked = 0;
try {
  for (const [size, options] of Object.entries(SIZES)) {
    for (const scheme of SCHEMES) {
      for (const [project, code] of Object.entries(STEPS)) {
        const context = await browser.newContext({ ...options, colorScheme: scheme, reducedMotion: "reduce" });
        await context.addInitScript((saved) => {
          try { localStorage.setItem("scheme", saved); } catch { /* the emulated scheme still applies */ }
        }, scheme);
        await context.route("http://app.test/**", async (route) => {
          const { pathname } = new URL(route.request().url());
          const file = pathname === "/" ? "/index.html" : pathname;
          try {
            await route.fulfill({ body: await readFile(new URL(`.${file}`, built)), contentType: types[extname(file)] ?? "application/octet-stream" });
          } catch {
            await route.fulfill({ status: 404 });
          }
        });
        const page = await context.newPage();
        const where = `${size} ${scheme} ${project}`;
        await page.goto(`http://app.test/?source=fixtures&world=0#/focus/${code}`);
        await page.getByRole("button", { name: "Protect this focus" }).click();
        await page.locator(".protected-focus h1").waitFor();
        await page.waitForTimeout(400);
        await solid(page, where);
        if (shots) await page.screenshot({ path: join(shots, `${size}-${scheme}-${project}.png`) });
        // The rest shows only when asked, and asking still covers everything.
        assert.equal(await page.getByRole("region", { name: "Everything else" }).count(), 0, `${where}: the rest stays hidden until asked`);
        await page.getByRole("button", { name: "Check status" }).click();
        const rows = page.getByRole("list", { name: "Other project commitments" }).getByRole("listitem");
        assert.equal(await rows.count(), 4, `${where}: one row for each other project, including the project outside the Focus Board`);
        for (const row of await rows.all()) {
          assert.match(await row.innerText(), /Current commitment unknown · Owner unknown · Last verified change unknown · Next checkpoint unknown/, `${where}: fixtures have no verified host read`);
        }
        assert.equal(await page.locator(".protected-focus").evaluate((view) => view.scrollWidth <= view.clientWidth), true, `${where}: status fits without horizontal scrolling`);
        await solid(page, `${where} with the rest shown`);
        await page.getByRole("button", { name: "Hide status" }).click();
        assert.equal(await rows.count(), 0, `${where}: hiding status removes the rows`);
        // Reloading, even at another place, keeps it.
        await page.goto("http://app.test/?source=fixtures&world=0#/projects");
        await page.locator(".protected-focus h1").waitFor();
        await solid(page, `${where} after reload`);
        await page.getByRole("button", { name: "End focus" }).click();
        assert.equal(await page.locator(".protected-focus").count(), 0, `${where}: End focus ends it`);
        await page.locator(".chrome").waitFor();
        await context.close();
        checked += 1;
      }
    }
  }
  console.log(`Protected focus: ${checked} views (4 Project rooms × light and dark × phone and laptop) were solid, kept through reload and ended only by End focus.`);
} finally {
  await browser.close();
}

/** Nothing of the app in or around the protected view, and every point on screen is its own opaque canvas. */
async function solid(page, where) {
  const report = await page.evaluate(() => {
    const view = document.querySelector(".protected-focus");
    const around = [".chrome", ".places", ".nav-badge", ".corner", ".merge-dock", ".one", ".focus", ".zen", "canvas", "dialog", "[aria-live]", "[role='status']", "[role='alert']"]
      .filter((selector) => document.querySelector(selector));
    const rootChildren = [...document.getElementById("root").children].map((element) => element.className);
    const background = getComputedStyle(view).backgroundColor;
    const misses = [];
    const { innerWidth: width, innerHeight: height } = window;
    for (let x = 1; x < width; x += Math.max(8, Math.floor(width / 24))) {
      for (let y = 1; y < height; y += Math.max(8, Math.floor(height / 24))) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !view.contains(hit)) misses.push(`${x},${y}:${hit?.tagName ?? "none"}.${hit?.className ?? ""}`);
      }
    }
    const box = view.getBoundingClientRect();
    return { around, rootChildren, background, misses: misses.slice(0, 5), box: [box.left, box.top, box.width, box.height], width, height, text: document.body.innerText };
  });
  assert.deepEqual(report.around, [], `${where}: nothing of the app is drawn around the focus`);
  assert.ok(report.rootChildren.length === 1 && report.rootChildren[0].includes("protected-focus"), `${where}: the focus is the page's only view (${report.rootChildren.join(" | ")})`);
  assert.match(report.background, /^rgb\(\d+, \d+, \d+\)$/, `${where}: the canvas is opaque (${report.background})`);
  assert.deepEqual(report.misses, [], `${where}: every point on screen is the focus view`);
  assert.deepEqual(report.box, [0, 0, report.width, report.height], `${where}: the view fills the screen`);
  assert.doesNotMatch(report.text, /Merge|Catch me up|Focus Board|Today.s brief/, `${where}: no board text, merge button or notice`);
}
