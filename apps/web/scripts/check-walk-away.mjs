// Build arcadia-web first. This checks the built app's M2 and M3 rehearsals with sample data and opens no port.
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
  const shorterDay = dialog.getByRole("button", { name: "Rehearse a shorter day" });
  assert.equal(await shorterDay.count(), 0);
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
  await shorterDay.click();
  const click = (name) => dialog.getByRole("button", { name }).click();
  const decisions = dialog.getByRole("region", { name: "Decisions at this break" });
  const outcomes = dialog.getByRole("region", { name: "Decision outcomes" });
  const recheck = async () => {
    assert.match(await dialog.innerText(), /M1 rechecked · one replay alert and zero missed urgent decisions/);
    assert.match(await dialog.innerText(), /M2 rechecked · the thread, capture and off-duty checks held/);
  };
  await recheck();

  await click(/Set this goal and stop by 09:45/);
  assert.equal(await decisions.count(), 0);
  await click("Work until the next break (minute 25)");
  const batch = await decisions.innerText();
  for (const word of ["The reviewer needs to know which build to prepare", "11:00 today", "14:00 today",
    "The reviewer prepares the current build", "A later review needs a new slot", "the puzzle with the core lesson",
    "the draft for a later review", "10:30 check-in", "13:30"]) assert.match(batch, new RegExp(word));
  assert.equal(await decisions.getByRole("heading", { level: 4 }).count(), 2);
  assert.equal(await dialog.getByRole("alert").count(), 0);
  await click(/^Keep the slot/);
  await click(/^Defer · Returns when the revised outline arrives/);
  assert.equal(await decisions.getByRole("button").count(), 0);
  await click("Return to the goal");
  assert.equal(await decisions.count(), 0);
  assert.match(await dialog.innerText(), /Rebase PR #12 on main and rerun its checks/);
  await click("Confirm the next step and stop");
  assert.match(await outcomes.innerText(), /Keep the slot\. The reviewer prepares the current build/);
  assert.match(await outcomes.innerText(), /Deferred\. Returns when the revised outline arrives/);
  assert.match(await dialog.innerText(), /1 of 1 observed sample days/);
  await recheck();

  await click("Rehearse another day");
  await click(/Set this goal and stop by 09:05/);
  assert.equal(await decisions.count(), 0);
  await click("Work until the next break (minute 3)");
  await click("Return to the goal");
  await click("Confirm the next step and stop");
  assert.equal(await outcomes.getByText(/Unanswered\. Returns /).count(), 2);
  const carry = dialog.getByRole("region", { name: "What carries forward" });
  for (const trigger of ["When the revised draft is ready", "At the next desktop work block", "At tomorrow’s planning check-in"]) {
    assert.ok((await carry.innerText()).includes(trigger));
  }
  assert.match(await dialog.innerText(), /2 of 2 observed sample days/);
  assert.equal(await dialog.getByRole("button", { name: "Confirm the next step and stop" }).count(), 0);
  assert.equal(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
  await recheck();

  await click("Rehearse another day");
  await click(/Set this goal and stop by 09:05/);
  await click("Stop with the goal still open");
  assert.match(await dialog.innerText(), /goal stays open for your next Arcadia focus block/);
  assert.match(await dialog.innerText(), /2 of 3 observed sample days/);
  assert.equal(await dialog.getByRole("link", { name: "M3 milestone proof" }).getAttribute("href"), "#/vision/milestone/M3");
  await dialog.getByRole("button", { name: "Return to Focus Board" }).click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  console.log("iPhone 13 emulation passed M2 and M3: earlier wins rechecked, one decision resolved, one deferred, two timed windows completed, early stop retained unfinished work. Real-world benefit remains unobserved.");
} finally {
  await browser.close();
}
