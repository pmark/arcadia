/**
 * A plan stopped at the operator's own step counts with the open cards by the
 * one rule (src/design/attention.ts), in a real browser against the real host
 * code on scratch records: the Focus badge, Zen, Portfolio and the brief all
 * say the same number, and the stopped plan is named with what waits on it.
 *
 * It opens no port: the host's routes answer through Playwright's routing, as
 * check-world-facts.ts does, in the check browser (check-browser.mjs).
 *
 * Run from the repository root, after building arcadia-web:
 *   (cd apps/web && npx vite build)
 *   node --import tsx apps/web/scripts/check-stopped-at-you.ts
 * ARCADIA_PROOF_DIR=<folder> saves the pictures there.
 */
import { expect, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const build = new URL("../dist/", import.meta.url);
const proof = process.env.ARCADIA_PROOF_DIR;
if (proof) mkdirSync(proof, { recursive: true });
const root = mkdtempSync(join(tmpdir(), "arcadia-stopped-at-you-"));
const errors: string[] = [];
const missing = new Set<string>();
const browser = await launchCheckBrowser({ onEvent: (entry) => errors.push(`${entry.kind}: ${entry.text} ${entry.url ?? ""}`) });

/** Scratch host records: one plan stopped at the operator's step, one open question elsewhere. */
function scratch(dir: string) {
  const now = new Date();
  const api = new LoopApi(join(dir, "loop"), {}, () => now);
  api.registerProject({ slug: "shop", title: "Corner Shop", repoPath: dir });
  api.registerProject({ slug: "garden", title: "Garden Planner", repoPath: dir });
  const plan = api.addPlan("shop", { title: "Open the online shop", outcome: "Customers can pay" });
  const build = api.addTask("shop", { planId: plan.id, title: "Build the checkout", acceptance: ["It builds"] });
  api.addTask("shop", {
    planId: plan.id, title: "Sign the payment provider's form", owner: "operator", dependsOn: [build.id],
    instructions: [{ text: "Choose how to sign the form.", minutes: 5, recommendation: "Sign online", reason: "The provider confirms receipt immediately.", link: "https://payments.example/forms/shop" }], acceptance: ["The form is signed"]
  });
  api.addTask("shop", { planId: plan.id, title: "Turn on card payments", acceptance: ["A test payment goes through"] });
  api.addTask("shop", { planId: plan.id, title: "Tell the regulars", acceptance: ["They know"] });
  api.setPlanStatus("shop", plan.id, "approved");
  api.store.updateProject("shop", (project) => {
    project.tasks.find(({ id }) => id === build.id)!.status = "done";
  }, now);
  api.store.updateCards((file) => raiseCard(file, {
    project: "garden", taskId: null, kind: "needs-you", questionKey: "beds", title: "Plant the raised beds first?", body: "",
    options: [{ id: "yes", label: "Yes", consequence: "Beds first" }, { id: "no", label: "No", consequence: "Borders first" }]
  }, now));
  api.board();
  return createLoopSource(api, { conversationsDir: join(dir, "conversations"), visitsFile: join(dir, "visits.json") });
}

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
    // Focus records the visit on this disposable host.
    if (request.method() !== "GET" && hit.name !== "rememberStep" && hit.name !== "keepLook") {
      return route.fulfill({ status: 403, json: { message: `Unexpected write: ${hit.name}` } });
    }
    try {
      const json: unknown = await (ROUTES[hit.name] as { call: (self: object, ...args: unknown[]) => unknown }).call(source, hit.params, url.searchParams, request.postDataJSON());
      return route.fulfill({ json: json ?? null });
    } catch (error) {
      return route.fulfill({ status: 503, json: { message: error instanceof Error ? error.message : String(error) } });
    }
  });
}

let failed = false;
try {
  const source = scratch(root);
  for (const [name, width, height, mobile] of [["phone", 390, 844, true], ["desk", 1440, 900, false]] as const) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    const page = await context.newPage();
    await serve(page, source);
    try {
      // Portfolio: the badge and the Needs you row say two, and the stopped plan is one tap away.
      await page.goto(`${SAMPLE_ORIGIN}/#/projects`);
      await expect(page.locator(".needs-total")).toHaveText("2 things", { timeout: 30_000 });
      await expect(page.locator(".nav-badge").first()).toHaveText("2");
      const stopped = page.getByRole("link", { name: /“Open the online shop” has stopped at your step “Sign the payment provider's form”\. “Turn on card payments” and 1 more wait on it\. About 5 min\./ });
      await expect(stopped).toBeVisible();
      expect(await stopped.getAttribute("href")).toMatch(/focus|step/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (proof) await page.screenshot({ path: join(proof, `${name}-portfolio.png`), fullPage: true });
      await stopped.click();
      const stage = page.locator(".next-up", { hasText: "Sign the payment provider's form" });
      await expect(stage).toContainText("The provider confirms receipt immediately.");
      await expect(stage.getByRole("link", { name: /Open payments\.example/ })).toHaveAttribute("href", "https://payments.example/forms/shop");
      await stage.getByRole("link", { name: "Do it myself" }).click();
      const sheet = page.getByRole("dialog", { name: "Sign the payment provider's form" });
      await expect(sheet).toBeVisible();
      for (const words of ["Choose how to sign the form.", "about 5 min", "Arcadia recommends", "Sign online", "The provider confirms receipt immediately.", "Turn on card payments"]) {
        await expect(sheet.getByText(words, { exact: false }).first()).toBeVisible();
      }
      const link = sheet.getByRole("link", { name: /Open payments\.example/ });
      await expect(link).toHaveAttribute("href", "https://payments.example/forms/shop");
      await expect(link).toBeInViewport();
      expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (proof) await page.screenshot({ path: join(proof, `${name}-step.png`) });
      // Zen: the same number.
      // The rover world, the first screen, already leads with the shared order's first: the stopped step.
      await page.goto(`${SAMPLE_ORIGIN}/#/zen`);
      await expect(page.locator("#world-ask", { hasText: "Sign the payment provider's form" })).toBeVisible({ timeout: 30_000 });
      if (proof) await page.screenshot({ path: join(proof, `${name}-world.png`) });
      // Zen itself (the world switched off for this page).
      await page.goto(`${SAMPLE_ORIGIN}/?world=0#/zen`);
      await expect(page.locator("#zen-sentence")).toHaveText(/Two things need you\./, { timeout: 30_000 });
      if (proof) await page.screenshot({ path: join(proof, `${name}-zen.png`), fullPage: true });
      // The brief: the same number, and it says the plan stopped at the operator and what waits on it.
      await page.goto(`${SAMPLE_ORIGIN}/#/brief`);
      await expect(page.locator("#brief-headline")).toHaveText(/2 things need you\./, { timeout: 30_000 });
      await expect(page.locator(".brief-lines")).toContainText("has stopped at");
      await expect(page.locator(".brief-lines")).toContainText("“Turn on card payments” and 1 more step wait on it");
      if (proof) await page.screenshot({ path: join(proof, `${name}-brief.png`), fullPage: true });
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
const expected = (line: string) => /^console-error: Failed to load resource: the server responded with a status of 404/.test(line) && [...missing].every((one) => /^GET .*\/(?:app\/update|prs|coordinator|governed-activations|drafts)$/.test(one));
errors.splice(0, errors.length, ...errors.filter((line) => !expected(line)));
if (errors.length) console.log(errors.join("\n"));
if (missing.size) console.log(`Not on this host: ${[...missing].join(", ")}`);
process.exit(failed || errors.length ? 1 : 0);
