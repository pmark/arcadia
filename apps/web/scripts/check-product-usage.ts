/**
 * Run after building arcadia-web: a Project's Customers section in its
 * Velocity view at 390 and 1440 pixels, through real host routes on isolated
 * records with no port. Every report, reader and number is made up.
 * ARCADIA_PROOF_DIR keeps the pictures (default test-results/browser-check/product-usage).
 */
import { expect } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { checkAdvice } from "../../../src/loop/productAdvice.ts";
import { auditRoot, BASELINE, enroll } from "../../../src/loop/productAudit.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const root = mkdtempSync(join(tmpdir(), "arcadia-product-usage-browser-"));
const proof = resolve(process.env.ARCADIA_PROOF_DIR ?? "test-results/browser-check/product-usage");
mkdirSync(proof, { recursive: true });
const build = new URL("../dist/", import.meta.url);
const browser = await launchCheckBrowser();
try {
  const now = new Date("2026-12-30T18:00:00Z");
  const api = new LoopApi(join(root, "state"), {}, () => now);
  api.registerProject({ slug: "meadow", title: "Meadow", repoPath: root });
  const reports = join(root, "reports");
  mkdirSync(reports);
  const daily = join(reports, "latest.json");
  const weekly = (i: number, visits: number | null) => ({ kind: "weekly", start: `2026-12-${String(2 + i * 7).padStart(2, "0")}`, end: `2026-12-${String(9 + i * 7).padStart(2, "0")}`, visits });
  writeFileSync(daily, JSON.stringify({ format: 1, reportDay: "2026-12-29", status: "Collected", sites: [{ key: "meadow", status: "Collected",
    traffic: { value: { history: [weekly(0, 40), weekly(1, 52), weekly(2, null), weekly(3, 61)] } },
    events: { value: { rows: [{ event: "contact_sent", week: 3, day: 1 }] } } }] }));
  const reader = join(root, "reader.mjs");
  writeFileSync(reader, "export const readWeekly = () => { throw new Error('made-up reader fails'); };");
  writeFileSync(join(reports, "weekly.txt"), "made-up weekly report");
  api.updateSettings("meadow", {
    customerPages: [{ label: "Home", url: "https://meadow.example.com/", text: "Meadow" }],
    releases: [{ kind: "site", url: "https://meadow.example.com/" }, { kind: "app-store", bundleId: "com.example.meadow" }],
    usage: [
      { kind: "site-analytics", report: daily, site: "meadow", enquiries: ["contact_sent"], sales: ["paid"] },
      { kind: "saved-report", report: join(reports, "weekly.txt"), reader, export: "readWeekly" }
    ]
  });
  // A second product whose daily job isn't set up: one prepared step for the operator.
  api.registerProject({ slug: "orchard", title: "Orchard", repoPath: root });
  api.updateSettings("orchard", { releases: [{ kind: "site", url: "https://orchard.example.com/" }], usage: [
    { kind: "site-analytics", report: join(root, "missing", "latest.json"), site: "other", setup: {
        page: "https://dash.cloudflare.com/profile/api-tokens", access: "Custom token with Account · Account Analytics · Read for the one account",
        keyPlace: "the login Keychain item example.analytics", minutes: 5,
        command: "node /Users/example/site-analytics/launchd/make-plist.mjs --config /Users/example/sites.json --out /Users/example/reports > ~/Library/LaunchAgents/example.plist && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/example.plist" } }
  ] });
  await api.checkProductHealth({
    app: async () => ({ version: "1.0", releasedAt: null, notes: null, url: null, rating: { average: 4.7, count: 31 } }),
    site: async () => ({ status: 200, body: "<title>Meadow</title>" })
  });
  api.registerProject({ slug: "ppn", title: "Example", repoPath: root });
  mkdirSync(join(root, "docs/research/discoverability"), { recursive: true });
  writeFileSync(join(root, BASELINE), "2026-12-26");
  enroll(api.store, auditRoot(api.store), "meadow");
  await checkAdvice(api.store, (slug) => api.productUsage(slug), now, undefined, async () => ({
    auditedOrigin: "https://meadow.example.com", runId: "sample", completedAt: now.toISOString(),
    measurements: { routeMeasurements: [{ route: "/" }] }
  }));
  const source = createLoopSource(api, { conversationsDir: join(root, "conversations") });
  const advice = api.listCards({ open: true }).find((card) => card.trial)!;
  await source.answerCard(advice.id, { optionId: "yes" });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (!pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
          const asset = pathname === "/" ? "index.html" : pathname.slice(1);
          return route.fulfill({ path: new URL(asset, build).pathname }).catch(() => route.fulfill({ status: 404 }));
        }
        const hit = matchRoute("GET", pathname.slice(OPERATOR_API_PREFIX.length));
        if (!hit || route.request().method() !== "GET") return route.fulfill({ status: 404 });
        try {
          const json = await ROUTES[hit.name].call(source, hit.params, searchParams, undefined);
          return route.fulfill({ json: json ?? null });
        } catch {
          return route.fulfill({ status: 404 });
        }
      });
      await page.goto(`${SAMPLE_ORIGIN}/#/p/meadow/velocity`);
      const section = page.locator("section.usage");
      await expect(section.getByRole("heading", { name: "Customers" })).toBeVisible({ timeout: 30_000 });
      await expect(section.getByRole("heading", { name: "Changes you chose" })).toBeVisible();
      await expect(section.getByText(/Waiting to see this change on the public page/)).toBeVisible();
      await section.scrollIntoViewIfNeeded();
      await expect(section.getByRole("cell", { name: "61" })).toBeVisible();
      await expect(section.getByRole("cell", { name: "unknown" }).first()).toBeVisible();
      await expect(section.getByText("as of Dec 29", { exact: false }).first()).toBeVisible();
      await expect(section.getByRole("cell", { name: "4.7 of 5 (31 ratings)" })).toBeVisible();
      await expect(section.getByText("Not connected. Arcadia can't read App Store Connect yet", { exact: false }).first()).toBeVisible();
      // Nothing unknown is drawn as zero, and nothing runs off the screen.
      expect(await section.getByRole("cell", { name: "0", exact: true }).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await section.screenshot({ path: join(proof, `customers-${width}.png`) });

      await page.goto(`${SAMPLE_ORIGIN}/#/p/orchard/velocity`);
      const orchard = page.locator("section.usage");
      await expect(orchard.getByText("Not connected. The daily site-analytics job hasn't written", { exact: false }).first()).toBeVisible({ timeout: 30_000 });
      await orchard.scrollIntoViewIfNeeded();
      await orchard.getByText("Connect it: one step, about 5 minutes").click();
      await expect(orchard.getByRole("link", { name: /dash\.cloudflare\.com/ })).toHaveAttribute("href", "https://dash.cloudflare.com/profile/api-tokens");
      await expect(orchard.locator("code")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await orchard.screenshot({ path: join(proof, `connect-${width}.png`) });
      expect(errors).toEqual([]);
      console.log(`ok customers from host routes at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
