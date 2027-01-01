/**
 * Run after building arcadia-web: a merge to a project with a site gets its preview built by itself, the calm
 * home screens bring it forward one tap from its Site page, and that page says how far behind the live site is,
 * opens the newest build and publishes it. At 390 and 1440 pixels, through the real host module
 * (publishing/projectSite.ts) and LoopApi on isolated records, with no port. Nothing leaves this machine:
 * Wrangler and the site's address are stand-ins.
 * ARCADIA_PROOF_DIR keeps the pictures (default test-results/browser-check/site-latest).
 */
import { expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { createProjectSites } from "../server/publishing/projectSite.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { PROJECT_SITE_PATH, PROJECT_SITES_WAITING_PATH } from "../src/contract/projectSite.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const proof = resolve(process.env.ARCADIA_PROOF_DIR ?? process.env.SHOTS ?? "test-results/browser-check/site-latest");
mkdirSync(proof, { recursive: true });
const build = process.env.ARCADIA_WEB_DIST ?? new URL("../dist/", import.meta.url).pathname;
const VERSION = "22222222-2222-4222-8222-222222222222";

const browser = await launchCheckBrowser();
try {
  for (const width of [390, 1440]) {
    const root = mkdtempSync(join(tmpdir(), "arcadia-site-latest-browser-"));
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const repo = join(root, "arcade");
      mkdirSync(repo);
      const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=Check", "-c", "user.email=check@example.invalid", "-c", "commit.gpgsign=false", ...args]);
      const merge = (message: string, color: string) => {
        writeFileSync(join(repo, "index.html"), `<!doctype html><title>Arcade</title><body style="background:${color}"><h1>Arcade</h1></body>`);
        git("add", "-A");
        git("commit", "-q", "-m", message);
      };
      git("init", "-q", "-b", "main");
      merge("Open the arcade", "white");

      const api = new LoopApi(join(root, "state"), {}, () => new Date());
      api.registerProject({ slug: "arcade", title: "Arcade", repoPath: repo });
      const source = createLoopSource(api, { conversationsDir: join(root, "conversations") });
      let served = Buffer.from("nothing yet");
      let deployed = false;
      const sites = createProjectSites({
        stateDir: api.store.stateDir, webState: join(root, "web"), env: { HOME: root, PATH: process.env.PATH, ARCADIA_SECRETS_FILE: join(root, "no-keys") },
        project: (slug) => {
          const found = api.store.readProject(slug);
          return found ? { title: found.title, repoPath: found.repoPath ?? null, counting: found.settings.counting ?? null, usage: found.settings.usage } : null;
        },
        setCounting: (slug, counting) => void api.updateSettings(slug, { counting }),
        dailyJobs: () => [],
        wrangler: async (args, dir) => {
          if (args[0] === "deployments") return deployed ? { kind: "ok", output: JSON.stringify({ versions: [{ version_id: VERSION, percentage: 100 }] }) } : { kind: "absent" };
          if (args[0] === "deploy") {
            deployed = true;
            served = readFileSync(join(dir, "index.html"));
          }
          return { kind: "ok", output: "" };
        },
        fetch: { resolve: async () => ["93.184.216.34"], get: async () => ({ status: 200, location: null, type: "text/html", body: (async function* () { yield served; })(), close: () => {} }) }
      });
      await sites.save("arcade", { out: ".", build: "", address: "https://arcade.example.com/", must: [], counting: { choice: "not-counted", reason: "A check." } });
      sites.watch(60 * 60_000);
      await sites.look("arcade");
      const first = (await sites.open("arcade")).preview!;
      await sites.publish("arcade", { build: first.id, press: first.press! });
      merge("Add Honey Hurry to the front page (#36)", "gold");
      merge("Make the header smaller on a phone (#37)", "tan");
      await sites.look("arcade");

      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await context.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname.startsWith("/site-preview/")) return route.fulfill({ contentType: "text/html", body: "the preview" });
        if (!pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
          const asset = pathname === "/" ? "index.html" : pathname.slice(1);
          return route.fulfill({ path: join(build, asset) }).catch(() => route.fulfill({ status: 404 }));
        }
        const rest = pathname.slice(OPERATOR_API_PREFIX.length);
        if (rest === PROJECT_SITES_WAITING_PATH) return route.fulfill({ json: sites.waiting() });
        if (rest === PROJECT_SITE_PATH && route.request().method() === "POST") {
          const body = route.request().postDataJSON() as { op: string; project: string; build: string; press: string };
          try {
            if (body.op === "open") return route.fulfill({ json: await sites.open(body.project) });
            if (body.op === "publish") return route.fulfill({ json: await sites.publish(body.project, body) });
            return route.fulfill({ status: 403, json: { message: "Not in this check." } });
          } catch (error) {
            return route.fulfill({ status: 409, json: { message: error instanceof Error ? error.message : String(error) } });
          }
        }
        const hit = matchRoute("GET", rest);
        if (!hit || route.request().method() !== "GET") return route.fulfill({ status: 404 });
        try {
          return route.fulfill({ json: (await ROUTES[hit.name].call(source, hit.params, searchParams, undefined)) ?? null });
        } catch {
          return route.fulfill({ status: 404 });
        }
      });
      const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const said = "Arcade has 2 new changes ready to look at and publish.";

      await page.goto(`${SAMPLE_ORIGIN}/?world=0&one=0#/zen`);
      await expect(page.getByText("Arcade: 2 changes ready to publish")).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(".zen .site-now").getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
      await fits();
      await page.screenshot({ path: join(proof, `zen-${width}.png`), fullPage: true });
      await page.goto(`${SAMPLE_ORIGIN}/?world=0&one=0#/zen/talk`);
      const topic = page.getByRole("link", { name: said });
      await expect(topic).toBeVisible({ timeout: 30_000 });
      await fits();
      await page.screenshot({ path: join(proof, `talk-${width}.png`) });
      await topic.click();

      const now = page.locator(".site-now");
      await expect(now.getByText("2 changes ready to publish")).toBeVisible({ timeout: 30_000 });
      await expect(now.getByText(/^2 changes behind/)).toBeVisible();
      await expect(now.getByText(/^The newest \(/)).toBeVisible();
      await expect(now.getByText("Add Honey Hurry to the front page (#36)")).toBeVisible();
      await expect(page.locator(".site-setup-kept:not([open])")).toBeVisible();
      await expect(now.getByRole("button", { name: "Publish", exact: true })).toBeInViewport();
      await fits();
      await page.screenshot({ path: join(proof, `site-${width}.png`) });
      const popup = context.waitForEvent("page");
      await now.getByRole("link", { name: "Look at it" }).click();
      await (await popup).close();
      await now.getByRole("button", { name: "Publish", exact: true }).click();
      await expect(now.getByText("The newest version is live")).toBeVisible({ timeout: 30_000 });
      await expect(now.getByText(/^Has every change/)).toBeVisible();
      await fits();
      await page.screenshot({ path: join(proof, `live-${width}.png`) });
      // The next merge, published from the home screen itself: it stays there and says it is live.
      merge("Add a favicon (#38)", "pink");
      await sites.look("arcade");
      await page.goto(`${SAMPLE_ORIGIN}/?world=0&one=0#/zen`);
      await page.locator(".zen .site-now").getByRole("button", { name: "Publish", exact: true }).click({ timeout: 30_000 });
      await expect(page.getByText("Arcade: The newest version is live")).toBeVisible({ timeout: 30_000 });
      expect(sites.waiting()).toEqual([]);
      expect(errors).toEqual([]);
      console.log(`ok a merge's preview, one tap from Zen, published at ${width}px`);
    } finally {
      await context.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
