import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { calculatePriority } from "../apps/web/server/priority.ts";
import { LoopApi } from "../src/loop/api.js";
import type { BoardStep } from "../src/loop/board.js";
import { notePass, pressReason } from "../src/loop/selfStart.js";
import type { LoopTask, WorkerOutcome } from "../src/loop/types.js";

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-self-start-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const agent = (code: string, more: object = {}) => ({ code, project: "shop", group: code, kind: "agent", title: `Write up ${code}`, detail: "A short note.", ...more });

function setup(steps: object[], { env = { ARCADIA_LOOP: "1" }, on = true }: { env?: NodeJS.ProcessEnv; on?: boolean } = {}) {
  let now = new Date("2027-01-01T18:00:00Z");
  const api = new LoopApi(tempDir(), env, () => now);
  api.registerProject({ slug: "shop", title: "Shop", repoPath: tempDir() });
  api.importBoard({ title: "Focus Board", projects: [{ slug: "shop", title: "Shop", goal: "Open the shop." }], steps });
  if (on) api.setEnabled(true);
  const started: string[] = [];
  const outcome: { next: WorkerOutcome | null } = { next: null };
  const launcher = {
    start: async ({ task }: { task: LoopTask }) => { started.push(task.boardCode!); return { id: `w${started.length}` }; },
    poll: async () => outcome.next,
    stop: async () => undefined
  };
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const, state: "clear" }) } as unknown as Parameters<LoopApi["startAgentSteps"]>[0];
  return { api, deps, started, outcome, later: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); } };
}

describe("agents' steps that start by themselves", () => {
  it("starts one at a time as the loop's own start, within the project's limits", async () => {
    const { api, deps, started } = setup([agent("A-1"), agent("A-2"), agent("A-3")]);
    api.updateSettings("shop", { maxConcurrent: 2 });
    expect(await api.startAgentSteps(deps)).toBe("A-1");
    expect(started).toEqual(["A-1"]);
    expect(api.getProject("shop").tasks[0].attempts[0].launchedBy).toBeUndefined();
    expect(await api.startAgentSteps(deps)).toBe("A-2");
    expect(await api.startAgentSteps(deps)).toBeNull();
    expect(started).toEqual(["A-1", "A-2"]);
    // A step that couldn't start is left exactly as it was.
    expect(api.board().steps.find(({ code }) => code === "A-3")!.taskId ?? null).toBeNull();
    const next = calculatePriority(api, true)!.next!;
    expect(next.started?.map(({ code }) => code)).toEqual(["A-1", "A-2"]);
  });

  it("waits for a press on deploys, on anything that goes live, and on extra permissions", async () => {
    const { api, deps, started } = setup([
      agent("DEPLOY-1", { group: "Deploys waiting", title: "Deploy: the shop" }),
      agent("B-1", { title: "Switch the site to live" }),
      agent("B-2", { detail: "Builds the app and uploads it to TestFlight." }),
      agent("B-3", { allowTools: ["Bash(make:*)"] })
    ]);
    expect(await api.startAgentSteps(deps)).toBeNull();
    expect(started).toEqual([]);
    const { hand } = calculatePriority(api, true)!.next!;
    expect(hand.map(({ code, starts }) => [code, starts])).toEqual(expect.arrayContaining([["DEPLOY-1", undefined], ["B-1", undefined], ["B-2", undefined], ["B-3", undefined]]));
  });

  it("never passes an open step of the operator's before it", async () => {
    const { api, deps } = setup([{ code: "Y-1", project: "shop", group: "Launch", kind: "you", title: "Approve the words", detail: "", instructions: [] }, agent("Y-2", { group: "Launch" })]);
    expect(await api.startAgentSteps(deps)).toBeNull();
    api.markBoardStep("Y-1", { done: true });
    expect(await api.startAgentSteps(deps)).toBe("Y-2");
  });

  const yours = (code: string) => ({ code, project: "shop", group: "Launch", kind: "you", title: `Approve ${code}`, detail: "", instructions: [{ text: "Read it." }] });

  it("waits for a step that is only ticked or set aside, which isn't finished", async () => {
    const ticked = setup([yours("Y-1"), agent("Y-2", { group: "Launch" })]);
    ticked.api.markBoardStep("Y-1", { checked: [0] });
    expect(await ticked.api.startAgentSteps(ticked.deps)).toBeNull();
    ticked.api.markBoardStep("Y-1", { done: true });
    expect(await ticked.api.startAgentSteps(ticked.deps)).toBe("Y-2");

    const aside = setup([yours("Z-1"), agent("Z-2", { group: "Launch" })]);
    const file = path.join(aside.api.store.stateDir, "board.json");
    const board = JSON.parse(readFileSync(file, "utf8"));
    board.steps[0].parked = { at: "2027-01-01T00:00:00Z", by: "operator", wake: { kind: "someday" }, aside: { reason: "handled-elsewhere", scope: { kind: "launch", group: "Launch" } } };
    writeFileSync(file, JSON.stringify(board));
    expect(aside.api.board().steps.map(({ code }) => code)).toEqual(["Z-2"]);
    expect(await aside.api.startAgentSteps(aside.deps)).toBeNull();
    // It can't start by itself, so it keeps its press.
    expect(calculatePriority(aside.api, true)!.next!.hand.map(({ code, starts }) => [code, starts])).toEqual([["Z-2", undefined]]);
  });

  it("knows a deploy by its code in any case", async () => {
    const { api, deps } = setup([agent("deploy-1", { title: "Update services" })]);
    expect(await api.startAgentSteps(deps)).toBeNull();
  });

  it("checks the pause, the order and the timer's stop again at the claim", async () => {
    for (const change of ["pause", "reopen", "stop"] as const) {
      const { api, deps, started, outcome, later } = setup([yours("Y-1"), agent("Y-2", { group: "Launch" })]);
      api.markBoardStep("Y-1", { done: true });
      expect(await api.startAgentSteps(deps)).toBe("Y-2");
      outcome.next = { kind: "failed", summary: "Out of usage.", retryable: true };
      // Put it back in line as the loop does after a usage limit, so its next start first polls the earlier worker.
      api.store.updateProject("shop", (project) => {
        const task = project.tasks[0];
        task.status = "ready";
        Object.assign(task.attempts[0], { endedAt: "2027-01-01T18:01:00Z", outcome: "failed", usageLimited: true });
      });
      later(5);
      const stop = new AbortController();
      const poll = async () => {
        if (change === "pause") api.updateSettings("shop", { paused: true });
        if (change === "reopen") api.markBoardStep("Y-1", { done: false });
        if (change === "stop") stop.abort();
        return outcome.next;
      };
      const meddled = { ...deps, tickSignal: stop.signal, launcher: { ...deps.launcher, poll } } as typeof deps;
      expect(await api.startAgentSteps(meddled), change).toBeNull();
      expect(started, change).toEqual(["Y-2"]);
      expect(api.getProject("shop").tasks[0].status, change).toBe("ready");
    }
  });

  it("offers the press while no process that starts steps has looked lately", async () => {
    const { api, later, deps } = setup([agent("C-1", { kind: "agent" })], { env: {} });
    const starts = () => calculatePriority(api, true)!.next!.hand[0].starts;
    expect(starts()).toBeUndefined();
    notePass(api.store.stateDir, new Date("2027-01-01T18:00:00Z"));
    expect(starts()).toBe(true);
    later(31);
    expect(starts()).toBeUndefined();
    expect(await api.startAgentSteps(deps)).toBeNull();
    expect(starts()).toBeUndefined();
  });

  it("starts nothing while its switch, the loop or the project is off", async () => {
    const { api, deps, started } = setup([agent("C-1")]);
    notePass(api.store.stateDir, new Date("2027-01-01T18:00:00Z"));
    expect(calculatePriority(api, true)!.next!.hand[0].starts).toBe(true);
    api.updatePortfolioSettings({ startSteps: false });
    expect(await api.startAgentSteps(deps)).toBeNull();
    expect(calculatePriority(api, true)!.next!.hand[0].starts).toBeUndefined();
    api.updatePortfolioSettings({ startSteps: true });
    api.turnOff("bed");
    expect(await api.startAgentSteps(deps)).toBeNull();
    api.turnOn();
    api.updateSettings("shop", { paused: true });
    expect(await api.startAgentSteps(deps)).toBeNull();
    const off = setup([agent("C-1")], { env: {} });
    expect(await off.api.startAgentSteps(off.deps)).toBeNull();
    const disabled = setup([agent("C-1")], { on: false });
    expect(await disabled.api.startAgentSteps(disabled.deps)).toBeNull();
    expect([started, off.started, disabled.started]).toEqual([[], [], []]);
    api.updateSettings("shop", { paused: false });
    expect(await api.startAgentSteps(deps)).toBe("C-1");
  });

  it("doesn't start a finished or failed step over", async () => {
    for (const next of [{ kind: "done", summary: "Written." }, { kind: "failed", summary: "It broke.", retryable: true }] as WorkerOutcome[]) {
      const { api, deps, started, outcome, later } = setup([agent("D-1")], {});
      await api.startAgentSteps(deps);
      outcome.next = next;
      later(5);
      // Watching off: only this feature may start anything here.
      api.setEnabled(false);
      await api.pollWorkers(deps);
      api.setEnabled(true);
      expect(await api.startAgentSteps(deps)).toBeNull();
      expect(started).toEqual(["D-1"]);
    }
  });
});

