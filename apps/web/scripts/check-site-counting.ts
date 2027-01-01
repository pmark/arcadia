/**
 * Run after building arcadia-web: a Project's Site view sets up counting (the choice, the address filter,
 * Cloudflare's public token and tag), says visits are counted, writes the site into a made-up daily report
 * config, and Preview adds the tag. Preview refuses a doubled build and Releases shows a live-only duplicate.
 * At 390 and 1440 pixels, through
 * the real host module (publishing/projectSite.ts) and LoopApi on isolated records, with no port. Nothing is
 * published: the Wrangler stand-in refuses every call, and the Publish button is never pressed.
 * ARCADIA_PROOF_DIR keeps the pictures (default test-results/browser-check/site-counting).
 */
import { expect, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { BEACON_SRC, tagFor } from "../../../src/loop/siteCounting.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { createProjectSites } from "../server/publishing/projectSite.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { PROJECT_SITE_PATH } from "../src/contract/projectSite.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const root = mkdtempSync(join(tmpdir(), "arcadia-site-counting-browser-"));
const proof = resolve(process.env.ARCADIA_PROOF_DIR ?? process.env.SHOTS ?? "test-results/browser-check/site-counting");
mkdirSync(proof, { recursive: true });
const build = process.env.ARCADIA_WEB_DIST ?? new URL("../dist/", import.meta.url).pathname;
const TOKEN = "d".repeat(32);
const TAG = "b".repeat(32);

function repo(name: string, pages: Record<string, string>): string {
  const dir = join(root, name);
  mkdirSync(dir);
  execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"]);
  for (const [file, text] of Object.entries(pages)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=Check", "-c", "user.email=check@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "Site"]);
  return dir;
}

