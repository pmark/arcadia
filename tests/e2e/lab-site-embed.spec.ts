// A Lab's pieces on another site's page, in a real browser: one pasted line of
// /embed.js makes a player, card, banner or button; each fits at 390 and 1280
// wide, two on one page don't clash, and the host page's own styles don't bend
// them. The player starts only when pressed and names its maker. A piece with
// embedding off can't be framed from another address, with more than 100 such
// pieces on the site. The site is served by the Lab's Cloudflare stand-in
// (templates/lab/scripts/serve-site.mjs) on 127.0.0.1, the host page on
// localhost; nothing is published.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSite } from "../../templates/lab/scripts/build-site.mjs";
import { siteServer } from "../../templates/lab/scripts/serve-site.mjs";

const OFF = Array.from({ length: 101 }, (_, i) => `quiet-${i + 1}`);
const SHOWS = ["player", "card", "banner", "button"] as const;
// A host page whose styles reach every element, its frames included, as hard as CSS can.
const HOSTILE = `<style>
  * { font: italic 40px/3 serif !important; color: red !important; box-sizing: content-box !important; }
  p { margin: 0; padding: 8px; }
  iframe { border: 9px solid red !important; width: 50px !important; height: 20px !important; transform: scale(0.5) !important; opacity: 0.2 !important; position: absolute !important; max-width: 10px !important; }
</style>`;
const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

function makeLab(): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-embed-e2e-")), "lab");
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  const pieces = [{ id: "comet", shown: true, type: "game" }, { id: "tide", shown: true, type: "toy" }, ...OFF.map((id) => ({ id, shown: true, embed: false }))];
  put("site/site.json", JSON.stringify({ version: 1, name: "Juniper's Lab", maker: "Juniper", pieces }));
  for (const [id, title] of [["comet", "Pocket Comet"], ["tide", "Tide Clock"], ...OFF.map((id) => [id, id])]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title, about: `About ${title}.` }));
    put(`experiments/${id}/index.html`, `<!doctype html><title>${title}</title><p id="running">${title} is running</p><script>window.started = Date.now()</script>`);
  }
  const report = buildSite(dir);
  if (report.shown.length !== 103) throw new Error(`built ${report.shown.length} pieces: ${report.left.join("; ")}`);
  return path.join(dir, "public-site");
}

async function listen(server: Server, host: string): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return `http://${host === "127.0.0.1" ? "127.0.0.1" : "localhost"}:${(server.address() as AddressInfo).port}`;
}

let site: Server;
let away: Server;
let at: string;
let elsewhere: string;

