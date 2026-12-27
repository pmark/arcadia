// A Lab site's pages in a real browser, in both looks: at 390 and 320 wide
// nothing scrolls sideways, every link is at least 44 px and text meets 4.5:1
// (axe-core's colour-contrast rule); at 1280 the front page has the
// reference's structure; the pages read without JavaScript, ask no other host
// than the borrowed piece's maker, and run none of the operator's text. Served
// by the Lab's Cloudflare stand-in; nothing is published.
import { expect, test, type Page } from "@playwright/test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import { buildSite, listFiles } from "../../templates/lab/scripts/build-site.mjs";
import { siteServer } from "../../templates/lab/scripts/serve-site.mjs";
import { labSiteFixture, PNG } from "../fixtures/labSiteFixture.mjs";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const LOOKS = ["newsprint", "night"] as const;
const servers: Record<string, { server: Server; at: string; pages: string[] }> = {};
// axe-core goes in as an inline script; the embeds' own CSP (script-src 'self') would refuse it.
test.use({ bypassCSP: true });

test.beforeAll(async () => {
  for (const look of LOOKS) {
    const lab = labSiteFixture({ look });
    buildSite(lab);
    const out = path.join(lab, "public-site");
    const server = siteServer(out);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const pages = listFiles(out)
      .filter((f: string) => f.endsWith("index.html") && !f.startsWith("pieces/") && !f.startsWith("play/"))
      .map((f: string) => `/${f.replace(/index\.html$/, "")}`);
    servers[look] = { server, at: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pages };
  }
});
test.afterAll(() => {
  for (const { server } of Object.values(servers)) {
    server.closeAllConnections();
    server.close();
  }
});

/** The maker's site, stood in for so nothing leaves this machine: it still offers the borrowed piece, and its embed says it is there. */
async function stubMaker(page: Page) {
  await page.route("https://maker.example/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/lab-site.json") return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ version: 1, pieces: [{ id: "tide", embed: { player: "embed/tide/player/" } }] }) });
    if (pathname.startsWith("/embed/")) return route.fulfill({ status: 200, contentType: "text/html", body: '<!doctype html><title>Tide Clock</title><main>Tide Clock by Juniper</main><script>parent.postMessage({ labEmbed: "player" }, "*")</script>' });
    return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
  });
}

for (const look of LOOKS) {
  for (const width of [390, 320]) {
    test(`${look} at ${width} wide: no sideways scroll, 44 px targets, 4.5:1 text, on every page`, async ({ page }) => {
      const { at, pages } = servers[look];
      await stubMaker(page);
      await page.setViewportSize({ width, height: 800 });
      expect(pages.length).toBeGreaterThan(20);
      for (const p of pages) {
        await page.goto(`${at}${p}`);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${p} scrolls sideways`).toBeLessThanOrEqual(0);
        const small = await page.$$eval("a, button", (els) =>
          els
            .filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden")
            .map((el) => ({ el: el.outerHTML.slice(0, 80), r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width < 44 || r.height < 44)
            .map(({ el, r }) => `${el} ${Math.round(r.width)}x${Math.round(r.height)}`)
        );
        expect(small, `${p} has targets under 44 px`).toEqual([]);
        await page.addScriptTag({ path: AXE });
        const contrast = await page.evaluate(async () => {
          const result = await (window as unknown as { axe: { run: (o: unknown) => Promise<{ violations: { nodes: { html: string; failureSummary: string }[] }[] }> } }).axe.run({ runOnly: ["color-contrast"] });
          return result.violations.flatMap((v) => v.nodes.map((n) => `${n.html.slice(0, 80)}: ${n.failureSummary}`));
        });
        expect(contrast, `${p} text under 4.5:1`).toEqual([]);
      }
    });
  }

  test(`${look} at 1280 wide: the front page has the reference's structure`, async ({ page }) => {
    await stubMaker(page);
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(`${servers[look].at}/`);
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
    const [mast, nav, large, medium, small1, small2, small3, foot] = await Promise.all(
      [".masthead", ".pages", '[data-size="large"]', '[data-size="medium"]', '[data-piece="trainer"]', '[data-piece="words"]', '[data-piece="shop"]', ".foot"].map(box)
    );
    // The name across the top, the pages under it on the right.
    expect(mast.y + mast.height).toBeLessThanOrEqual(nav.y + 1);
    expect(nav.x + nav.width).toBeGreaterThan(1280 - 120);
    // One large piece across two thirds, a medium beside it as tall, then a row of three below both.
    expect(large.width / (large.width + medium.width)).toBeGreaterThan(0.6);
    expect(Math.abs(large.y - medium.y)).toBeLessThan(2);
    expect(Math.abs(large.height - medium.height)).toBeLessThan(2);
    expect(medium.x).toBeGreaterThan(large.x + large.width - 1);
    for (const s of [small1, small2, small3]) {
      expect(s.y).toBeGreaterThanOrEqual(large.y + large.height - 1);
      expect(Math.abs(s.y - small1.y)).toBeLessThan(2);
    }
    expect(small1.x).toBeLessThan(small2.x);
    expect(small2.x).toBeLessThan(small3.x);
    // A footer that names the feed.
    expect(foot.y).toBeGreaterThan(small1.y);
    await expect(page.locator(".foot")).toContainText("Follow by feed reader: /feed.xml");
  });
}

test("the pages read without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await stubMaker(page);
  for (const p of servers.newsprint.pages) {
    await page.goto(`${servers.newsprint.at}${p}`);
    // A page's heading, or an embedded button's one link.
    await expect(page.locator("main h1, main h2, main .button").first(), p).toBeVisible();
  }
  await page.goto(`${servers.newsprint.at}/`);
  await expect(page.locator('[data-piece="rush"] h2')).toHaveText("Water Level Rush");
  await page.getByRole("link", { name: "Feed", exact: true }).click();
  await expect(page).toHaveURL(/\/feed\/$/);
  await context.close();
});

test("the site's own pages ask no other host but the borrowed piece's maker, and run none of the operator's text", async ({ page }) => {
  const asked = new Set<string>();
  page.on("request", (r) => asked.add(new URL(r.url()).host));
  const dialogs: string[] = [];
  page.on("dialog", (d) => (dialogs.push(d.message()), d.dismiss()));
  await stubMaker(page);
  for (const look of LOOKS) {
    const { at, pages } = servers[look];
    for (const p of pages) {
      await page.goto(`${at}${p}`);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran), p).toBeUndefined();
    }
    // The served font is the one that draws the text.
    expect(await page.evaluate(() => document.fonts.check('16px "Public Sans"') && [...document.fonts].some((f) => f.family.includes("Public Sans") && f.status === "loaded"))).toBe(true);
  }
  const own = new Set(Object.values(servers).map((s) => new URL(s.at).host));
  expect([...asked].filter((h) => !own.has(h))).toEqual(["maker.example"]);
  expect(dialogs).toEqual([]);
});