const browser = await launchCheckBrowser();
try {
  const api = new LoopApi(join(root, "state"), {}, () => new Date("2026-12-30T18:00:00Z"));
  const meadow = repo("meadow", { "site/index.html": "<!doctype html><title>Meadow</title><body><h1>Meadow</h1></body>", "site/games/index.html": "<body>Play</body>" });
  const quiet = repo("quiet", { "index.html": `<body>Quiet<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${TOKEN}"}'></script></body>` });
  const tag = tagFor(TOKEN);
  const doubled = repo("doubled", { "index.html": tag + tag });
  api.registerProject({ slug: "meadow", title: "Meadow", repoPath: meadow });
  api.registerProject({ slug: "quiet", title: "Quiet", repoPath: quiet });
  api.registerProject({ slug: "doubled", title: "Doubled", repoPath: doubled });
  api.updateSettings("meadow", { releases: [{ kind: "site", url: "https://meadow.example.com/" }] });
  const config = join(root, "report", "sites.json");
  mkdirSync(join(root, "report"));
  const kept = { accountTag: "a".repeat(32), tokenKeychainService: "example.site-analytics", email: { from: "r@example.com", to: "you@example.com", keychainService: "example.resend" },
    sites: [{ key: "by-hand", name: "By hand", url: "https://other.example.org/", siteTag: "c".repeat(32), host: "other.example.org", events: false }] };
  writeFileSync(config, JSON.stringify(kept, null, "\t"));
  const source = createLoopSource(api, {
    conversationsDir: join(root, "conversations"),
    countingNetwork: {
      resolve: async () => ["93.184.216.34"],
      get: async (url) => {
        const loader = url.pathname === "/analytics.js";
        const body = loader ? `const script = document.createElement("script"); script.src = "${BEACON_SRC}"; document.body.append(script);`
          : url.hostname === "meadow.example.com" ? tag + '<script src="/analytics.js"></script>' : tag;
        return { status: 200, location: null, type: loader ? "text/javascript" : "text/html",
          body: (async function* () { yield Buffer.from(body); })(), close: () => {} };
      }
    }
  });
  const sites = createProjectSites({
    stateDir: api.store.stateDir, webState: join(root, "web"), env: { HOME: root, PATH: process.env.PATH },
    project: (slug) => {
      const found = api.store.readProject(slug);
      return found ? { title: found.title, repoPath: found.repoPath ?? null, counting: found.settings.counting ?? null, usage: found.settings.usage } : null;
    },
    setCounting: (slug, counting, usage) => void api.updateSettings(slug, usage ? { counting, usage } : { counting }),
    dailyJobs: () => [{ config, out: join(root, "report", "out") }],
    // Publishing nothing: any call to Wrangler fails the check.
    wrangler: async () => {
      throw new Error("The check never publishes.");
    }
  });
  await sites.save("doubled", { out: ".", build: "", address: "https://doubled.example.com/", must: [],
    counting: { choice: "counted", token: TOKEN, hosts: ["doubled.example.com"] } });

  /** Builds the newest version: the card's own button the first time, the one among the folded settings after that. */
  const preview = async (site: Locator) => {
    await expect(site.locator(".site-now")).toBeVisible({ timeout: 30_000 });
    const first = site.getByRole("button", { name: "Build the newest version" });
    if (await first.count()) return first.click();
    await unfold(site);
    await site.getByRole("button", { name: "Build the preview again" }).click();
  };
  const unfold = async (site: Locator) => {
    await expect(site.locator(".site-setup-kept")).toBeVisible({ timeout: 30_000 });
    if (await site.locator(".site-setup-kept:not([open])").count()) await site.getByText("Site settings", { exact: true }).click();
  };

  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await context.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname.startsWith("/site-preview/")) return route.fulfill({ status: 204 });
        if (!pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
          const asset = pathname === "/" ? "index.html" : pathname.slice(1);
          return route.fulfill({ path: join(build, asset) }).catch(() => route.fulfill({ status: 404 }));
        }
        const rest = pathname.slice(OPERATOR_API_PREFIX.length);
        if (rest === PROJECT_SITE_PATH && route.request().method() === "POST") {
          const body = route.request().postDataJSON() as { op: string; project: string; settings?: unknown };
          try {
            if (body.op === "open") return route.fulfill({ json: await sites.open(body.project) });
            if (body.op === "save") return route.fulfill({ json: await sites.save(body.project, body.settings) });
            if (body.op === "preview") return route.fulfill({ json: await sites.preview(body.project) });
            return route.fulfill({ status: 403, json: { message: "The check never publishes." } });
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

      await page.goto(`${SAMPLE_ORIGIN}/#/p/meadow/site`);
      const site = page.locator("section.project-site");
      const setup = site.locator("form.site-setup");
      if (width === 390) {
        // First size: the guided setup asks for the choice; counted asks for the filter, token and tag.
        await expect(setup.getByText("5. Are its visits counted?")).toBeVisible({ timeout: 30_000 });
        await setup.getByLabel("2. The folder that holds the result").fill("site");
        await setup.getByLabel("3. Its address").fill("https://meadow.example.com/");
        await setup.getByRole("radio", { name: "Counted, in the daily report" }).check();
        await expect(setup.getByText("One step for its Cloudflare tag, about 5 minutes")).toBeVisible();
        await setup.getByLabel("Its address filter").fill("meadow.example.com");
        await setup.getByLabel("Cloudflare's public token").fill(TOKEN);
        await setup.getByLabel("Web Analytics site tag").fill(TAG);
        await setup.getByText("Folders left out, and the daily report").click();
        await setup.getByLabel("Folders left out of counting").fill("games");
        await expect(setup.getByLabel("The daily report's config on this host")).toHaveValue(config);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await setup.screenshot({ path: join(proof, `setup-${width}.png`) });
        await setup.getByRole("button", { name: "Save" }).click();
      }
      // The site's page says visits are counted, and that the daily report's config has it.
      await unfold(site);
      const counting = site.locator(".site-counting");
      await expect(counting.getByText("Visits are counted.")).toBeVisible({ timeout: 30_000 });
      await expect(counting.getByText("meadow is in the daily report's config, so the next daily report counts it.")).toBeVisible();
      const written = JSON.parse(readFileSync(config, "utf8"));
      expect(written.sites.map((one: { key: string }) => one.key)).toEqual(["by-hand", "meadow"]);
      expect({ ...written, sites: written.sites.slice(0, 1) }).toEqual(kept);
      await preview(site);
      await site.getByText("Details", { exact: true }).click({ timeout: 60_000 });
      await expect(site.getByText("Cloudflare's counting tag was added to 1 page", { exact: false })).toBeVisible({ timeout: 60_000 });
      await expect(site.getByText("Left out: games.", { exact: false })).toBeVisible();
      await expect(site.getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await site.screenshot({ path: join(proof, `counted-${width}.png`) });

      // An uncounted site that carries the tag is refused, with the reason.
      await page.goto(`${SAMPLE_ORIGIN}/#/p/quiet/site`);
      const other = page.locator("section.project-site");
      if (width === 390) {
        const form = other.locator("form.site-setup");
        await expect(form.getByText("5. Are its visits counted?")).toBeVisible({ timeout: 30_000 });
        await form.getByLabel("3. Its address").fill("https://quiet.example.com/");
        await form.getByRole("radio", { name: "Not counted" }).check();
        await form.getByLabel("Why not").fill("It promises no tracking");
        await form.getByRole("button", { name: "Save" }).click();
      }
      await unfold(other);
      await expect(other.getByText("Not counted.")).toBeVisible({ timeout: 30_000 });
      await preview(other);
      const refused = other.locator('.site-now [role="alert"]');
      await expect(refused.getByText("This site is marked not counted, but Cloudflare's counting tag is in index.html", { exact: false })).toBeVisible({ timeout: 60_000 });
      await expect(other.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await other.screenshot({ path: join(proof, `refused-${width}.png`) });

      await page.goto(`${SAMPLE_ORIGIN}/#/p/doubled/site`);
      await preview(site);
      await expect(site.getByText("index.html loads Cloudflare's counting tag more than once", { exact: false })).toBeVisible();
      await expect(site.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);

      await page.goto(`${SAMPLE_ORIGIN}/#/releases`);
      const list = page.locator("section.usage", { has: page.getByRole("heading", { name: "Counting" }) });
      await expect(list.getByText("meadow.example.com/ loads Cloudflare's counting tag more than once. Visits to this live page may be counted twice.")).toBeVisible();
      await expect(list.getByText("loads Cloudflare's counting tag more than once", { exact: false })).toHaveCount(1);
      expect(errors).toEqual([]);
      console.log(`ok site counting from host routes at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
