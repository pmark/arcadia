/** Built Operator with real loop records, at phone and laptop sizes, without opening a port. */
import { expect } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const dir = mkdtempSync(join(tmpdir(), "arcadia-schedule-browser-"));
const build = new URL("../dist/", import.meta.url);
const browser = await launchCheckBrowser();
try {
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    const home = join(dir, String(width));
    let at = new Date("2026-12-28T16:00Z");
    const api = new LoopApi(home, { ARCADIA_LOOP: "1" }, () => at);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
    api.setEnabled(true);
    api.captureSchedule("shop", "request", "Every Monday, check the App Store listing");
    at = new Date("2026-12-28T18:00Z");
    const deps = { provider: "claude", quietNow: () => false, spendCheck: () => ({ ok: true as const }), launcher: {
      name: "test worker", start: async () => ({ id: "test-worker" }), poll: async () => ({ kind: "done" as const, summary: "No change." })
    } };
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    const source = createLoopSource(new LoopApi(home), { conversationsDir: join(home, "conversations") });
    const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
    try {
      const page = await context.newPage();
      await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
          return route.fulfill({ path: new URL(url.pathname === "/" ? "index.html" : url.pathname.slice(1), build).pathname });
        }
        const match = matchRoute(req.method(), url.pathname.slice(OPERATOR_API_PREFIX.length));
        if (!match) return route.fulfill({ status: 404, json: { message: "Not on this host" } });
        const call = ROUTES[match.name].call as (self: typeof source, params: unknown, query: URLSearchParams, body: unknown) => unknown;
        return route.fulfill({ json: await call(source, match.params, url.searchParams, req.postDataJSON()) ?? null });
      });
      await page.goto(`${SAMPLE_ORIGIN}/#/projects`);
      await page.getByRole("link", { name: "Scheduled work" }).click();
      await expect(page.getByRole("heading", { name: "check the App Store listing" })).toBeVisible();
      await expect(page.getByText(/Next: Monday, Jan 4, 2027, 9:00 AM PST/)).toBeVisible();
      await expect(page.getByRole("link", { name: "No change." })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole("button", { name: "Stop future runs of check the App Store listing" }).click();
      await expect(page.getByText("Next: Stopped")).toBeVisible();
      await page.reload();
      await expect(page.getByText("Next: Stopped")).toBeVisible();
      console.log(`Scheduled work passed at ${width} × ${height}`);
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
