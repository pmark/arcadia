/**
 * The rover world reads the same request facts as Project, Focus and Zen
 * (docs/design/zen/rover-world.md, "Why it matters, and how long it takes"),
 * in a real browser against the real host code on scratch records: the MIDI
 * example of tests/e2e/fixtures/sharedNext.ts, whose phone check has "Run the
 * release test" waiting on it and ten minutes by its instructions.
 *
 * It opens no port: the host's routes answer through Playwright's routing, as
 * check-vision.ts does, in the check browser (check-browser.mjs).
 *
 * Run from the repository root, after building arcadia-web:
 *   (cd apps/web && npx vite build)
 *   node --import tsx apps/web/scripts/check-world-facts.ts
 * ARCADIA_PROOF_DIR=<folder> saves the pictures there.
 */
import { expect, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sharedNextState, RELEASE_TEST } from "../../../tests/e2e/fixtures/sharedNext.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const WHY = `“${RELEASE_TEST}” waits on it. It takes about 10 minutes.`;
const build = new URL("../dist/", import.meta.url);
const proof = process.env.ARCADIA_PROOF_DIR;
if (proof) mkdirSync(proof, { recursive: true });
const root = mkdtempSync(join(tmpdir(), "arcadia-world-facts-"));
const errors: string[] = [];
const missing = new Set<string>();
const browser = await launchCheckBrowser({ onEvent: (entry) => errors.push(`${entry.kind}: ${entry.text} ${entry.url ?? ""}`) });

async function serve(page: Page, source: object) {
  await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
      const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      return route.fulfill({ path: new URL(path, build).pathname }).catch(() => route.fulfill({ status: 404 }));
    }
    const hit = matchRoute(request.method(), url.pathname.slice(OPERATOR_API_PREFIX.length));
    if (!hit) {
      missing.add(`${request.method()} ${url.pathname}`);
      return route.fulfill({ status: 404, json: { message: "Not on this host" } });
    }
    if (request.method() !== "GET") return route.fulfill({ status: 403, json: { message: "This check writes nothing" } });
    try {
      const json: unknown = await (ROUTES[hit.name] as { call: (self: object, ...args: unknown[]) => unknown }).call(source, hit.params, url.searchParams, null);
      return route.fulfill({ json: json ?? null });
    } catch (error) {
      return route.fulfill({ status: 503, json: { message: error instanceof Error ? error.message : String(error) } });
    }
  });
}

let failed = false;
try {
  const { source } = sharedNextState(join(root, "host"));
  for (const [name, width, height, mobile] of [["phone", 390, 844, true], ["desk", 1440, 900, false]] as const) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    const page = await context.newPage();
    await serve(page, source);
    try {
      await page.goto(`${SAMPLE_ORIGIN}/`);
      await expect(page.getByRole("navigation", { name: "Getting around" }).or(page.getByText("Everything in a list")).first()).toBeVisible({ timeout: 30_000 });
      // The question over the scene says it first.
      const ask = page.locator("#world-ask", { hasText: "Check playback on the phone." });
      await expect(ask).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(WHY, { exact: true })).toBeVisible();
      if (proof) await page.screenshot({ path: join(proof, `${name}-question.png`) });
      // Not now: the reports go on, and the rover's own says it too.
      for (let left = 4; left > 0 && (await page.locator("#world-ask").count()); left--) {
        await page.getByRole("button", { name: "Not now" }).first().click();
        await page.waitForTimeout(400);
      }
      // Left alone, the tour comes to the rover's own report, which says it too.
      const said = page.locator(".world-caption, .world-spot").filter({ hasText: WHY });
      await expect(said.first()).toBeVisible({ timeout: 90_000 });
      if (proof) await page.screenshot({ path: join(proof, `${name}-rover.png`) });
      // The list says it under the request too.
      const choose = page.getByRole("button", { name: "Everything in a list" });
      if (!(await choose.isVisible())) await page.getByRole("button", { name: "Something else" }).first().click();
      await choose.click();
      await expect(page.locator(".world-asks li").filter({ hasText: WHY }).first()).toBeVisible();
      await expect(page.getByText(/unknown/i)).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (proof) await page.screenshot({ path: join(proof, `${name}-list.png`), fullPage: true });
      console.log(`ok ${name} ${width}`);
    } catch (error) {
      failed = true;
      if (proof) await page.screenshot({ path: join(proof, `${name}-failed.png`) }).catch(() => {});
      console.log(`FAIL ${name} ${width}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
// The routes only the full host serves (app update, pull requests, coordinator) answer 404 here, as on an older host.
const expected = (line: string) => /^console-error: Failed to load resource: the server responded with a status of 404/.test(line) && [...missing].every((one) => /\/(?:app\/update|prs|coordinator)$/.test(one));
errors.splice(0, errors.length, ...errors.filter((line) => !expected(line)));
if (errors.length) console.log(errors.join("\n"));
if (missing.size) console.log(`Not on this host: ${[...missing].join(", ")}`);
process.exit(failed || errors.length ? 1 : 0);
