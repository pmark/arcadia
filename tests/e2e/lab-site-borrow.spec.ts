// Another operator's piece on this operator's site, in a real browser. The maker's site (Juniper's) is built and
// served by the Lab's Cloudflare stand-in and reached as https://juniper.example/ through a route to it; the
// borrower's site is served on localhost. A borrowed piece runs only from the maker's own embed, in the maker's
// sandbox, with the maker's name and link, on every layout at 390 and 1280 wide. When the maker takes it down,
// turns embedding off or doesn't answer, it leaves the page by itself with no gap and no broken frame.
// Nothing is published.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSite } from "../../templates/lab/scripts/build-site.mjs";
import { siteServer } from "../../templates/lab/scripts/serve-site.mjs";

const MAKER = "https://juniper.example";
const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

function makeLab(name: string, site: Record<string, unknown>, experiments: [string, string][]): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), `lab-borrow-${name}-`)), "lab");
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  put("site/site.json", JSON.stringify({ version: 1, ...site }));
  for (const [id, title] of experiments) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title, about: `About ${title}.` }));
    put(`experiments/${id}/index.html`, `<!doctype html><title>${title}</title><p id="running">${title} is running</p>`);
  }
  buildSite(dir);
  return path.join(dir, "public-site");
}

const maker = (comet: Record<string, unknown>) => makeLab("maker", { name: "Juniper's Lab", maker: "Juniper", pieces: [{ id: "comet", shown: true, type: "game", ...comet }, { id: "tide", shown: true }] }, [["comet", "Pocket Comet"], ["tide", "Tide Clock"]]);
const borrowed = (id: string, title: string) => ({ id, kind: "borrowed", shown: true, address: `${MAKER}/${id}/`, site: `${MAKER}/`, from: id, title, maker: "Juniper", type: "game" });
const LAYOUTS = { "": "front", "feed/": "feed", "wall/": "wall", "gallery/": "gallery" } as const;

const servers: Server[] = [];
async function listen(dir: string, host: string): Promise<string> {
  const server = siteServer(dir);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return `http://${host}:${(server.address() as AddressInfo).port}`;
}

let up: string;
let off: string;
let gone: string;
let borrower: string;

test.beforeAll(async () => {
  up = await listen(maker({}), "127.0.0.1");
  off = await listen(maker({ embed: false }), "127.0.0.1");
  gone = await listen(maker({ shown: false }), "127.0.0.1");
  const places = [{ piece: "comet", size: "large" }, { piece: "own", size: "medium" }, { piece: "tide", size: "small" }];
  borrower = await listen(
    makeLab("borrower", { name: "Rowan's Lab", pages: Object.values(LAYOUTS).map((layout) => ({ id: layout === "front" ? "home" : layout, layout, places })), pieces: [{ id: "own", shown: true }, borrowed("comet", "Pocket Comet"), borrowed("tide", "Tide Clock")] }, [["own", "Own Thing"]]),
    "localhost"
  );
});

test.afterAll(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
});

/** The maker's site as served by `at`, or with "silent" not answering at all. */
async function makerIs(context: BrowserContext, at: string) {
  await context.unroute(`${MAKER}/**`);
  await context.route(`${MAKER}/**`, async (route) => (at === "silent" ? route.abort("timedout") : route.fulfill({ response: await route.fetch({ url: `${at}${new URL(route.request().url()).pathname}` }) })));
}
const piece = (page: Page, id: string) => page.locator(`article[data-from="${id}"]`);

for (const width of [390, 1280]) {
  test(`runs from the maker's site with the maker's name, on every layout at ${width} wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await makerIs(context, up);
    for (const at of Object.keys(LAYOUTS)) {
      await page.goto(`${borrower}/${at}`);
      const frame = piece(page, "comet").locator("iframe.borrowed");
      await expect(frame, at).toBeVisible();
      await expect(frame).toHaveAttribute("src", `${MAKER}/embed/comet/player/`);
      await expect(piece(page, "comet").locator(".from a")).toHaveAttribute("href", `${MAKER}/`);
      await expect(piece(page, "comet").locator(".from")).toHaveText("From Juniper");
      const box = (await frame.boundingBox())!;
      expect(box.width, at).toBeGreaterThan(40);
      expect(box.x + box.width, at).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${at} has no sideways scroll`).toBe(true);
      const inner = page.frameLocator(`article[data-from="comet"] iframe.borrowed`);
      await expect(inner.locator(".by a", { hasText: "Juniper" })).toBeVisible();
    }
    // Pressed, it runs in the maker's own sandbox: the maker's shell frames it without allow-same-origin.
    await page.goto(`${borrower}/`);
    await page.frameLocator(`article[data-from="comet"] iframe.borrowed`).locator("a[data-press]").click();
    await expect.poll(() => page.frames().some((f) => f.url() === `${MAKER}/pieces/comet/`)).toBe(true);
    const shell = page.frames().find((f) => f.url() === `${MAKER}/play/comet/`)!;
    const sandbox = await shell.locator("iframe").getAttribute("sandbox");
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    await expect(page.frames().find((f) => f.url() === `${MAKER}/pieces/comet/`)!.locator("#running")).toHaveText("Pocket Comet is running");
    // Every frame of it is the maker's; nothing of it is served from the borrower's site.
    for (const f of page.frames()) if (f !== page.mainFrame()) expect(new URL(f.url()).origin).toBe(MAKER);
  });
}

