// Build arcadia-web first. This checks the built app with sample data and opens no port.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import { devices } from "@playwright/test";
import { launchCheckBrowser } from "./check-browser.mjs";

// Another build of the app, or the one in dist.
const built = process.env.ARCADIA_WEB_DIST ? pathToFileURL(`${process.env.ARCADIA_WEB_DIST}/`) : new URL("../dist/", import.meta.url);
const browser = await launchCheckBrowser();
try {
  const page = await browser.newPage(devices["iPhone 13"]);
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
  await page.route("http://app.test/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = pathname === "/" ? "/index.html" : pathname;
    try {
      await route.fulfill({ body: await readFile(new URL(`.${file}`, built)), contentType: types[extname(file)] });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto("http://app.test/?source=fixtures#/focus/AR-1");
  await page.getByRole("button", { name: "Rehearse a focus period" }).click();
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.evaluate((element) => element.matches(":modal")), true);
  assert.equal(await dialog.getByRole("region", { name: "Other project commitments" }).count(), 0);
  await dialog.getByRole("button", { name: "Check status" }).click();
  const commitments = await dialog.getByRole("region", { name: "Other project commitments" }).innerText();
  for (const word of ["Private Practice Now", "Quinn", "When checks finish", "MIDI Opener", "Sage", "At the operator’s return", "NumberTrek", "Rowan", "When a decision is due before return"]) {
    assert.ok(commitments.includes(word), word);
  }
  await dialog.getByRole("button", { name: "Hide status" }).click();
  for (const minute of [15, 30, 45, 60, 75, 90]) {
    await dialog.getByRole("button", { name: `Replay to minute ${minute}` }).click();
    assert.equal(await dialog.getByRole("alert").count(), minute === 45 ? 1 : 0);
  }
  assert.match(await dialog.innerText(), /Replay alerts shown: 1 · known missed urgent decisions: 0 · unknown during gap/);
  for (const locator of [dialog.locator("h2"), dialog.getByText("Urgent decision expired at minute 55"), dialog.getByText("Missing coverage", { exact: true })]) {
    const box = await locator.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 844, `Above the fold: ${await locator.innerText()}`);
  }
  await dialog.getByText("Replay tracks", { exact: true }).click();
  assert.match(await dialog.getByRole("table").innerText(), /Checks passed[\s\S]*Review can wait[\s\S]*Urgent decision[\s\S]*Missing 60–75 min/);
  assert.equal(await dialog.getByRole("link", { name: "M1 milestone proof" }).getAttribute("href"), "#/vision/milestone/M1");
  assert.equal(await dialog.getByRole("link", { name: /Next demonstration/ }).getAttribute("href"), "#/vision/milestone/M2");
  await dialog.getByRole("button", { name: "Return to Focus Board" }).click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  console.log("iPhone 13 emulation: board task, voluntary status, one replay alert, coverage gap and milestone links verified. Human recognition was not timed.");
} finally {
  await browser.close();
}
