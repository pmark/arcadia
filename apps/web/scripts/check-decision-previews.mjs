/** Browser regression over the dev server's sample data. Run with node from the repository root. */
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const origin = process.argv[2] ?? "http://127.0.0.1:3030";
const browser = await chromium.launch();
try {
  for (const [width, height] of [[360, 780], [390, 844], [1280, 780]]) {
    for (const colorScheme of ["light", "dark"]) {
      const phone = width < 700;
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme,
        hasTouch: phone,
        reducedMotion: "reduce"
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      try {
        for (const surface of ["Focus", "room"]) {
          const route = surface === "Focus" ? "#/focus/card/card-ppn-icons" : "#/p/ppn/card/card-ppn-icons";
          await page.goto(`${origin}/?source=fixtures${route}`);
          const card = page.locator(surface === "Focus" ? ".card" : ".thread-card").filter({ has: page.locator(".icon-stage:visible") });
          const preview = card.locator(".icon-stage:visible");
          await expect(preview).toHaveCount(phone ? 1 : 2);
          for (const side of ["light", "dark"]) {
            if (phone) {
              const switcher = card.getByRole("group", { name: "Screen", exact: true });
              await switcher.getByRole("button", { name: side === "light" ? "Light" : "Dark", exact: true }).tap();
            }
            const stage = preview.and(page.locator(`[data-side="${side}"]`));
            const geometry = await stage.evaluate((element) => {
              const selectors = [".icon-tabs", ".icon-tiles", ".icon-tab-label", ".icon-tile-label"];
              const overflows = () =>
                document.documentElement.scrollWidth > window.innerWidth ||
                Array.from(element.querySelectorAll(selectors.join(","))).some((part) => part.scrollWidth > part.clientWidth + 1);
              const overflow = overflows();
              const labels = Array.from(element.querySelectorAll(".icon-tab-label, .icon-tile-label"));
              const originals = labels.map((label) => label.textContent);
              labels.forEach((label) => {
                label.textContent += "VeryLongPreviewLabel";
                label.style.fontSize = "200%";
              });
              const largeTextOverflow = overflows();
              labels.forEach((label, index) => {
                label.textContent = originals[index];
                label.style.removeProperty("font-size");
              });
              return {
                labels: Array.from(element.querySelectorAll(".icon-tab-label"), (label) => label.textContent),
                overflow,
                largeTextOverflow,
                sizes: [".icon-at-tab", ".icon-at-toolbar", ".icon-at-tile"].map((sel) => element.querySelector(sel).getBoundingClientRect().width)
              };
            });
            assert.deepEqual(geometry.labels, ["Harbor", "Meadow", "Lantern"]);
            assert.equal(geometry.overflow, false);
            assert.equal(geometry.largeTextOverflow, false);
            assert.deepEqual(geometry.sizes, [16, 32, 60]);

            const lantern = stage.getByRole("button", { name: /Lantern/ });
            await (phone ? lantern.tap() : lantern.press("Enter"));
            const dialog = page.getByRole("dialog", { name: "Picture, full size" });
            await expect(dialog).toBeVisible();
            await (phone ? dialog.getByRole("button", { name: "Close" }).tap() : page.keyboard.press("Escape"));
            await expect(dialog).toBeHidden();
            if (!phone) await expect(lantern).toBeFocused();
          }
          if (!phone) {
            const [light, dark] = await Promise.all([preview.nth(0).boundingBox(), preview.nth(1).boundingBox()]);
            assert.ok(light.x + light.width <= dark.x);
            assert.equal(light.y, dark.y);
          }
          console.log(`${surface}, ${width}×${height}, ${colorScheme}: both preview stages fit`);
        }
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
