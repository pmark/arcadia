/** Build the operator app first. The browser reads the bundle through route interception. */
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const origin = "http://card-patterns.test";
const dist = new URL("../dist/", import.meta.url);
const types = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml" };
const sizes = { phone: { width: 390, height: 844 }, tablet: { width: 768, height: 1024 }, desktop: { width: 1440, height: 900 } };
const browser = await chromium.launch();

try {
  for (const colorScheme of ["light", "dark"]) {
    for (const [device, viewport] of Object.entries(sizes)) {
      const context = await browser.newContext({ viewport, colorScheme, serviceWorkers: "block" });
      const page = await context.newPage();
      await context.route(`${origin}/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        // Keep reads pending for the first capture; the next navigation uses browser fixtures.
        if (pathname.startsWith("/api/")) return;
        const path = pathname === "/" ? "index.html" : pathname.slice(1);
        try {
          const body = await readFile(new URL(path, dist));
          await route.fulfill({ body, contentType: types[path.split(".").at(-1)] });
        } catch {
          await route.fulfill({ status: 404 });
        }
      });
      const capture = (state) => page.screenshot({ path: `test-results/card-patterns/${device}-${colorScheme}-${state}.png` });
      await page.goto(`${origin}/#/projects`);
      const shimmer = page.locator(".reading-card .card-shimmer").first();
      await expect(shimmer).toBeVisible();
      await expect(shimmer).toHaveAttribute("aria-hidden", "true");
      const highlight = () => shimmer.evaluate((el) => {
        const style = getComputedStyle(el, "::before");
        return { animation: style.animationName, duration: style.animationDuration, display: style.display };
      });
      const running = await highlight();
      expect(running).toMatchObject({ animation: "card-shimmer-sweep", duration: "2.4s" });
      await capture("loading");
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await highlight()).toMatchObject({ animation: "none", display: "none" });
      await expect(page.locator(".reading-card .card-pattern").first()).toHaveCSS("mask-mode", "alpha");

      await page.goto(`${origin}/?source=fixtures#/projects`);
      const tile = page.locator(".tile.card-surface").first();
      await expect(tile).toBeVisible();
      await expect(page.locator(".card-shimmer")).toHaveCount(0);
      await expect(tile.locator(".card-pattern")).toHaveCSS("mask-repeat", "repeat");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await capture("projects");
      await tile.click();
      await expect(page).toHaveURL(/#\/p\//);
      await context.close();
      console.log(`${device} ${colorScheme}: loading, reduced motion, tile mask and navigation passed`);
    }
  }
} finally {
  await browser.close();
}
