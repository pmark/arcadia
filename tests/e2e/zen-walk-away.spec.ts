import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { OPERATOR_API_PREFIX } from "../../apps/web/src/contract/operator.ts";
import { ALTERNATIVE, AT, CLIP, LISTEN, NEXT, RECAP, SETUP, VERIFY, walkAwayHost } from "./fixtures/walkAway.ts";
// Register the rehearsal checks in the existing Operator CI entry point.
import "./rehearsal-checks.ts";

const run = promisify(execFile);
const readout = (page: Page) => page.getByRole("complementary", { name: "Walk-away fixture" });
const sheet = (page: Page) => page.getByRole("dialog");
const part = (page: Page, text: string) => sheet(page).getByRole("list", { name: "Parts" }).getByText(text);
const hour = 60 * 60_000;

// A successful resume save or last-look save is metadata from opening the sheet, not a checklist press.
const METADATA = new Set([`${OPERATOR_API_PREFIX}/resume-step`, `${OPERATOR_API_PREFIX}/last-look`]);
function actionWrites(writes: { path: string; status: number }[]) {
  return writes.filter(({ path, status }) => !METADATA.has(path) || status !== 200);
}

function confirmed(host: Awaited<ReturnType<typeof walkAwayHost>>) {
  const task = host.api.getProject("midi").tasks.find(({ id }) => id === host.listeningTask.id);
  expect(task).toMatchObject({ status: "done", operatorCompletedAt: expect.any(String) });
  const at = task!.operatorCompletedAt!;
  return { at, fixtureClockMs: Date.parse(at) - AT };
}

async function checklist(page: Page, actions: readonly string[], last = false) {
  const visited: string[] = [];
  for (const [index, action] of actions.entries()) {
    await expect(part(page, action)).toBeVisible();
    await sheet(page).getByRole("button", { name: last && index === actions.length - 1 ? /^Done\s*:/ : /^Done, next part\s*:/ }).click();
    visited.push(action);
  }
  return visited;
}

