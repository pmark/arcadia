/** Built Operator over its HTTP client, routes and Loop store. No port, live workspace or model. */
import { expect } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { threadsFile } from "../server/threads.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const root = mkdtempSync(join(tmpdir(), "operator-schedules-"));
const errors: string[] = [];
const browser = await launchCheckBrowser({ onEvent: (event: { kind: string; text: string }) => {
  if (event.kind !== "console-error" || !event.text.includes("404")) errors.push(event.text);
} });
try {
  for (const [name, width, height] of [["phone", 390, 844], ["laptop", 1440, 900]] as const) {
    const mobile = name === "phone";
    const dir = join(root, name);
    let at = new Date("2026-12-28T16:00Z");
    const now = () => at;
    const api = new LoopApi(dir, { ARCADIA_LOOP: "1" }, now);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
    api.registerProject({ slug: "studio", title: "Studio", repoPath: dir });
    api.captureSchedule("shop", "1", "Every Monday, check the App Store listing");
    api.captureSchedule("studio", "2", "Daily, check the builds");
    api.captureSchedule("studio", "3", "Remind me Friday at 4 pm, review the launch notes");
    api.setEnabled(true);
    at = new Date("2026-12-28T18:00Z");
    const deps = { provider: "claude", spendCheck: () => ({ ok: true as const }), quietNow: () => false,
      launcher: { name: "test", start: async () => ({ id: "test" }), poll: async () => ({ kind: "done" as const, summary: "No change." }) } };
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    await api.pollWorkers({ ...deps, launcher: { ...deps.launcher, poll: async () => ({ kind: "done", summary: "The iOS build passed." }) } });
    const source = createLoopSource(new LoopApi(dir, {}, now), {
      now, conversationsDir: join(dir, "conversations"), threadsFile: threadsFile(join(dir, "operators"))
    });
    const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, colorScheme: mobile ? "light" : "dark", reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
        const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        return route.fulfill({ path: join(process.env.DIST ?? new URL("../dist/", import.meta.url).pathname, path) });
      }
      const hit = matchRoute(request.method(), url.pathname.slice(OPERATOR_API_PREFIX.length));
      if (!hit) {
        if (!/\/(?:app\/update|prs|coordinator)$/.test(url.pathname)) errors.push(url.pathname);
        return route.fulfill({ status: 404, json: { message: "Not on this host" } });
      }
      try {
        const json = await (ROUTES[hit.name] as { call: (self: object, ...args: unknown[]) => unknown })
          .call(source, hit.params, url.searchParams, request.postDataJSON());
        return route.fulfill({ json: json ?? null });
      } catch (error) {
        return route.fulfill({ status: 400, json: { message: String(error) } });
      }
    });
    try {
      await page.goto(`${SAMPLE_ORIGIN}/#/projects`);
      await page.getByRole("link", { name: "Scheduled work" }).click();
      const row = page.getByRole("article", { name: /Shop · check/ });
      await expect(row.getByRole("heading", { name: "check the App Store listing" })).toBeVisible();
      await expect(row.locator("time")).toHaveAttribute("datetime", "2027-01-04T17:00:00.000Z");
      await expect(row.locator("time")).toContainText("9:00 AM PST");
      await expect(row).toContainText("No change.");
      await expect(page.getByText("The iOS build passed.", { exact: false }).first()).toBeVisible();
      const shot = async (key: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const blocked = await row.locator("button, input, select").evaluateAll((controls) => controls.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.height < 44 || r.width < 44 || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }).map((el) => el.outerHTML));
        expect(blocked).toEqual([]);
        if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}-${key}.png`) });
      };
      await shot("list");
      await row.getByRole("button", { name: "Pause" }).click();
      await expect(row).toContainText("Paused");
      await row.getByRole("button", { name: "Change" }).click();
      await row.getByLabel("Repeat").selectOption("Wednesday");
      await row.locator("input[type=time]").fill("14:20");
      await shot("edit");
      await row.getByRole("button", { name: "Save paused" }).click();
      await expect(row).toContainText("Every Wednesday");
      await row.getByRole("button", { name: "Resume" }).click();
      await expect(row).toContainText("2:20 PM");
      await row.getByRole("button", { name: /Stop future/ }).click();
      await expect(row).toContainText("Stopped");
      await page.reload();
      await expect(row).toContainText("Stopped");
      await page.getByRole("link", { name: "Thread for check the builds" }).click();
      await expect(page.getByText(/The iOS build passed/).first()).toBeVisible();
      expect(new LoopApi(dir, {}, now).scheduledWork().find((j) => j.project === "shop")).toMatchObject({ stopped: true, nextAt: null });
      await page.goto(`${SAMPLE_ORIGIN}/#/brief`);
      await expect(page.locator(".brief-lines")).toContainText("The iOS build passed");
      await expect(page.locator(".brief-lines")).not.toContainText("No change");
      at = new Date("2026-12-28T18:05Z");
      api.captureSchedule("studio", "4", "Remind me today at 11 am, check the release");
      at = new Date("2026-12-28T19:01Z");
      await api.pollWorkers(deps);
      await page.reload();
      await expect(page.locator(".brief-lines")).toContainText("check the release");
      await page.getByText("1 more scheduled result").click();
      await expect(page.getByText(/The iOS build passed/).first()).toBeVisible();
      console.log(`ok ${name} ${width}`);
    } catch (error) {
      console.log(await page.locator("body").innerText({ timeout: 2000 }).catch(() => page.url()));
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}-failed.png`) }).catch(() => {});
      throw error;
    } finally {
      await context.close();
    }
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
