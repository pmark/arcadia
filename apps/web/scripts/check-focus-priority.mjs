import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { register } from "tsx/esm/api";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";
import { SIZES } from "./browser-check.mjs";

register();
const { sharedNextState, PHONE, WORDING } = await import("../../../tests/e2e/fixtures/sharedNext.ts");
const { OPERATOR_API_PREFIX } = await import("../src/contract/operator.ts");
const { matchRoute, ROUTES } = await import("../src/contract/routes.ts");

// Use the real host source on throwaway project records, with Playwright routing in place of a listening port.
const errors = [];
const browser = await launchCheckBrowser({ onEvent: (event) => errors.push(event) });
const root = mkdtempSync(join(tmpdir(), "arcadia-focus-priority-"));
try {
  for (const [size, options] of Object.entries(SIZES)) {
    const { api, source } = sharedNextState(join(root, size));
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
        return route.fulfill({ path: join(process.env.ARCADIA_WEB_DIST, url.pathname === "/" ? "index.html" : url.pathname.slice(1)) });
      }
      const hit = matchRoute(request.method(), url.pathname.slice(OPERATOR_API_PREFIX.length));
      if (!hit) return route.fulfill({ status: 404, json: { message: "Not on this host" } });
      const json = await ROUTES[hit.name].call(source, hit.params, url.searchParams, request.postDataJSON());
      return route.fulfill({ json: json ?? null });
    });
    await page.goto(`${SAMPLE_ORIGIN}/#/focus`);
    const panel = page.getByRole("region", { name: "Do this next" });
    const top = panel.locator(".shared-top .btn-primary");
    await expect(top).toHaveText(PHONE);
    await panel.getByText("Why first?", { exact: true }).click();
    const why = panel.locator(".shared-why");
    await expect(why).toContainText(`Consequence dates put “${PHONE}” ahead (2026-12-19 19:00:00 UTC), with “${WORDING}” next (2026-12-22 12:00:00 UTC).`);
    await expect(why.getByText(/^No record for /)).toHaveCount(1);
    await expect(why.locator("dd").filter({ hasText: /^Unknown$/ })).toHaveCount(0);
    const energy = why.getByRole("combobox", { name: "Available energy" });
    await expect(energy.locator("option:checked")).toHaveText("Unknown");
    await energy.selectOption("low");
    await expect(top).toHaveText(WORDING);
    await expect(why.getByRole("status")).toContainText(`Low energy changes the recommendation to “${WORDING}”`);
    const dayFit = page.getByRole("region", { name: "How long do you have?" });
    await dayFit.locator("summary").click();
    await expect(dayFit.getByRole("radio", { name: "Low" })).toBeChecked();
    await dayFit.getByRole("radio", { name: "Usual" }).check();
    await expect(energy).toHaveValue("usual");
    await expect(top).toHaveText(PHONE);
    // The step that fits is also Focus's first, so nothing says they differ.
    await dayFit.getByRole("button", { name: "1 hour" }).click();
    await expect(dayFit.getByRole("link", { name: PHONE })).toBeVisible();
    await expect(dayFit.getByText(/^Focus has “/)).toHaveCount(0);
    const choice = why.getByRole("combobox", { name: "Your first step" });
    await choice.selectOption({ label: `${PHONE} · MIDI Opener` });
    await why.getByRole("button", { name: "Keep my choice first" }).click();
    await expect.poll(() => api.focusChoice()?.title).toBe(PHONE);
    await energy.selectOption("low");
    await expect(why.getByText(/stays first until you change it/)).toBeVisible();
    await expect(top).toHaveText(PHONE);
    await why.getByRole("combobox", { name: "Time available for this block" }).selectOption("5");
    await expect(why.getByText(/The recommendation holds at low or usual energy/)).toBeVisible();
    await expect(top).toHaveText(PHONE);
    await energy.selectOption("usual");
    await choice.selectOption({ label: `${WORDING} · MIDI Opener` });
    await why.getByRole("button", { name: "Keep my choice first" }).click();
    await expect(dayFit.getByText(`Focus has “${WORDING}” first.`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await context.close();
    console.log(`ok ${size} ${options.viewport.width}: compared host facts, shared energy and saved choice`);
  }
  expect(errors.filter(({ kind, text }) => kind !== "console-error" || !text.includes("status of 404"))).toEqual([]);
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