test("REQ-14 MIDI Opener walk-away journey", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const root = mkdtempSync(join(tmpdir(), "arcadia-zen-walk-away-"));
  const dist = join(root, "dist");
  const closeBrowsers: Array<() => Promise<void>> = [];
  const closeHosts: Array<() => Promise<void>> = [];
  try {
    await run("pnpm", ["--filter", "arcadia-web", "exec", "vite", "build", "--mode", "zen-walk-away", "--outDir", dist, "--emptyOutDir"], {
      timeout: 120_000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024
    });

    const old = await walkAwayHost(join(root, "old"), dist, "old");
    closeHosts.push(old.close);
    const deskContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    closeBrowsers.push(() => deskContext.close());
    const desk = await deskContext.newPage();
    const nativePrompts: string[] = [];
    desk.on("dialog", (dialog) => { nativePrompts.push(dialog.message()); void dialog.dismiss(); });
    await desk.goto(`${old.url}?zen=0#/board`);
    const oldRecommendation = desk.getByRole("region", { name: "Do this next" }).getByRole("link", { name: LISTEN });
    await expect(oldRecommendation).toBeVisible();
    const oldActiveStart = performance.now();
    await oldRecommendation.click();
    const oldSetup = await checklist(desk, SETUP.old);
    const oldVerification = await checklist(desk, VERIFY, true);
    await sheet(desk).getByRole("button", { name: `Mark ${old.step.code} done`, exact: true }).click();
    await expect(sheet(desk)).toHaveCount(0);
    const oldActiveMs = performance.now() - oldActiveStart;
    const oldConfirmed = confirmed(old);
    const oldPromptCount = nativePrompts.length;
    expect(oldPromptCount).toBe(0);
    expect(old.preparedClips).toEqual([]);

    const host = await walkAwayHost(join(root, "prepared"), dist, "prepared");
    closeHosts.push(host.close);
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    closeBrowsers.push(() => phoneContext.close());
    const phone = await phoneContext.newPage();
    phone.on("dialog", (dialog) => { nativePrompts.push(dialog.message()); void dialog.dismiss(); });
    for (const page of [desk, phone]) await page.clock.install({ time: AT });
    await Promise.all([desk.goto(`${host.url}?zen=0#/board`), phone.goto(`${host.url}?zen=1&world=0#/board`)]);
    expect(host.api.listCards({ open: true })).toEqual([]);
    const snapshot = host.api.workSnapshot();
    const requests = snapshot.projects.flatMap(({ items }) => items).filter(({ request }) => request?.eligible);
    expect(requests.map(({ title, firstActionableAt }) => ({ title, firstActionableAt }))).toEqual([{ title: LISTEN, firstActionableAt: new Date(AT).toISOString() }]);
    expect(host.imported.added).toEqual(["NOTES", "DOCS"]);
    const imports = host.api.getProject("imports");
    expect(imports.plans.find(({ id }) => id === host.imported.plan.id)?.status).toBe("approved");
    expect(imports.tasks.map(({ title, status }) => ({ title, status }))).toEqual([
      { title: NEXT, status: "ready" }, { title: ALTERNATIVE, status: "ready" }
    ]);
    for (const page of [desk, phone]) {
      await expect(readout(page).getByText(`Recommended: ${LISTEN}`, { exact: true })).toBeVisible();
      await expect(readout(page).getByRole("link", { name: NEXT })).toBeVisible();
      await expect(readout(page).getByRole("link", { name: ALTERNATIVE })).toBeVisible();
      await expect(readout(page).getByRole("list", { name: "Unread recap" })).toHaveCount(0);
      expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
    }
    const firstRevision = await readout(phone).getAttribute("data-work-revision");
    expect(firstRevision).toBeTruthy();
    await expect(readout(desk)).toHaveAttribute("data-work-revision", firstRevision!);
    const project = await deskContext.newPage();
    await project.goto(`${host.url}?zen=0#/p/midi`);
    const projectNext = project.getByRole("region", { name: "Do this next" });
    await expect(projectNext.getByRole("heading", { name: LISTEN })).toBeVisible();

    host.advanceWithRecap();
    await Promise.all([desk.clock.fastForward(hour), phone.clock.fastForward(hour)]);
    for (const page of [desk, phone]) {
      await expect(readout(page).getByRole("list", { name: "Unread recap" })).toHaveText(RECAP);
      await expect(readout(page).getByText(`Recommended: ${LISTEN}`, { exact: true })).toBeVisible();
      await expect(sheet(page)).toHaveCount(0);
      expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
    }
    expect((await host.source.digest!()).at).toBe(new Date(AT + hour).toISOString());
    const idle = { writes: [...host.writes], turns: host.turns().length, attempts: host.attempts().length, starts: host.workerStarts(), visitMarks: host.hasVisitMarks(), preparations: [...host.preparedClips] };
    expect(idle).toEqual({ writes: [], turns: 0, attempts: 0, starts: 0, visitMarks: false, preparations: [CLIP.file] });
    expect(readFileSync(join(root, "prepared", CLIP.file), "hex"))
      .toBe("4d546864000000060000000100604d54726b0000000c00903c4060803c0000ff2f00");

    const setupStart = performance.now();
    await phone.getByRole("link", { name: "My next best step", exact: true }).click();
    await phone.getByRole("link", { name: "Do this now", exact: true }).click();
    const firstSetup = await checklist(phone, SETUP.prepared.slice(0, 1));
    await expect(part(phone, SETUP.prepared[1])).toBeVisible();
    await expect.poll(() => host.api.resumeStep()).toMatchObject({ code: host.step.code, title: LISTEN });
    const firstSetupMs = performance.now() - setupStart;
    await phoneContext.setOffline(true);
    await expect(phone.getByText(/No connection to Arcadia/)).toBeVisible();
    expect(host.api.board().steps.find(({ code }) => code === host.step.code)?.checked).toEqual([0]);
    await phoneContext.setOffline(false);
    await phone.reload();
    await expect(part(phone, SETUP.prepared[1])).toBeVisible();
    const resumeStart = performance.now();
    const newSetup = [...firstSetup, ...await checklist(phone, SETUP.prepared.slice(1))];
    const setupMs = firstSetupMs + performance.now() - resumeStart;
    await deskContext.setOffline(true);
    await expect(readout(desk).getByRole("status")).toHaveText(/Recommendation unverified/);
    await expect(desk.getByText(/No connection to Arcadia/)).toBeVisible();
    const confirmStart = performance.now();
    const newVerification = await checklist(phone, VERIFY, true);
    expect(host.turns()).toEqual([]);
    await sheet(phone).getByRole("button", { name: `Mark ${host.step.code} done`, exact: true }).click();
    await expect(sheet(phone)).toHaveCount(0);
    const newActiveMs = setupMs + performance.now() - confirmStart;
    const newConfirmed = confirmed(host);
    await expect(readout(phone).getByText(`Recommended: ${NEXT}`, { exact: true })).toBeVisible();
    expect(host.api.board().steps.find(({ code }) => code === host.step.code)).toMatchObject({ doneBy: "operator", checked: [0, 1, 2, 3, 4] });
    expect(host.turns()).toHaveLength(1);
    await expect(readout(desk).getByRole("status")).toHaveText(/Recommendation unverified/);
    await deskContext.setOffline(false);
    await expect(readout(desk).getByText(`Recommended: ${NEXT}`, { exact: true })).toBeVisible();
    await expect(desk.getByText(/No connection to Arcadia/)).toHaveCount(0);
    // What is left is agents' work: the next step screen offers to start it instead of handing it to the operator.
    await expect(phone.getByRole("heading", { name: "One thing can leave your list first" })).toBeVisible();
    await expect(phone.getByRole("link", { name: "Do this now", exact: true })).toHaveCount(0);
    for (const page of [phone, desk]) {
      await expect(readout(page).getByText(LISTEN, { exact: false })).toHaveCount(0);
      await expect(page.locator(`a[href="#/board/${host.step.code}"]`).filter({ hasText: "Do this now" })).toHaveCount(0);
    }
    await expect(desk.getByRole("region", { name: "Do this next" }).getByRole("link", { name: NEXT })).toBeVisible();
    await expect(projectNext.getByRole("heading", { name: LISTEN })).toHaveCount(0);
    const nextRevision = await readout(phone).getAttribute("data-work-revision");
    expect(nextRevision).toBeTruthy();
    await expect(readout(desk)).toHaveAttribute("data-work-revision", nextRevision!);

    const newPromptCount = nativePrompts.length - oldPromptCount;
    expect(newPromptCount).toBe(0);
    const newJourneyWrites = actionWrites(host.writes).length;
    expect(host.api.workSnapshot().projects.flatMap(({ items }) => items).filter(({ request }) => request?.eligible)).toEqual([]);
    await desk.getByRole("region", { name: "Do this next" }).getByRole("link", { name: NEXT }).click();
    await expect(sheet(desk).getByRole("heading", { name: NEXT })).toBeVisible();
    const nextTask = imports.tasks.find(({ title }) => title === NEXT)!;
    await desk.route(`**${OPERATOR_API_PREFIX}/board/NOTES/launch`, async (route) => {
      // The page still holds the prior owner and revision when this write reaches the host.
      host.api.store.updateProject("imports", (record) => {
        record.tasks.find(({ id }) => id === nextTask.id)!.owner = "operator";
      });
      await route.continue();
    }, { times: 1 });
    await sheet(desk).getByRole("button", { name: "Launch agent", exact: true }).click();
    await expect(sheet(desk).getByRole("alert")).toContainText(/can't submit until you review it again/i);
    await expect(readout(desk).getByRole("link", { name: ALTERNATIVE })).toBeVisible();
    const refusal = actionWrites(host.writes).at(-1);
    expect(refusal).toEqual({ path: `${OPERATOR_API_PREFIX}/board/NOTES/launch`, status: 409 });
    expect(host.attempts()).toEqual([]);
    expect(host.workerStarts()).toBe(0);
    expect(host.turns()).toHaveLength(1);
    expect(host.hasVisitMarks()).toBe(false);
    expect(host.preparedClips).toEqual([CLIP.file]);
    expect(host.api.listCards({ open: true })).toEqual([]);
    expect(oldVerification).toEqual(newVerification);
    expect(oldSetup.length - newSetup.length).toBeGreaterThanOrEqual(1);
    const measure = (setup: string[], verification: string[], hostWrites: number, prompts: number, confirmation: ReturnType<typeof confirmed>, activeMs: number) => {
      expect(hostWrites).toBe(setup.length + verification.length + 1);
      return {
        setup, setupActions: setup.length,
        verification, confirmationActions: verification.length + 1,
        intentionalUiInputs: hostWrites + 1, hostWrites,
        avoidablePromptsOrInterruptions: prompts,
        readyToConfirmed: { readyAt: new Date(AT).toISOString(), ...confirmation },
        fixtureActiveMs: Math.round(activeMs), humanActiveMinutes: "unmeasured"
      };
    };

    const evidence = {
      clip: CLIP,
      old: measure(oldSetup, oldVerification, actionWrites(old.writes).length, oldPromptCount, oldConfirmed, oldActiveMs),
      prepared: measure(newSetup, newVerification, newJourneyWrites, newPromptCount, newConfirmed, newActiveMs),
      setupActionsSaved: oldSetup.length - newSetup.length,
      idleHour: idle,
      reconnect: { sameNext: NEXT, confirmedTurns: host.turns().length },
      interruptedHandoff: { checkedBeforeReconnect: [0], resumedAt: SETUP.prepared[1] },
      refusal: { response: refusal, ownerBefore: nextTask.owner ?? "agent", ownerAfter: "operator", alternative: ALTERNATIVE, attempts: host.attempts().length, starts: host.workerStarts() },
      limits: [
        "Checklist ticks represent simulated physical actions. No playback, live device result or worker launch.",
        "The fixture clock holds during scripted actions and advances only for the prepared journey's idle hour. Active milliseconds measure automation. Human minutes are unmeasured.",
        "Repeat on integrated surfaces with real devices in REQ-12."
      ]
    };
    const log = JSON.stringify(evidence, null, 2);
    await testInfo.attach("walk-away-evidence.json", { body: log, contentType: "application/json" });
    process.stdout.write(`${log}\n`);
  } finally {
    await Promise.allSettled(closeBrowsers.map((close) => close()));
    await Promise.allSettled(closeHosts.map((close) => close()));
    rmSync(root, { recursive: true, force: true });
  }
});
