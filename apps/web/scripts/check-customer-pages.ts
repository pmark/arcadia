/** Run after building arcadia-web. Uses real host routes with isolated records and no port. */
import { expect } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const root = mkdtempSync(join(tmpdir(), "arcadia-customer-pages-browser-"));
const build = new URL("../dist/", import.meta.url);
const browser = await launchCheckBrowser();
try {
  const api = new LoopApi(join(root, "state"), {}, () => new Date("2026-12-29T20:00:00Z"));
  api.registerProject({ slug: "garden", title: "Garden", repoPath: root });
  const buy = "https://garden.example.com/buy";
  api.updateSettings("garden", {
    customerPages: [{ label: "Buy", url: buy, text: "Buy now" }],
    releases: [{ kind: "app-store", bundleId: "com.example.garden" }]
  });
  const readers = {
    app: async () => ({ version: "1.0", releasedAt: null, notes: null, url: null }),
    site: async (url: string) => ({ status: 200, body: url === buy ? "<h1>Garden</h1>" : "<title>Example Domain</title>" })
  };
  await api.checkProductHealth(readers);
  await api.checkReleases(readers);
  expect(api.listCards()).toHaveLength(0);
  const source = createLoopSource(api, { conversationsDir: join(root, "conversations") });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const page = await context.newPage();
      await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (!pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
          const asset = pathname === "/" ? "index.html" : pathname.slice(1);
          return route.fulfill({ path: new URL(asset, build).pathname }).catch(() => route.fulfill({ status: 404 }));
        }
        const hit = matchRoute("GET", pathname.slice(OPERATOR_API_PREFIX.length));
        if (!hit || route.request().method() !== "GET") return route.fulfill({ status: 404 });
        const json = await ROUTES[hit.name].call(source, hit.params, searchParams, undefined);
        return route.fulfill({ json: json ?? null });
      });
      await page.goto(`${SAMPLE_ORIGIN}/#/releases`);
      await expect(page.getByText("Release check found a problem", { exact: false })).toBeVisible({ timeout: 30_000 });
      await page.getByText("Customer pages", { exact: true }).click();
      const records = page.locator("details", { hasText: "Customer pages" });
      await expect(records.getByRole("link")).toHaveAttribute("href", buy);
      await expect(records.getByText(/Expected text is missing/)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      console.log(`ok customer pages and release result from host routes at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