for (const [why, at] of [["takes it down", () => gone], ["turns embedding off", () => off], ["doesn't answer", () => "silent"]] as const) {
  test(`when the maker ${why}, the page closes the gap by itself with no broken frame`, async ({ page, context }) => {
    await makerIs(context, at());
    for (const layout of Object.keys(LAYOUTS)) {
      await page.goto(`${borrower}/${layout}`);
      await expect(page.locator('[data-borrow][data-from="comet"]'), layout).toHaveCount(0);
      await expect(page.locator("article.piece", { hasText: "Own Thing" }).first()).toBeVisible();
      expect(await page.locator("iframe").evaluateAll((fs) => fs.map((f) => (f as HTMLIFrameElement).src).filter((s) => s.includes("comet")))).toEqual([]);
      // Tide is still offered (or, with no answer, leaves too): what stays is a whole, running piece.
      if (at() === "silent") await expect(page.locator("[data-borrow]")).toHaveCount(0);
      // On a gallery, whose large piece left, the next stop opens; Tide is then in its strip.
      else if (layout === "gallery/") await expect(page.locator('.strip [data-from="tide"]')).toBeVisible();
      else await expect(piece(page, "tide").locator("iframe.borrowed")).toBeVisible();
      if (layout === "gallery/" && at() !== "silent") expect(pathOf(page.url())).toBe("/gallery/own/");
    }
    expect(page.frames().some((f) => pathOf(f.url()).includes("/comet/"))).toBe(false);
  });
}

test("a maker that hangs without answering is the same as no: after 8 seconds the piece leaves", async ({ page, context }) => {
  await context.route(`${MAKER}/**`, () => new Promise<void>(() => undefined));
  await page.goto(`${borrower}/`);
  await expect(page.locator("[data-borrow]")).toHaveCount(2);
  await expect(page.locator("[data-borrow]:visible")).toHaveCount(0);
  await expect(page.locator("[data-borrow]")).toHaveCount(0, { timeout: 12_000 });
  await expect(page.locator("iframe")).toHaveCount(0);
});

// Two galleries: this site's own piece then two borrowed ones, and only the two borrowed ones.
async function galleries(): Promise<string> {
  const gallery = (id: string, pieces: string[]) => ({ id, layout: "gallery", places: pieces.map((piece) => ({ piece, size: "large" })) });
  return listen(
    makeLab("galleries", { name: "Rowan's Lab", pages: [{ id: "home", layout: "front" }, gallery("mixed", ["own", "comet", "tide"]), gallery("lent", ["comet", "tide"])], pieces: [{ id: "own", shown: true }, borrowed("comet", "Pocket Comet"), borrowed("tide", "Tide Clock")] }, [["own", "Own Thing"]]),
    "localhost"
  );
}

test("a gallery's Next passes over a piece that left, and a gallery of borrowed pieces opens one still offered", async ({ page, context }) => {
  const at = await galleries();
  await makerIs(context, gone);
  await page.goto(`${at}/mixed/`);
  await expect(page.locator('[data-from="comet"]')).toHaveCount(0);
  await page.locator(".gallery a.quiet", { hasText: "Next" }).click();
  await expect(piece(page, "tide").locator("iframe.borrowed")).toBeVisible();
  expect(pathOf(page.url())).toBe("/mixed/tide/");
  await page.goto(`${at}/lent/`);
  await expect(piece(page, "tide").locator("iframe.borrowed")).toBeVisible();
  expect(pathOf(page.url())).toBe("/lent/tide/");
});

test("two offered pieces whose frames never answer don't send a gallery back and forth", async ({ page, context }) => {
  test.setTimeout(60_000);
  const at = await galleries();
  await makerIs(context, up);
  await context.route(`${MAKER}/embed/**`, (route) => route.fulfill({ contentType: "text/html", body: "<p>Not a piece</p>" }));
  await page.goto(`${at}/lent/`);
  await page.waitForURL("**/lent/tide/", { timeout: 20_000 });
  await expect(page.locator("iframe")).toHaveCount(0, { timeout: 20_000 });
  expect(pathOf(page.url())).toBe("/lent/tide/");
});

test("without its script, a gallery of borrowed pieces still links to the maker", async ({ browser }) => {
  const at = await galleries();
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${at}/lent/`);
  await expect(page.locator(".gallery").getByRole("link", { name: "Pocket Comet, on juniper.example" })).toBeVisible();
  await context.close();
});

test("a borrowed piece stays in a sandboxed Preview, whose frames all speak as null", async ({ page, context }) => {
  test.setTimeout(60_000);
  await makerIs(context, up);
  await context.route(`${borrower}/**`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "sandbox allow-scripts allow-forms allow-popups" } });
  });
  await page.goto(`${borrower}/`);
  expect(await page.evaluate(() => self.origin)).toBe("null");
  const frame = piece(page, "comet").locator("iframe.borrowed");
  await expect(frame).toBeVisible();
  await page.waitForTimeout(13_000);
  await expect(frame).toBeVisible();
});