test.beforeAll(async () => {
  site = siteServer(makeLab());
  at = await listen(site, "127.0.0.1");
  // Another address. /?lines=comet:card,tide:card pastes those lines; /frame?src=… frames one address of the site.
  away = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    res.writeHead(200, { "content-type": "text/html" });
    if (url.pathname === "/frame") return res.end(`<!doctype html><title>Framed</title><iframe id="f" src="${at}${url.searchParams.get("src")}"></iframe>`);
    const lines = (url.searchParams.get("lines") ?? "")
      .split(",")
      .filter(Boolean)
      .map((l) => l.split(":"))
      .map(([piece, show]) => `<p class="host">Before ${piece} <script src="${at}/embed.js" data-piece="${piece}" data-show="${show}" async></script> after.</p>`);
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Elsewhere</title>${url.searchParams.has("plain") ? "" : HOSTILE}</head><body>${lines.join("\n")}</body></html>`);
  });
  elsewhere = await listen(away, "localhost");
});

test.afterAll(() => {
  for (const s of [site, away]) {
    s.closeAllConnections();
    s.close();
  }
});

const frames = (page: Page) => page.locator("iframe[data-lab-embed]");

for (const width of [390, 1280]) {
  test(`all four sizes fit at ${width} wide on another address, unbent by its styles`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${elsewhere}/?lines=${SHOWS.map((s) => `comet:${s}`).join(",")}`);
    await expect(frames(page)).toHaveCount(4);
    for (const [i, show] of SHOWS.entries()) {
      const frame = frames(page).nth(i);
      await expect(frame).toHaveAttribute("data-lab-embed", show);
      const style = await frame.evaluate((f) => {
        const s = getComputedStyle(f);
        return { border: s.borderTopWidth, position: s.position, transform: s.transform, opacity: s.opacity };
      });
      expect(style, show).toEqual({ border: "0px", position: "static", transform: "none", opacity: "1" });
      expect((await frame.boundingBox())!.height, `${show} keeps its height`).toBeGreaterThanOrEqual(40);
      // Its own content reports its size; the frame follows, inside the viewport.
      const inner = page.frameLocator("iframe[data-lab-embed]").nth(i);
      await expect(inner.locator("main")).toBeVisible();
      await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(40);
      const box = (await frame.boundingBox())!;
      expect(box.x, show).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, show).toBeLessThanOrEqual(width);
      const content = await inner.locator("main").evaluate((m) => {
        const r = (m.firstElementChild ?? m).getBoundingClientRect();
        return { width: r.width, height: m.getBoundingClientRect().height, scroll: document.documentElement.scrollWidth, view: innerWidth };
      });
      expect(content.scroll, `${show} has no sideways scroll`).toBeLessThanOrEqual(content.view);
      if (show === "card" || show === "banner") await expect.poll(async () => Math.abs((await frame.boundingBox())!.height - content.height), `${show} fits its height`).toBeLessThanOrEqual(2);
      if (show === "button") {
        await expect.poll(async () => (await frame.boundingBox())!.width, "the button fits its words").toBeGreaterThanOrEqual(content.width);
        await expect(inner.locator("a.button")).toHaveText("Play Pocket Comet");
      }
      // The host page's font and colour never reach inside.
      expect(await inner.locator("main").evaluate((m) => getComputedStyle(m).fontStyle)).toBe("normal");
    }
    // The button sits inside the host's sentence.
    expect(await frames(page).nth(3).evaluate((f) => getComputedStyle(f).display)).toBe("inline-block");
  });
}

test("two on one page don't clash: each line gets its own frame, size and title", async ({ page }) => {
  await page.goto(`${elsewhere}/?lines=comet:card,tide:card,comet:button,tide:button`);
  await expect(frames(page)).toHaveCount(4);
  await expect(frames(page).nth(0)).toHaveAttribute("title", "Pocket Comet");
  await expect(frames(page).nth(1)).toHaveAttribute("title", "Tide Clock");
  await expect(page.frameLocator("iframe[data-lab-embed]").nth(0).locator("h2")).toHaveText("Pocket Comet");
  await expect(page.frameLocator("iframe[data-lab-embed]").nth(1).locator("h2")).toHaveText("Tide Clock");
  await expect(page.frameLocator("iframe[data-lab-embed]").nth(2).locator("a.button")).toHaveText("Play Pocket Comet");
  await expect(page.frameLocator("iframe[data-lab-embed]").nth(3).locator("a.button")).toHaveText("Play Tide Clock");
  // Each frame sized by its own content: the two buttons' widths differ with their words.
  await expect.poll(async () => Math.round((await frames(page).nth(2).boundingBox())!.width) !== Math.round((await frames(page).nth(3).boundingBox())!.width)).toBe(true);
  const srcs = await frames(page).evaluateAll((fs) => fs.map((f) => (f as HTMLIFrameElement).src));
  expect(new Set(srcs).size).toBe(4);
});

