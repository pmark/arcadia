/**
 * The room display in a real browser (REQ-09, docs/design/zen/room-display.md).
 * The operator app is built once and served from memory through Playwright's
 * router, with a seeded fixture portfolio (?source=fixtures&projects=N), so no
 * host or port is needed. Covers 0, 1, 9, 24 and 100 projects at four screen
 * sizes in light and dark, full-screen entry and exit by choice, the
 * edge-to-edge fallback, reduced motion and zoomed reading order.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Browser, type Page } from "@playwright/test";

const ORIGIN = "http://room.test";
const SIZES = [
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 }
] as const;
const COUNTS = [0, 1, 9, 24, 100] as const;
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json" };

let root = "";
let dist = "";

async function open(browser: Browser, opts: { width: number; height: number; scheme?: "light" | "dark"; motion?: "reduce" | "no-preference"; fallbackFonts?: boolean; query: string }): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    colorScheme: opts.scheme ?? "light",
    reducedMotion: opts.motion ?? "no-preference",
    serviceWorkers: "block"
  });
  await context.route(`${ORIGIN}/**`, (route) => {
    if (opts.fallbackFonts && route.request().resourceType() === "font") return route.abort();
    const path = new URL(route.request().url()).pathname;
    const file = normalize(join(dist, path === "/" ? "index.html" : path));
    if (!file.startsWith(dist)) return route.fulfill({ status: 404 });
    try {
      return route.fulfill({ status: 200, body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    } catch {
      return route.fulfill({ status: 200, body: readFileSync(join(dist, "index.html")), contentType: "text/html" });
    }
  });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/?source=fixtures&${opts.query}#/display`);
  await expect(page.locator(".ambient-cue")).toContainText("project");
  return page;
}

const query = (n: number) => `projects=${n}&seed=2612&urgent=${Math.min(n, 97)}`;

test.describe("REQ-09 room display", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    root = mkdtempSync(join(tmpdir(), "arcadia-room-display-"));
    dist = join(root, "dist");
    await promisify(execFile)("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], { timeout: 90_000 });
  });

  test.afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  for (const scheme of ["light", "dark"] as const) {
    for (const size of SIZES) {
      test(`fits 0, 1, 9, 24 and 100 projects at ${size.width}×${size.height} in ${scheme}`, async ({ browser }) => {
        test.setTimeout(120_000);
        for (const n of COUNTS) {
          const page = await open(browser, { ...size, scheme, query: query(n) });
          await expect(page.locator(".ambient-place")).toHaveCount(n);
          if (n === 9 || n === 100) await page.screenshot({ path: `test-results/room-display/${scheme}-${size.width}x${size.height}-${n}.png` });
          const fit = await page.evaluate(() => {
            const places = [...document.querySelectorAll(".ambient-place")].map((el) => {
              const r = el.getBoundingClientRect();
              const inner = el.firstElementChild as HTMLElement;
              return { bottom: r.bottom, right: r.right, clipped: inner.scrollHeight > inner.clientHeight + 1 || inner.scrollWidth > inner.clientWidth + 1 };
            });
            return { scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, innerW: innerWidth, innerH: innerHeight, places, cueBottom: document.querySelector(".ambient-cue")!.getBoundingClientRect().bottom };
          });
          const where = `${n} projects at ${size.width}×${size.height} ${scheme}`;
          expect(fit.scrollW, `${where}: no sideways scroll`).toBeLessThanOrEqual(fit.innerW);
          expect(fit.cueBottom, `${where}: cue on the first screen`).toBeLessThanOrEqual(fit.innerH);
          // Every project's place is on the first screen, whole: up to nine named, and the marks beyond.
          for (const [i, p] of fit.places.entries()) {
            expect(p.bottom, `${where}: place ${i + 1} on the first screen`).toBeLessThanOrEqual(fit.innerH + 0.5);
            expect(p.right, `${where}: place ${i + 1} within the width`).toBeLessThanOrEqual(fit.innerW + 0.5);
            expect(p.clipped, `${where}: place ${i + 1} not clipped`).toBe(false);
          }
          if (n <= 9) expect(fit.scrollH, `${where}: no scrolling`).toBeLessThanOrEqual(fit.innerH);
          else await expect(page.locator("#ambient-index li")).toHaveCount(n);
          await page.context().close();
        }
      });
    }
  }

  test("nine projects fit at 1024×768 while the browser uses fallback fonts", async ({ browser }) => {
    const page = await open(browser, { ...SIZES[0], fallbackFonts: true, query: query(9) });
    await expect(page.locator(".ambient-place")).toHaveCount(9);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    expect(overflow, "no vertical scrolling with fallback fonts").toBeLessThanOrEqual(0);
    await page.context().close();
  });

  test("full screen is entered and left by choice; edge to edge is the fallback", async ({ browser }) => {
    const page = await open(browser, { width: 1440, height: 900, query: query(9) });
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    const full = page.getByRole("button", { name: "Full screen" });
    await full.click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(full).toHaveAttribute("aria-pressed", "true");
    await full.click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await expect(full).toHaveAttribute("aria-pressed", "false");
    // Where the browser refuses, the display fills the window instead.
    await page.evaluate(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error("refused"));
    });
    await full.click();
    await expect(page.locator(".ambient")).toHaveAttribute("data-edge", "");
    await expect(page.getByRole("button", { name: "Edge to edge" })).toHaveAttribute("aria-pressed", "true");
    // Keep-awake is never asked for until chosen.
    await expect(page.locator(".ambient-control-note")).toBeEmpty();
    await page.context().close();
  });

  for (const motion of ["no-preference", "reduce"] as const) {
    test(`with ${motion} motion, nothing on the display moves and the primary control stays still while the sky does`, async ({ browser }) => {
      const page = await open(browser, { width: 1024, height: 768, motion, query: query(100) });
      const box = () => page.getByRole("button", { name: "Full screen" }).boundingBox();
      const before = await box();
      await page.waitForTimeout(2500);
      expect(await box()).toEqual(before);
      // The sky behind keeps its own slow day (sky/sol-phase.ts), drawn under the display.
      await expect(page.locator("canvas.scene-sky")).toHaveCount(1);
      const moving = await page.evaluate(() => [...document.querySelectorAll(".ambient *")].filter((el) => getComputedStyle(el).animationName !== "none").length);
      expect(moving).toBe(0);
      await page.context().close();
    });
  }

  test("zoomed to 200%, every project stays in reading order and reachable by keyboard", async ({ browser }) => {
    // 1024×768 at 200% zoom is 512×384 CSS pixels.
    for (const n of [9, 24]) {
      const page = await open(browser, { width: 512, height: 384, query: query(n) });
      const order = await page.evaluate(() =>
        [...document.querySelectorAll(".ambient-place")].map((el) => {
          const r = el.getBoundingClientRect();
          return { top: Math.round(r.top + scrollY), left: Math.round(r.left) };
        })
      );
      for (let i = 1; i < order.length; i++) {
        const [a, b] = [order[i - 1], order[i]];
        expect(b.top > a.top || (b.top === a.top && b.left > a.left), `place ${i + 1} follows place ${i}`).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      // Tab from the controls reaches the first project, then the next, in order.
      await page.getByRole("link", { name: "Leave" }).focus();
      await page.keyboard.press("Tab");
      const first = await page.evaluate(() => document.activeElement?.closest(".ambient-place") === document.querySelector(".ambient-place"));
      expect(first).toBe(true);
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.closest(".ambient-place") === document.querySelectorAll(".ambient-place")[1])).toBe(true);
      await page.context().close();
    }
  });
});
