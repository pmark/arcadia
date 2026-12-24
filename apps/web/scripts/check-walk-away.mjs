// Build arcadia-web first. This checks the built app's M2 rehearsal with sample data and opens no port.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { chromium, devices } from "@playwright/test";

const browser = await chromium.launch();
try {
  const page = await browser.newPage(devices["iPhone 13"]);
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
  await page.route("http://app.test/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = pathname === "/" ? "/index.html" : pathname;
    try {
      await route.fulfill({ body: await readFile(new URL(`../dist${file}`, import.meta.url)), contentType: types[extname(file)] });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto("http://app.test/?source=fixtures#/focus/AR-1");
  await page.getByRole("button", { name: "Rehearse walking away" }).click();
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.evaluate((element) => element.matches(":modal")), true);
  assert.match(await dialog.innerText(), /M1 proof rechecked · 1 replay alert, 0 missed urgent decisions/);
  await dialog.getByRole("button", { name: "Say a passing idea" }).click();
  assert.equal(await dialog.locator("blockquote").innerText(), "Idea: the park switch could remember why it was parked.");
  await dialog.getByRole("button", { name: "Say an idea for another project" }).click();
  assert.match(await dialog.getByRole("status").innerText(), /Refused save/);
  await dialog.getByRole("button", { name: "Close the session abruptly" }).click();
  await dialog.getByRole("button", { name: "Go off duty for the evening" }).click();
  assert.equal(await dialog.getByRole("alert").count(), 1);
  await dialog.getByRole("button", { name: "Come back the next morning" }).click();
  const resume = await dialog.getByRole("region", { name: "Resume the thread" }).innerText();
  for (const word of ["Hypothesis", "Ruled out", "Evidence", "Exact next action", "While you were away", "M1 rechecked on return"]) assert.ok(resume.includes(word), word);
  await dialog.getByRole("button", { name: "I’m back on the thread" }).click();
  assert.match(await dialog.innerText(), /successful returns: 1 of 1 · comparable baseline: unknown/);
  assert.equal(await dialog.getByRole("link", { name: "M2 milestone proof" }).getAttribute("href"), "#/vision/milestone/M2");
  await dialog.getByRole("button", { name: "Return to Focus Board" }).click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  console.log("iPhone 13 emulation: capture kept, refused save reported, one off-duty exception, thread recovered, M1 rechecked. Human return time was not observed.");
} finally {
  await browser.close();
}