test("the player starts only when pressed and names its maker with a link", async ({ page }) => {
  await page.goto(`${elsewhere}/?plain&lines=comet:player`);
  const inner = page.frameLocator("iframe[data-lab-embed]");
  await expect(inner.locator("a[data-press]")).toHaveText("Play Pocket Comet");
  // Nothing of the piece loads before the press.
  await page.waitForTimeout(500);
  expect(page.frames().some((f) => f.url().includes("/pieces/comet/"))).toBe(false);
  const maker = inner.locator(".by a", { hasText: "Juniper" });
  await expect(maker).toHaveAttribute("href", "../../../");
  expect(await maker.evaluate((a) => (a as HTMLAnchorElement).href)).toBe(`${at}/`);
  await inner.locator("a[data-press]").click();
  await expect.poll(() => page.frames().some((f) => pathOf(f.url()) === "/pieces/comet/")).toBe(true);
  const piece = page.frames().find((f) => pathOf(f.url()) === "/pieces/comet/")!;
  await expect(piece.locator("#running")).toHaveText("Pocket Comet is running");
  // The maker's name stays beside the running piece.
  await expect(maker).toBeVisible();
});

test("with embedding off, another address can't frame any of a piece's addresses, with over 100 such pieces", async ({ page }) => {
  const list = await (await fetch(`${at}/lab-site.json`)).json();
  expect(list.pieces.map((p: { id: string }) => p.id)).toEqual(["comet", "tide"]);
  for (const id of [OFF[0], OFF[49], OFF.at(-1)!]) {
    for (const address of [`/play/${id}/`, `/pieces/${id}/`, `/${id}/`]) {
      await page.goto(`${elsewhere}/frame?src=${encodeURIComponent(address)}`);
      await page.waitForTimeout(300);
      // Blocked: the frame never holds the site's page (Chromium leaves it on an error page).
      const framed = page.frames().find((f) => f !== page.mainFrame());
      const loaded = await framed!.evaluate(() => document.title).catch(() => "blocked");
      expect(loaded === "blocked" || loaded === "", `${address} must not frame elsewhere`).toBe(true);
    }
    // And there is no embed of it to paste.
    expect((await fetch(`${at}/embed/${id}/card/`)).status).toBe(404);
  }
  // On the site itself the same piece still plays.
  await page.goto(`${at}/play/${OFF[0]}/`);
  await expect.poll(() => page.frames().some((f) => pathOf(f.url()) === `/pieces/${OFF[0]}/`)).toBe(true);
  // A piece others may embed frames from the same address.
  await page.goto(`${elsewhere}/frame?src=${encodeURIComponent("/play/comet/")}`);
  await expect.poll(() => page.frames().some((f) => pathOf(f.url()) === "/pieces/comet/")).toBe(true);
});

test("a piece's page offers Put it on your site: pick a size, see it, copy the line or the plain frame", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: at });
  await page.goto(`${at}/comet/`);
  const put = page.getByRole("region", { name: "Put it on your site" });
  await expect(put).toBeVisible();
  for (const show of SHOWS) {
    const label = { player: "Play here", card: "Card", banner: "Banner", button: "Button" }[show];
    await put.getByRole("radio", { name: label }).check();
    const size = put.locator(`.put-size[data-show="${show}"]`);
    await expect(size).toBeVisible();
    await expect(put.locator(".put-size:visible")).toHaveCount(1);
    // See it: the same frame a host page gets.
    await expect(size.frameLocator("iframe").locator("main")).toBeVisible();
    const line = `<script src="${at}/embed.js" data-piece="comet" data-show="${show}" async></script>`;
    await expect(size.locator("code").first()).toHaveText(line);
    await size.getByRole("button", { name: "Copy the line" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(line);
    await size.getByRole("button", { name: "Copy the iframe" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^<iframe src="${at.replace(/[.]/g, "\\.")}/embed/comet/${show}/" `));
  }
  // The piece's own page uses the same player: it starts only when pressed.
  expect(page.frames().some((f) => pathOf(f.url()) === "/pieces/comet/")).toBe(false);
  await page.locator("article.own a[data-press]").click();
  await expect.poll(() => page.frames().some((f) => pathOf(f.url()) === "/pieces/comet/")).toBe(true);
});
