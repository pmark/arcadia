import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { OPERATOR_API_PREFIX } from "../../apps/web/src/contract/operator.ts";
import { AT, IMPORT_RUNNING, MILESTONE, PHONE, RELEASE_TEST, WORDING, sharedNextHost } from "./fixtures/sharedNext.ts";

/**
 * REQ-07: Project and Focus put the same recommendation first, at phone and
 * desk widths, from one host read (components/SharedNext.tsx). The MIDI
 * example runs with imports active and a release test waiting.
 */
const run = promisify(execFile);
const panel = (page: Page) => page.getByRole("region", { name: "Do this next" });
const sheet = (page: Page) => page.getByRole("dialog");
const fact = (page: Page, term: string) => panel(page).locator(".shared-top dl > div").filter({ has: page.locator("dt", { hasText: term }) }).locator("dd");
const POLL = 15_000;
/** What is first: Focus names it on the control; a Project page sets it large above "Do this now". */
const first = (page: Page) => page.url().includes("/p/") ? panel(page).locator(".shared-title") : panel(page).locator(".btn-primary");

async function showsPhoneCheck(page: Page, focus: boolean) {
  const p = panel(page);
  await expect(p.locator(".btn-primary")).toHaveCount(1);
  await expect(first(page)).toHaveText(PHONE);
  if (focus) await expect(p.getByText(`${MILESTONE} · 0 of 2 steps`)).toBeVisible();
  else {
    await expect(p.locator(".btn-primary")).toHaveText("Do this now");
    await expect(p.getByRole("heading", { name: MILESTONE })).toBeVisible();
    await expect(p.getByText("0 of 2 steps", { exact: true })).toBeVisible();
    // Coming back to the page finds the fold as it was left.
    if ((await p.locator(".shared-why").getAttribute("open")) === null) await p.getByText("Why this, and what comes next").click();
  }
  await expect(p.getByText(`Import cleanup: ${IMPORT_RUNNING}`).first()).toBeVisible();
  await expect(fact(page, "Wait")).toHaveText("Ready for 2 hours");
  await expect(fact(page, "Effort")).toHaveText("About 10 minutes, by its instructions");
  await expect(fact(page, "Consequence")).toHaveText("Consequence in 7 hours");
  if (focus) await p.getByText("Why first?").click();
  await expect(p.locator(".shared-why")).toContainText(`“${RELEASE_TEST}” waits on it`);
  if (focus) {
    await expect(p.locator(".shared-why")).toContainText(`Consequence dates put “${PHONE}” ahead (2026-12-19 19:00:00 UTC), with “${WORDING}” next (2026-12-22 12:00:00 UTC).`);
    const time = p.getByRole("combobox", { name: "Time available for this block" });
    await time.selectOption("5");
    await expect(p.locator(".btn-primary")).toHaveText(WORDING);
    await expect(p.getByRole("status")).toContainText(`The recommendation changes to “${WORDING}”`);
    await time.selectOption("");
    await expect(p.locator(".btn-primary")).toHaveText(PHONE);
  } else {
    await expect(p.locator(".shared-why")).toContainText(`It comes before “${WORDING}” because its consequence is due sooner than “${WORDING}”'s.`);
  }
  await expect(p.getByRole("list", { name: "Next steps" }).getByRole("link", { name: WORDING })).toBeVisible();
  expect(await p.getByRole("list", { name: "Next steps" }).getByRole("listitem").count()).toBeLessThanOrEqual(3);
  const also = p.getByRole("navigation", { name: "Also here" });
  await expect(also.getByRole("link", { name: /^Conversation/ })).toBeVisible();
  await expect(also.getByRole("link", { name: "Vision" })).toBeVisible();
  // No sideways scrolling at either width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test("REQ-07 Project and Focus share the MIDI recommendation at 360 and 1280", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const root = mkdtempSync(join(tmpdir(), "arcadia-shared-next-"));
  const dist = join(root, "dist");
  const closers: Array<() => Promise<void>> = [];
  try {
    await run("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], {
      timeout: 120_000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024
    });
    const host = await sharedNextHost(join(root, "host"), dist);
    closers.push(host.close);
    const pages: Record<string, Page> = {};
    for (const [name, width, mobile] of [["phone", 360, true], ["desk", 1280, false]] as const) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
      closers.push(() => context.close());
      const page = await context.newPage();
      await page.clock.install({ time: AT });
      pages[name] = page;
      for (const route of ["?zen=0#/board", "?zen=0#/p/midi"]) {
        await page.goto(`${host.url}${route}`);
        await showsPhoneCheck(page, !route.includes("/p/"));
        // Pause is reachable: in the panel on Focus, in the Project header on the Project page.
        await expect(route.includes("/p/") ? page.locator(".pause-button") : panel(page).getByRole("button", { name: "Pause MIDI Opener" })).toBeVisible();
        if (name === "phone" && !route.includes("/p/")) {
          // Fitting the day keeps every control on the screen, even with long step titles on the buttons.
          const fit = page.locator("details.tool-fold").filter({ has: page.getByRole("heading", { name: "How long do you have?" }) });
          await fit.locator("summary").click();
          await fit.getByRole("button", { name: "1 hour" }).click();
          await fit.getByRole("radio", { name: "Low" }).check();
          await expect(fit.getByRole("button", { name: /^Shorten today/ }).first()).toBeVisible();
          for (const control of await fit.getByRole("button").all()) {
            const box = (await control.boundingBox())!;
            expect(box.x >= 0 && box.x + box.width <= 360, await control.innerText()).toBe(true);
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        }
        await page.screenshot({ path: testInfo.outputPath(`${name}-${route.includes("/p/") ? "project" : "focus"}.png`), fullPage: true });
      }
    }
    const { phone, desk } = pages;
    // Phone on Focus, desk on the Project page; both read the same host revision.
    await phone.goto(`${host.url}?zen=0#/board`);
    await desk.goto(`${host.url}?zen=0#/p/midi`);
    await showsPhoneCheck(phone, true);
    await showsPhoneCheck(desk, false);
    await expect(panel(desk)).toHaveAttribute("data-work-revision", (await panel(phone).getAttribute("data-work-revision"))!);
    expect(host.writes).toEqual([]);
    const releaseTest = host.api.getProject("midi").tasks.find(({ title }) => title === RELEASE_TEST)!;
    expect(releaseTest.status).toBe("ready");

    // Declining the phone check: put it off until tomorrow. The wording choice is exposed on both.
    await panel(phone).locator(".btn-primary").click();
    await sheet(phone).getByRole("button", { name: "I can't do this now" }).click();
    await sheet(phone).getByRole("radio", { name: "Tomorrow" }).click();
    await sheet(phone).getByRole("button", { name: "Put it off: tomorrow" }).click();
    await expect(sheet(phone)).toHaveCount(0);
    await expect(panel(phone).locator(".btn-primary")).toHaveText(WORDING);
    await desk.clock.fastForward(POLL);
    await expect(first(desk)).toHaveText(WORDING);
    await expect(fact(desk, "Consequence")).toHaveText("Consequence in 3 days");
    expect(host.api.board().steps.find(({ code }) => code === host.phoneCode)?.parked).toBeTruthy();

    // Completing the wording step: the recommendation holds until the host's receipt, then both advance without a reload.
    await panel(phone).locator(".btn-primary").click();
    let release: () => void = () => {};
    let holding = false;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await phone.route(`**${OPERATOR_API_PREFIX}/board/${host.wordingCode}/**`, async (route) => {
      // Only the completion waits; the tick before it goes through.
      if (route.request().method() !== "GET" && /"done":true/.test(route.request().postData() ?? "")) {
        holding = true;
        await held;
      }
      await route.continue();
    });
    await sheet(phone).getByRole("button", { name: /^Done\s*:/ }).click();
    await sheet(phone).getByRole("button", { name: `Mark ${host.wordingCode} done`, exact: true }).click();
    await desk.clock.fastForward(POLL);
    await phone.clock.fastForward(POLL);
    await expect.poll(() => holding).toBe(true);
    for (const page of [desk, phone]) await expect(first(page)).toHaveText(WORDING);
    expect(host.api.getProject("midi").tasks.find(({ id }) => id === host.wordingTask)?.status).not.toBe("done");
    release();
    await expect(sheet(phone)).toHaveCount(0);
    await expect.poll(() => host.api.getProject("midi").tasks.find(({ id }) => id === host.wordingTask)?.operatorCompletedAt).toBeTruthy();
    await expect(panel(phone).locator(".btn-primary")).not.toHaveText(WORDING);
    await desk.clock.fastForward(POLL);
    await expect(panel(desk).locator(".shared-title", { hasText: WORDING })).toHaveCount(0);
    await expect(panel(desk)).toHaveAttribute("data-work-revision", (await panel(phone).getAttribute("data-work-revision"))!);
    // The listing has one step finished now, the release none: each count under its own milestone.
    const listing = await panel(desk).getByRole("heading", { name: /Store listing/ }).count();
    await expect(panel(desk).getByText(listing ? "1 of 2 steps" : "0 of 2 steps", { exact: true })).toBeVisible();
    // Nothing was started by any of this.
    expect(host.api.store.listProjectSlugs().flatMap((slug) => host.api.getProject(slug).tasks.flatMap((t) => t.attempts)).map(({ id }) => id)).toEqual(["att_import"]);
  } finally {
    await Promise.allSettled(closers.reverse().map((close) => close()));
    rmSync(root, { recursive: true, force: true });
  }
});