describe("pressReason", () => {
  const step = (title: string) => agent("X", { title }) as unknown as BoardStep;
  it("reads going live in a step's words, and not in ordinary ones", () => {
    for (const title of ["Publish the post", "Make the site live", "Redeploy the worker", "Turn on live payments", "Release 2.1", "Send the build to TestFlight", "Delete the old accounts", "Email the customers", "Migrate the database", "Rotate the API keys", "Buy the domain"]) expect(pressReason(step(title), undefined), title).not.toBeNull();
    for (const title of ["Draft the announcement", "Check how players live with the change", "Compare relationship apps", "Draft the welcome email", "Pick the color tokens", "Put the contract questions together"]) expect(pressReason(step(title), undefined), title).toBeNull();
  });

  it("carries on a step that ran out of usage or whose question was answered, and no other", () => {
    const task = (attempt: object | null, more: object = {}) => ({ status: "ready", attempts: attempt ? [{ endedAt: "2027-01-01T00:00:00Z", ...attempt }] : [], ...more }) as unknown as LoopTask;
    expect(pressReason(step("Draft it"), task(null))).toBeNull();
    expect(pressReason(step("Draft it"), task({ outcome: "failed", usageLimited: true }))).toBeNull();
    expect(pressReason(step("Draft it"), task({ outcome: "needs-you" }))).toBeNull();
    expect(pressReason(step("Draft it"), task({ outcome: "failed" }))).not.toBeNull();
    expect(pressReason(step("Draft it"), task(null, { onHold: { at: "x", choice: "later" } }))).not.toBeNull();
  });
});
