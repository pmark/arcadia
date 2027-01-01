import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "../../../apps/web/scripts/check-browser.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = resolve(root, "test-results/one-conversation");
const sketch = "/docs/design/prototypes/one-conversation.html";
const states = ["talk", "move", "moved", "idea", "unclear", "stuck", "none", "find"];
const errors = [];
const browser = await launchCheckBrowser({ onEvent: (event) => errors.push(event) });

try {
  await mkdir(output, { recursive: true });
  for (const width of [320, 390, 1440]) {
    for (const colorScheme of ["light", "dark"]) {
      const height = width === 1440 ? 900 : 844;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme, deviceScaleFactor: 2, hasTouch: width < 700 });
      await context.route(`${SAMPLE_ORIGIN}/**`, (route) => {
        const path = new URL(route.request().url()).pathname;
        const designFile = path === sketch;
        const appStyle = path.startsWith("/apps/web/src/styles/") && path.endsWith(".css");
        const fontPath = path.replace("/apps/web/src/styles/@fontsource-variable/", "/apps/web/node_modules/@fontsource-variable/");
        const font = fontPath.startsWith("/apps/web/node_modules/@fontsource-variable/") && path.endsWith(".woff2");
        const file = resolve(root, `.${fontPath}`);
        if (path === "/favicon.ico") return route.fulfill({ status: 204 });
        if (!file.startsWith(`${resolve(root)}${sep}`) || !(designFile || appStyle || font)) return route.abort();
        return route.fulfill({ path: file });
      });
      const page = await context.newPage();
      const open = (state, extra = "") => page.goto(`${SAMPLE_ORIGIN}${sketch}?state=${state}&scheme=${colorScheme}${extra}`);
      for (const state of states) {
        await open(state);
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${state}, ${width}, ${colorScheme}`);
        const buttons = page.getByRole("button");
        for (const button of await buttons.all()) {
          const box = await button.boundingBox();
          assert.ok(box && box.width >= 44 && box.height >= 44, `${state}: ${await button.textContent()} ${JSON.stringify(box)}`);
        }
        for (const message of await page.locator(".msg").all()) {
          assert.match(await message.locator(".thread-mark").innerText(), /\S · \S/);
        }
        if (state !== "find") assert.equal(await page.getByRole("textbox", { name: "Message to Coe" }).count(), 1);
        assert.equal(await page.locator(".card, [role=alert], .thread-mark-ask").count(), 0);
        if (width !== 320 && (colorScheme === "light" || state === "talk" || state === "stuck")) {
          await page.screenshot({ path: resolve(output, `v2-${state}-${width}-${colorScheme}.png`) });
        }
      }

      await open("talk", "&name=Rowan");
      assert.equal(await page.getByRole("heading", { name: "Rowan" }).count(), 1);
      const draft = page.getByRole("textbox", { name: "Message to Rowan" });
      const move = page.getByRole("button", { name: "Move", exact: true });
      if (width < 700) await move.tap();
      else await move.press("Enter");
      await page.getByRole("button", { name: "Spring issue Marsh Post" }).click();
      await page.getByRole("status").filter({ hasText: "Moved to Marsh Post · Spring issue" }).waitFor();
      assert.equal(await page.locator(".msg").count(), 1);
      await page.getByRole("button", { name: "Undo" }).click();
      await page.getByRole("button", { name: "Find in the conversation" }).click();
      await page.getByRole("searchbox").fill("testers");
      assert.equal(await page.locator(".picks button:visible").count(), 1);
      await page.getByRole("button", { name: /Thanking testers No project/ }).click();
      await page.getByText("About Thanking testers", { exact: true }).waitFor();
      await draft.fill("A draft I want to keep");
      await page.getByRole("button", { name: "Close conversation" }).click();
      await page.getByRole("button", { name: "Talk with Rowan" }).click();
      assert.equal(await draft.inputValue(), "A draft I want to keep");

      await open("unclear");
      assert.equal(await page.getByRole("button", { name: "Send" }).isDisabled(), true);
      await page.getByRole("button", { name: "Another project" }).click();
      await page.getByRole("button", { name: "Kettle" }).click();
      await page.getByText("About Kettle · New topic", { exact: true }).waitFor();
      assert.equal(await page.getByRole("textbox", { name: "Message to Coe" }).inputValue(), "Change the headline");

      await open("idea");
      await page.getByRole("button", { name: "Start", exact: true }).press("Enter");
      await page.getByRole("status").filter({ hasText: /^Started$/ }).waitFor();

      await open("stuck");
      assert.equal(await page.locator('.msg[data-from="persona"]').count(), 1);
      await page.getByRole("button", { name: "Check and continue" }).click();
      await page.getByRole("status").filter({ hasText: /check for the first email/ }).waitFor();
      assert.equal(await page.locator('.msg[data-from="persona"]').count(), 1);
      assert.doesNotMatch(await page.locator(".talk").innerText(), /\b(session|context|handoff)\b/i);
      await context.close();
      console.log(`OK ${width} ${colorScheme}: ${states.length} views plus Move, Undo, Find, No project, draft, clarification, Start and recovery`);
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
