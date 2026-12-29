// Build arcadia-web first. This checks the built app's M2–M5 rehearsals with sample data and opens no port.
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
  const carry = dialog.getByRole("region", { name: "What carries forward" });
  const enough = async () => {
    assert.deepEqual(await dialog.getByRole("status").allTextContents(), ["Goal met. That’s enough for today."]);
    assert.equal(await decisions.count(), 0);
    assert.deepEqual(await dialog.getByRole("button").allTextContents(), [
      "Rehearse another day", "Continue for today", "Return to Focus Board",
    ]);
    assert.equal(await dialog.getByText("Ellis is working on PR #12", { exact: true }).isVisible(), true);
    assert.doesNotMatch(await dialog.innerText(), /observed sample days|streak|Approve the intake repair release/);
  };
  const recheck = async () => {
    assert.match(await dialog.innerText(), /M1 rechecked · one replay alert and zero missed urgent decisions/);
    assert.match(await dialog.innerText(), /M2 rechecked · the thread, capture and off-duty checks held/);
  };
  await recheck();

  await dialog.getByRole("button", { name: "Set this goal", exact: true }).click();
  assert.match(await dialog.innerText(), /Goal · Confirm the next step on Arcadia’s PR #12/);
  assert.doesNotMatch(await dialog.innerText(), /Stop by/);
  await click("Stop with the goal still open");
  await click("Rehearse another day");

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
  await dialog.getByText("Ellis is working on PR #12", { exact: true }).click();
  assert.equal(await dialog.getByText("Rebase PR #12 on main and rerun its checks.", { exact: true }).isVisible(), true);
  await click("Mark goal met and stop");
  assert.match(await outcomes.innerText(), /Keep the slot\. The reviewer prepares the current build/);
  assert.match(await outcomes.innerText(), /Deferred\. Returns when the revised outline arrives/);
  await enough();
  await recheck();

  await click("Rehearse another day");
  await click(/Set this goal and stop by 09:05/);
  assert.equal(await decisions.count(), 0);
  await click("Work until the next break (minute 3)");
  await click("Return to the goal");
  await click("Mark goal met and stop");
  assert.equal(await outcomes.getByText(/Unanswered\. Returns /).count(), 2);
  for (const trigger of ["When the revised draft is ready", "At the next desktop work block", "At tomorrow’s planning check-in"]) {
    assert.ok((await carry.innerText()).includes(trigger));
  }
  await enough();
  assert.equal(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
  await recheck();

  await click("Rehearse another day");
  await dialog.getByText("Write my own goal", { exact: true }).click();
  const result = dialog.getByLabel("What will be done?");
  await result.fill(" ");
  await click("Set my goal");
  assert.equal(await result.isVisible(), true);
  await result.fill("Send the revised wording");
  await dialog.getByLabel("Stop by (optional)").fill("10:00");
  await click("Set my goal");
  assert.match(await dialog.innerText(), /Goal · Send the revised wording · Stop by 10:00/);
  await click("Stop with the goal still open");
  assert.match(await carry.innerText(), /Send the revised wording · Returns at your next focus block/);

  await click("Rehearse another day");
  await click("Skip today’s goal");
  await click("Work until the next break (minute 25)");
  assert.equal(await decisions.getByRole("heading", { level: 4 }).count(), 2);
  await click(/^Keep the slot/);
  await click("End the break");
  assert.doesNotMatch(await dialog.innerText(), /What will be done|Skip today’s goal|Mark goal met|Continue for today|observed sample days|streak/);
  await click("Stop for today");
  assert.equal(await dialog.getByRole("status").innerText(), "Stopped for today.");
  assert.match(await outcomes.innerText(), /Keep the slot\. The reviewer prepares the current build/);
  assert.doesNotMatch(await dialog.innerText(), /Goal met|Skip today’s goal|observed sample days|streak/);
  assert.equal(await dialog.getByRole("link", { name: "M3 milestone proof" }).getAttribute("href"), "#/vision/milestone/M3");

  await click("Rehearse another day");
  await dialog.getByText("Write my own goal", { exact: true }).click();
  await result.fill("Send the revised wording");
  await click("Set my goal");
  assert.match(await dialog.innerText(), /Goal · Send the revised wording/);
  assert.doesNotMatch(await dialog.innerText(), /Stop by/);
  await click("Work until the next break (minute 25)");
  await click("Return to the goal");
  await click("Mark goal met and stop");
  await enough();

  // M4 · I am working on what matters.
  await click("Continue for today");
  const text = () => dialog.innerText();
  const region = (name) => dialog.getByRole("region", { name }).innerText();
  const protectedBlock = "14:00–15:00 · NumberTrek · Creative exploration: sketch puzzle ideas · Protected · creative block";
  const noMotives = async () => assert.doesNotMatch(await text(), /distract|procrastinat|tempt|lazy|excuse|guilt|should have|avoid/i);
  assert.match(await text(), /M1 rechecked\. M2 rechecked\. M3 rechecked · a chosen stop met the goal\./);
  assert.match(await region("Recommendation"), /Recommended first · Private Practice Now · Approve the intake repair release/);
  for (const word of ["Customer harm decides", "Cost of delay", "Leverage", "Capacity", "Human-only judgment"]) assert.ok((await region("Recommendation")).includes(word), word);
  assert.match(await region("Traced to both visions"), /undermines “repair harm before starting a new launch”/);
  await dialog.getByRole("radio", { name: /clinics have a working phone fallback/ }).check();
  assert.match(await region("Recommendation"), /Recommended first · MIDI Opener/);
  assert.match(await region("Recommendation"), /Customer harm no longer separates them, so cost of delay decides/);
  await dialog.getByRole("radio", { name: /As recorded/ }).check();
  await click(/^Capture it for later/);
  assert.match(await region("Side work"), /Your commitment is unchanged/);
  assert.ok((await region("Your day")).includes(protectedBlock));
  assert.doesNotMatch(await region("Your day"), /Changed by your choice/);
  await noMotives();
  await click("Release my choice");
  await click(/^Switch to it deliberately/);
  const switched = await region("Your day");
  assert.match(switched, /Changed by your choice · Displaced: Private Practice Now · Approve the intake repair release/);
  assert.ok(switched.includes(protectedBlock));
  assert.equal(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
  await noMotives();

  // Restart: reload the app and walk back in; the switch is kept.
  await page.reload();
  await page.getByRole("button", { name: "Rehearse walking away" }).click();
  for (const name of ["Say a passing idea", "Say an idea for another project", "Close the session abruptly", "Go off duty for the evening", "Come back the next morning", "I’m back on the thread", "Rehearse a shorter day"]) await click(name);
  await click(/Set this goal and stop by 09:45/);
  for (const name of ["Work until the next break (minute 25)", "Return to the goal", "Mark goal met and stop", "Continue for today"]) await click(name);
  assert.match(await text(), /Kept from before the restart · you switched to MIDI Opener/);
  await click("Plan the next cycle");
  assert.match(await text(), /Sample planning · cycle 2/i);
  assert.match(await text(), /M3 rechecked/);
  assert.match(await region("Next planning cycle"), /Your switch from planning cycle 1 holds\. Arcadia still recommends Private Practice Now first and won’t ask again/);
  assert.ok((await region("Your day")).includes(protectedBlock));
  await click("Release my choice");
  assert.match(await region("Next planning cycle"), /first: Private Practice Now/);
  assert.equal(await page.evaluate(() => localStorage.getItem("arcadia.rehearsal.m4.choice")), null);
  assert.equal(await dialog.getByRole("link", { name: "M4 milestone proof" }).getAttribute("href"), "#/vision/milestone/M4");

  assert.equal(await dialog.getByRole("button", { name: "Rehearse a recovery release" }).count(), 0);
  await dialog.getByRole("radio", { name: /clinics have a working phone fallback/ }).check();
  await dialog.getByRole("radio", { name: /As recorded/ }).check();
  await click(/^Capture it for later/);
  await click("Plan the next cycle");
  await click("Rehearse a recovery release");
  for (const id of ["M1", "M2", "M3", "M4"]) assert.ok((await dialog.getByRole("list", { name: "Earlier milestone rechecks" }).innerText()).includes(`${id} rechecked.`));
  assert.match(await region("Reproduction"), /missing intake forms/i);
  await click("Read the regression tests");
  assert.match(await region("Regression tests"), /3 of 3 regression tests passed/);
  await click("Read the sample release record");
  assert.match(await region("Release record"), /Sample release approval/);
  await click("Check the customer evidence");
  assert.match(await region("Customer recovery"), /2 of 3 customer recoveries confirmed · 1 open issue/);
  assert.match(await region("Customer recovery"), /Private Practice Now release lead.*tomorrow’s 09:00 support check/);
  assert.doesNotMatch(await region("Economic trade-offs"), /Existing income at risk/);
  await click("Show sample trade-offs");
  assert.match(await region("Economic trade-offs"), /Financial impact is unknown for both options/);
  assert.match(await region("Portfolio outcome"), /Confirmed · midi-open/);
  assert.match(await region("Portfolio outcome"), /Portfolio follow-up stays open · Private Practice Now/);
  assert.equal(await dialog.getByRole("link", { name: "M5 milestone proof" }).getAttribute("href"), "#/vision/milestone/M5");
  assert.equal(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
  await dialog.getByRole("button", { name: "Return to Focus Board" }).click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  console.log("iPhone 13 emulation passed M2–M5, including M4 choice recovery after a reload and M5’s three passing tests, two confirmed recoveries, one assigned issue and permission to view sample trade-offs. Real-world benefit remains unobserved.");
} finally {
  await browser.close();
}
