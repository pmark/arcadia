import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { LISTEN, walkAwayHost } from "./fixtures/walkAway.ts";
// Register the companion room-display journey in the existing Operator CI entry point.
import "./room-display.ts";

test("REQ-08 phone home, deliberate routes and saved offline shell", async ({ browser }) => {
  test.setTimeout(120_000);
  const root = mkdtempSync(join(tmpdir(), "arcadia-zen-launchpad-"));
  const dist = join(root, "dist");
  try {
    await promisify(execFile)("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], { timeout: 60_000 });
    const host = await walkAwayHost(join(root, "fixture"), dist, "prepared");
    const phone = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
    try {
      const page = await phone.newPage();
      const zen = page.locator(".zen");
      const full = page.locator(".focus");
      const show = zen.getByRole("link", { name: "My next best step", exact: true });
      const home = `${host.url}#/`;
      const draft = "Check whether MIDI Opener remembers the input device";

      // Operator opens on the rovers; this journey is Zen's, chosen by its link and remembered.
      await page.goto(`${host.url}?world=0`);
      await expect(show).toBeVisible();
      await expect(zen.locator(".zen-step .t-title")).toHaveText(LISTEN);
      await expect(zen.locator(".zen-step .project-name")).toContainText("MIDI Opener");
      await expect(zen.locator(".zen-choices .btn-large")).toHaveCount(2);
      await expect(zen.getByRole("link", { name: "Full view" })).toHaveClass(/btn-quiet/);
      expect(await page.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth }))).toEqual({ width: 360, content: 360 });

      await zen.getByRole("link", { name: "Full view" }).click();
      await expect(full).toBeVisible();
      await page.reload();
      await expect(full).toBeVisible();
      const bookmark = await phone.newPage();
      await bookmark.goto(home);
      await expect(bookmark.getByRole("link", { name: "My next best step", exact: true })).toBeVisible();
      await bookmark.close();
      await page.getByRole("link", { name: "Back to the calm view" }).click();
      await expect(show).toBeVisible();

      await page.goto(`${host.url}#/settings`);
      const homeSetting = page.getByRole("region", { name: "Home on this device" });
      await homeSetting.getByRole("button", { name: "Full view" }).click();
      await page.goto(home);
      await expect(full).toBeVisible();
      await page.goto(`${host.url}#/settings`);
      await homeSetting.getByRole("button", { name: "Rovers", exact: true }).click();
      await page.goto(home);
      await expect(page.locator(".world h1")).toBeAttached();
      await page.goto(`${host.url}#/settings`);
      await homeSetting.getByRole("button", { name: "Calm view", exact: true }).click();
      await page.goto(home);
      await expect(show).toBeVisible();

      await page.goto(`${host.url}#/p/midi`);
      await expect(page.getByRole("heading", { name: "MIDI Opener", exact: true })).toBeVisible();
      expect(new URL(page.url()).hash).toBe("#/p/midi");
      const reply = page.locator("main textarea").first();
      await expect(reply).toBeVisible();
      await reply.fill("I got as far as choosing the input");
      await page.reload();
      await expect(reply).toHaveValue("I got as far as choosing the input");
      expect(new URL(page.url()).hash).toBe("#/p/midi");
      await page.goto(`${host.url}#/pair/4821`);
      expect(new URL(page.url()).hash).toBe("#/pair/4821");
      await expect(zen).toHaveCount(0);
      await expect.poll(() => host.writes).toContainEqual({ path: "/api/v1/pair/accept", status: 503 });
      await page.goto(home);
      await show.click();
      await zen.getByRole("link", { name: "Do this now", exact: true }).click();
      await expect(page.getByRole("dialog").getByRole("heading", { name: LISTEN })).toBeVisible();
      await expect.poll(() => host.api.resumeStep()).toMatchObject({ code: host.step.code, title: LISTEN });
      await page.reload();
      await expect(page.getByRole("dialog").getByRole("heading", { name: LISTEN })).toBeVisible();

      // Upgrade a previously cached page in place while keeping the old reply and storage.
      await page.goto(home);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.evaluate(async () => {
        const cache = await caches.open("arcadia-offline-v1");
        await cache.put("/", new Response("Old Operator shell", { headers: { "content-type": "text/html" } }));
        localStorage.removeItem("arcadia.zen");
        sessionStorage.setItem("arcadia.zen.full", "1");
      });
      await page.reload();
      await expect(full).toBeVisible();
      expect(new URL(page.url()).hash).toBe("#/focus");
      await page.goto(home);
      await expect(show).toBeVisible();
      await page.goto(`${host.url}#/p/midi`);
      await expect(reply).toHaveValue("I got as far as choosing the input");
      await page.goto(home);
      await expect(show).toBeVisible();
      await zen.getByRole("link", { name: "Start something" }).click();
      const field = zen.getByRole("textbox", { name: "What would you like done?" });
      await field.fill(draft);
      await page.waitForFunction(async () => {
        const cache = await caches.open("arcadia-offline-v1");
        const [shell, rank] = await Promise.all([cache.match("/"), cache.match("/api/v1/work-priority?v=2")]);
        return !!rank && !!shell && (await shell.text()).includes('id="root"');
      });
      await phone.setOffline(true);
      await page.reload();
      await expect(field).toHaveValue(draft);
      await expect(zen.getByText("Unsent draft")).toBeVisible();
      await expect(zen.getByRole("button", { name: "Next" })).toBeDisabled();
      await zen.getByRole("button", { name: "Back", exact: true }).click();
      await expect(zen.getByText(/Saved status/)).toBeVisible();
      await expect(show).toHaveCount(0);
      await phone.setOffline(false);
      await expect(show).toBeVisible();
      await zen.getByRole("link", { name: "Resume draft" }).click();
      await expect(field).toHaveValue(draft);
      await expect(zen.getByRole("button", { name: "Next" })).toBeEnabled();
      const expectedWrites = [{ path: "/api/v1/pair/accept", status: 503 }, { path: "/api/v1/resume-step", status: 200 }, { path: "/api/v1/last-look", status: 200 }];
      expect(host.writes.filter((write) => !expectedWrites.some(({ path, status }) => write.path === path && write.status === status))).toEqual([]);
      expect(host.workerStarts()).toBe(0);
    } finally {
      await phone.close();
      await host.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
