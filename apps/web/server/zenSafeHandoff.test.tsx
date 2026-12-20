/**
 * Show the right way to act and recheck it at launch (Zen launchpad plan,
 * step zen-safe-handoff, REQ-05): the app in jsdom over the real host's
 * records, with a fake worker launcher. A deliberate Launch goes
 * Focus → OperatorSource.launchStep (createLoopSource) → LoopApi.launchBoardStep,
 * and every start is counted at the launcher.
 */
import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRouter } from "../../../src/loop/agents.ts";
import { LoopApi } from "../../../src/loop/api.ts";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../../../src/loop/types.ts";
import { SourceProvider, useBump } from "../src/client/data.tsx";
import { readFileSync, writeFileSync } from "node:fs";
import { samePlanBarrier } from "../../../src/loop/model.ts";
import { PENDING_LAUNCHES_KEY, hostRefused, launchBaseline, launchProgress, mayRequestLaunch, resetPendingLaunchesForTests, setPendingLaunch } from "../src/client/launchProgress.ts";
import { TalkProvider } from "../src/client/talk.tsx";
import { OperatorError, type BoardStep, type OperatorSource } from "../src/contract/operator.ts";
import { Focus } from "../src/views/Focus.tsx";
import { createCoordinatorActions } from "./coordinatorActions.ts";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  resetPendingLaunchesForTests();
  sessionStorage.clear();
  localStorage.clear();
  window.location.hash = "";
});

/** A launcher that counts every start; a start can be held open, and a worker finished by hand. */
class CountingLauncher implements WorkerLauncher {
  readonly name = "fake";
  agents?: AgentRouter;
  starts: WorkerStartRequest[] = [];
  outcomes = new Map<string, WorkerOutcome | null>();
  /** Set to hold the next start open until release() is called. */
  hold: { release: () => void } | null = null;
  /** Workers the launcher can find by attempt after the host lost their handle. */
  byAttempt = new Map<string, WorkerHandle>();
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.starts.push(request);
    const id = `worker-${this.starts.length}`;
    this.outcomes.set(id, null);
    if (this.hold) await new Promise<void>((resolve) => (this.hold!.release = resolve));
    return { id };
  }
  private held: { entered: () => void; gate: Promise<void> } | null = null;
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    const held = this.held;
    if (held) {
      this.held = null;
      held.entered();
      await held.gate;
    }
    return this.outcomes.get(handle.id) ?? null;
  }
  /** Holds the next poll (a retry's check on the previous worker): `inside` resolves once it waits, `release` lets it go. */
  holdPoll(): { inside: Promise<void>; release: () => void } {
    let release!: () => void;
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    this.held = { entered, gate: new Promise<void>((resolve) => (release = resolve)) };
    return { inside, release };
  }
  findByAttempt(attemptId: string): WorkerHandle | null {
    return this.byAttempt.get(attemptId) ?? null;
  }
}

function host(opts: { launch?: boolean; prepares?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-zen-safe-handoff-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const at = new Date("2026-12-19T12:00:00.000Z");
  const api = new LoopApi(dir, {}, () => at);
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
  api.importBoard({
    title: "Focus",
    asOf: at.toISOString(),
    projects: [{ slug: "midi", title: "MIDI Opener", goal: "Verify an input", stand: [] }],
    steps: [
      { code: "PREP", project: "midi", group: "Now", kind: "agent", title: "Prepare the input notes", detail: "Review the notes only", acceptance: ["The input notes are ready"], ...(opts.prepares ? { prepares: "INPUT" } : {}) },
      { code: "NOTES", project: "midi", group: "Now", kind: "agent", title: "Draft the release notes", detail: "Two lines", acceptance: ["Notes drafted"] },
      { code: "INPUT", project: "midi", group: "Now", kind: "you", title: "Check one key on the MIDI keyboard", detail: "On your own keyboard", instructions: ["Press one key"] }
    ]
  });
  const launcher = new CountingLauncher();
  let spend: { ok: true } | { ok: false; reason: string } = { ok: true };
  const deps = { launcher, provider: "claude", spendCheck: () => spend };
  const calls: { layer: string; args: unknown[] }[] = [];
  const realLaunch = api.launchBoardStep.bind(api);
  api.launchBoardStep = (...args: Parameters<LoopApi["launchBoardStep"]>) => {
    calls.push({ layer: "LoopApi.launchBoardStep", args: [args[0], args[2]] });
    return realLaunch(...args);
  };
  const source = (): OperatorSource => {
    const made = createLoopSource(api, {
      conversationsDir: join(dir, "conversations"),
      visitsFile: join(dir, "visits.json"),
      now: () => at,
      ...(opts.launch === false ? {} : { launch: (code: string, revision?: string, key?: string) => api.launchBoardStep(code, deps, revision, key) })
    });
    const real = made.launchStep.bind(made);
    made.launchStep = (code, revision, key) => {
      calls.push({ layer: "OperatorSource.launchStep", args: [code, revision] });
      return key === undefined ? real(code, revision) : real(code, revision, key);
    };
    return made;
  };
  const step = (code: string) => api.board().steps.find((s) => s.code === code)!;
  return { dir, api, launcher, deps, source, calls, step, setSpend: (value: typeof spend) => (spend = value) };
}

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
}

/** One device: the app over its own source, with its launch presses counted. */
async function device(source: OperatorSource, node: ReactNode) {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    act(() => root.unmount());
    el.remove();
  };
  cleanups.push(close);
  const Refresh = () => {
    const bump = useBump();
    return <button type="button" className="test-refresh" onClick={bump}>Refresh test client</button>;
  };
  await act(async () => root.render(<SourceProvider source={source} pollMs={0}><TalkProvider><Refresh />{node}</TalkProvider></SourceProvider>));
  await settle();
  const sheet = () => el.querySelector<HTMLElement>("[role=dialog]");
  const buttons = (where: ParentNode = sheet() ?? el) => [...where.querySelectorAll<HTMLElement>("button, a")].map((b) => b.textContent?.trim() ?? "");
  const press = async (label: string, where: ParentNode = sheet() ?? el) => {
    const button = [...where.querySelectorAll<HTMLElement>("button, a")].find((b) => b.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
    await settle(4);
  };
  const refresh = async () => {
    await act(async () => el.querySelector<HTMLButtonElement>(".test-refresh")!.click());
    await settle();
  };
  const row = (code: string) => {
    const found = [...el.querySelectorAll<HTMLElement>("li.step-row")].find((li) => li.querySelector(`a.step-main[aria-label^="Focus ${code},"]`) && !li.closest("[role=dialog]"));
    expect(found, `row ${code}`).toBeDefined();
    return found!;
  };
  return { el, sheet, buttons, press, refresh, row, close };
}

const stageWords = (where: ParentNode) =>
  [...where.querySelectorAll<HTMLElement>('[aria-label="Launch progress"] li')].map((li) => `${li.dataset.stage}:${li.hasAttribute("data-reached") ? "yes" : "no"}`);

describe("the right way to act", () => {
  it("offers Do it myself for the operator's step and Launch agent for an eligible agent step", async () => {
    const h = host();
    const focus = await device(h.source(), <Focus step={null} />);
    expect(focus.buttons(focus.row("INPUT"))).toContain("Do it myself");
    expect(focus.buttons(focus.row("PREP"))).toContain("Launch agent");
    expect(focus.buttons(focus.row("INPUT"))).not.toContain("Launch agent");
    expect(focus.buttons(focus.row("PREP"))).not.toContain("Do it myself");
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("an operator-only device check offers independent preparation only where a separate agent step is authorized for it", async () => {
    const without = host();
    const plain = await device(without.source(), <Focus step="INPUT" />);
    expect(plain.sheet()!.textContent).toContain("Press one key");
    expect(plain.sheet()!.querySelector('[aria-label="Independent preparation"]')).toBeNull();
    expect(plain.buttons()).not.toContain("Open the preparation");
    expect(plain.buttons()).not.toContain("Launch agent");

    const withPrep = host({ prepares: true });
    const offered = await device(withPrep.source(), <Focus step="INPUT" />);
    const section = offered.sheet()!.querySelector('[aria-label="Independent preparation"]')!;
    expect(section.textContent).toContain("Prepare the input notes");
    // It opens the preparation's own step; nothing launches from the operator's checklist.
    expect(section.querySelector("a")!.getAttribute("href")).toMatch(/\/board\/PREP$/);
    expect(offered.buttons()).not.toContain("Launch agent");
    expect(withPrep.launcher.starts).toHaveLength(0);

  });

  it("the absence of a permitted path yields a proposal only", async () => {
    const h = host({ launch: false });
    const focus = await device(h.source(), <Focus step="PREP" />);
    const sheet = focus.sheet()!;
    expect(focus.buttons()).not.toContain("Launch agent");
    expect(sheet.querySelector(".step-proposal")!.textContent).toMatch(/Proposal: start the app with launching on/);
    expect(h.calls).toEqual([]);
    expect(h.launcher.starts).toHaveLength(0);
  });
});

describe("plan barriers", () => {
  it("explains a same-plan barrier with a proposal and never skips it; another plan's eligible work still starts", async () => {
    const h = host();
    const blocked = h.api.addPlan("midi", { title: "Ship 5.8", outcome: "Released" });
    // The operator's own step comes first; the agent's step after it lists no dependency: plan order still holds it.
    h.api.addTask("midi", { planId: blocked.id, title: "Plug in the keyboard", acceptance: ["Plugged in"], owner: "operator", instructions: ["Plug it in"] });
    const later = h.api.addTask("midi", { planId: blocked.id, title: "Record the demo", acceptance: ["Demo recorded"] });
    const listed = h.api.addTask("midi", { planId: blocked.id, title: "Mix the demo", acceptance: ["Mixed"], dependsOn: [later.id] });
    const other = h.api.addPlan("midi", { title: "Docs", outcome: "Docs updated" });
    const free = h.api.addTask("midi", { planId: other.id, title: "Update the README", acceptance: ["README updated"] });

    await expect(h.api.launchTask("midi", later.id, h.deps)).rejects.toThrow(
      /"Record the demo" waits for "Plug in the keyboard" in the same plan, so it doesn't start ahead of it\. Proposal: finish "Plug in the keyboard" first, or restructure the plan/);
    await expect(h.api.launchTask("midi", listed.id, h.deps)).rejects.toThrow(/waits for "Record the demo" and "Plug in the keyboard" in the same plan.*Proposal:.*restructure/);
    expect(h.launcher.starts).toHaveLength(0);
    expect(h.api.getProject("midi").tasks.find((t) => t.id === later.id)).toMatchObject({ status: "ready", attempts: [] });

    const started = await h.api.launchTask("midi", free.id, h.deps);
    expect(started.taskId).toBe(free.id);
    expect(h.launcher.starts.map((s) => s.task.id)).toEqual([free.id]);
  });

  it("refuses a board relaunch held by its own plan before changing the step's task", async () => {
    const h = host();
    const s = h.source();
    await s.launchStep("PREP");
    h.launcher.outcomes.set("worker-1", { kind: "failed", summary: "The notes were missing", retryable: true });
    await h.api.pollWorkers(h.deps);
    const taskId = h.step("PREP").taskId!;
    // The operator takes the failure card's Try again, so the step may launch again.
    const failure = h.api.listCards({ open: true }).find((c) => c.taskId === taskId)!;
    h.api.answerCard(failure.id, { optionId: "retry" });
    // A dependency added to the step's own plan after the failure.
    const planId = h.api.getProject("midi").tasks.find((t) => t.id === taskId)!.planId;
    const first = h.api.addTask("midi", { planId, title: "Collect the notes", acceptance: ["Collected"] });
    h.api.store.updateProject("midi", (p) => void (p.tasks.find((t) => t.id === taskId)!.dependsOn = [first.id]));
    const before = h.api.getProject("midi").tasks.find((t) => t.id === taskId)!;
    await expect(s.launchStep("PREP")).rejects.toThrow(/waits for "Collect the notes" in the same plan.*Proposal:/);
    expect(h.launcher.starts).toHaveLength(1);
    expect(h.api.getProject("midi").tasks.find((t) => t.id === taskId)).toEqual(before);
  });
});

describe("a refused first launch leaves nothing behind (#3734)", () => {
  it("an unlinked step held by an earlier operator step in the board plan is refused, first and again, with no task, link or project change", async () => {
    const h = host();
    const s = h.source();
    h.api.updateSettings("midi", { maxConcurrent: 3 });
    await s.launchStep("PREP");
    const planId = h.api.getProject("midi").tasks[0].planId;
    // An operator step of the board plan, ahead of anything added later.
    h.api.addTask("midi", { planId, title: "Plug in the keyboard", acceptance: ["Plugged in"], owner: "operator", instructions: ["Plug it in"] });
    const projectFile = join(h.dir, "projects", "midi.json");
    const files = () => [readFileSync(projectFile, "utf8"), readFileSync(join(h.dir, "board.json"), "utf8")];
    const before = files();
    for (const press of [() => s.launchStep("NOTES"), () => h.api.launchBoardStep("NOTES", h.deps)]) {
      await expect(press()).rejects.toThrow(/waits for "Plug in the keyboard" in the same plan.*Proposal:/);
      expect(files()).toEqual(before);
    }
    expect(h.step("NOTES").taskId).toBeUndefined();
    expect(h.api.getProject("midi").tasks).toHaveLength(2);
    expect(h.launcher.starts).toHaveLength(1);
  });
});

describe("rechecked at the claim, after the previous worker's poll (#3736)", () => {
  /** A ready retry whose launch waits on its previous worker's poll while `meanwhile` changes the host. */
  async function retryAcross(h: ReturnType<typeof host>, launch: () => Promise<unknown>, meanwhile: () => void) {
    const hold = h.launcher.holdPoll();
    const result = launch().then(() => "started", (error: Error) => error.message);
    await hold.inside;
    meanwhile();
    hold.release();
    return result;
  }

  it("CLI: an earlier operator step reopened during the retry's wait holds it; one start in all", async () => {
    const h = host();
    const plan = h.api.addPlan("midi", { title: "Release", outcome: "Verify keyboard" });
    const human = h.api.addTask("midi", { planId: plan.id, owner: "operator", title: "Listen to a note", instructions: ["Play one note"], acceptance: ["Heard"] });
    const agent = h.api.addTask("midi", { planId: plan.id, title: "Write the release note", acceptance: ["Notes ready"] });
    h.api.markOperatorStep("midi", human.id, true);
    await h.api.launchTask("midi", agent.id, h.deps);
    h.launcher.outcomes.set("worker-1", { kind: "failed", summary: "Needs a retry", retryable: true });
    await h.api.pollWorkers(h.deps);
    h.api.answerCard(h.api.listCards({ open: true }).find((c) => c.taskId === agent.id)!.id, { optionId: "retry" });
    const result = await retryAcross(h, () => h.api.launchTask("midi", agent.id, h.deps), () => h.api.markOperatorStep("midi", human.id, false));
    expect(result).toMatch(/waits for "Listen to a note" in the same plan/);
    expect(h.launcher.starts).toHaveLength(1);
    expect(h.api.getProject("midi").tasks.find((t) => t.id === agent.id)).toMatchObject({ status: "ready", attempts: [expect.anything()] });
  });

  it.each([
    ["the step's words changed", (h: ReturnType<typeof host>) => h.api.reviseBoardStep("PREP", { detail: "Review and rewrite the notes", why: "Scope grew", by: "rowan" }), /review it again/],
    ["the OFF switch was set", (h: ReturnType<typeof host>) => h.api.store.kill("Stopped for the night"), /OFF switch is set/],
    ["the project was paused", (h: ReturnType<typeof host>) => h.api.updateSettings("midi", { paused: true }), /project is paused/]
  ])("Board: a relaunch is refused at the claim when %s during the wait; no new attempt", async (_what, change, reason) => {
    const h = host();
    const s = h.source();
    await s.launchStep("PREP");
    h.launcher.outcomes.set("worker-1", { kind: "failed", summary: "Needs a retry", retryable: true });
    await h.api.pollWorkers(h.deps);
    h.api.answerCard(h.api.listCards({ open: true }).find((c) => c.taskId === h.step("PREP").taskId)!.id, { optionId: "retry" });
    const reviewed = (await s.board()).steps.find((x) => x.code === "PREP")!.selectionRevision;
    const result = await retryAcross(h, () => s.launchStep("PREP", reviewed, "press-retry0000000001"), () => change(h));
    expect(result).toMatch(reason);
    expect(h.launcher.starts).toHaveLength(1);
    expect(h.step("PREP").task).toMatchObject({ attempts: 1 });
  });
});

describe("a claimed press is never a plain refusal (#3737)", () => {
  it("a worker that fails to start after the claim answers 'claimed' with that attempt; the same key recovers it", async () => {
    const h = host();
    h.launcher.start = async (request) => {
      h.launcher.starts.push(request);
      throw new Error("Fixture worker could not start.");
    };
    const s = h.source();
    const error = await s.launchStep("PREP", undefined, "press-claimed00000001").catch((e: unknown) => e);
    const attempt = h.step("PREP").task!.last!;
    expect(attempt).toMatchObject({ requestKey: "press-claimed00000001", outcome: "failed" });
    expect(hostRefused(error)).toBe(false);
    expect(error).toMatchObject({ code: "conflict", launch: { outcome: "claimed", receipt: { taskId: h.step("PREP").task!.id, attemptId: attempt.id, recovered: false } } });
    await expect(s.launchStep("PREP", undefined, "press-claimed00000001")).resolves.toMatchObject({ launchReceipt: { attemptId: attempt.id, recovered: true } });
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("a handle that can't be saved after the start is 'claimed', not refused; the poll adopts the same attempt", async () => {
    const h = host();
    const real = h.api.store.updateProject.bind(h.api.store);
    let failNext = false;
    h.api.store.updateProject = ((slug: string, change: never, at?: Date) => {
      if (failNext) {
        failNext = false;
        throw new Error("disk full");
      }
      return real(slug, change, at);
    });
    const start = h.launcher.start.bind(h.launcher);
    h.launcher.start = async (request) => {
      const handle = await start(request);
      failNext = true;
      return handle;
    };
    const error = await h.source().launchStep("PREP", undefined, "press-handle000000001").catch((e: unknown) => e);
    expect(hostRefused(error)).toBe(false);
    expect(error).toMatchObject({ launch: { outcome: "claimed" } });
    const claimed = h.step("PREP").task!;
    expect(claimed).toMatchObject({ status: "running", attempts: 1, last: { requestKey: "press-handle000000001", workerId: null } });
    h.launcher.byAttempt.set(claimed.last!.id, { id: "worker-1" });
    await h.api.pollWorkers(h.deps);
    expect(h.step("PREP").task).toMatchObject({ id: claimed.id, last: { id: claimed.last!.id, workerId: "worker-1" } });
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("a same-key retry that times out on the lock held by its original is 'busy', never a refusal; the original's attempt is then recovered", async () => {
    const h = host();
    const s = h.source();
    await s.launchStep("PREP");
    h.launcher.outcomes.set("worker-1", { kind: "failed", summary: "Needs a retry", retryable: true });
    await h.api.pollWorkers(h.deps);
    h.api.answerCard(h.api.listCards({ open: true }).find((c) => c.taskId === h.step("PREP").taskId)!.id, { optionId: "retry" });
    const hold = h.launcher.holdPoll();
    const original = s.launchStep("PREP", undefined, "press-busy00000000001");
    await hold.inside;
    const duplicate = await s.launchStep("PREP", undefined, "press-busy00000000001").catch((e: unknown) => e);
    expect(hostRefused(duplicate)).toBe(false);
    expect(duplicate).toMatchObject({ launch: { outcome: "busy" } });
    hold.release();
    const started = await original;
    await expect(s.launchStep("PREP", undefined, "press-busy00000000001")).resolves.toMatchObject({ launchReceipt: { attemptId: started.launchReceipt!.attemptId, recovered: true } });
    expect(h.launcher.starts).toHaveLength(2);
  }, 15000);

  it("an older press asked again gets its own receipt, not the newer attempt the board shows", async () => {
    const h = host();
    const s = h.source();
    const first = await s.launchStep("PREP", undefined, "press-older0000000001");
    h.launcher.outcomes.set("worker-1", { kind: "failed", summary: "Stopped", retryable: true });
    await h.api.pollWorkers(h.deps);
    h.api.answerCard(h.api.listCards({ open: true }).find((c) => c.taskId === first.task!.id)!.id, { optionId: "retry" });
    const second = await s.launchStep("PREP", undefined, "press-newer0000000001");
    const again = await s.launchStep("PREP", undefined, "press-older0000000001");
    expect(again.launchReceipt).toEqual({ taskId: first.task!.id, attemptId: first.launchReceipt!.attemptId, recovered: true });
    expect(again.task!.last!.id).toBe(second.launchReceipt!.attemptId);
    expect(again.launchReceipt!.attemptId).not.toBe(again.task!.last!.id);
    // The page keeps only that receipt: the newer attempt is never shown as this press.
    const entry = { baseline: { taskId: null, attemptId: null, attempts: 0 }, phase: "answered" as const, requestKey: "press-older0000000001", receipt: { taskId: first.task!.id, attemptId: first.launchReceipt!.attemptId } };
    expect(launchProgress(again, entry)!.stages.find((x) => x.stage === "Accepted")!.evidence).toBe(`Attempt ${second.launchReceipt!.attemptId} on task ${first.task!.id}`);
    expect(launchProgress(again, entry)!.stages.find((x) => x.stage === "Requested")!.evidence).not.toBe("Sent from this device");
    // A stale read still at the baseline never settles the press or allows a new one.
    const stale = { ...again, task: { ...again.task!, attempts: 0, last: null } } as BoardStep;
    setPendingLaunch("PREP", entry);
    expect(launchProgress(stale, entry)!.word).toBe("Checking start");
    expect(mayRequestLaunch(stale)).toBe(false);
    expect(h.launcher.starts).toHaveLength(2);
  });

  it("the UI keeps a claimed press's receipt, shows its failure from the record, and a held lock keeps it unknown with the reason", async () => {
    const h = host();
    h.launcher.start = async (request) => {
      h.launcher.starts.push(request);
      throw new Error("Fixture worker could not start.");
    };
    const focus = await device(h.source(), <Focus step={null} />);
    await focus.press("Launch agent", focus.row("PREP"));
    const stored = () => (JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { phase: string; receipt?: { attemptId: string } }>).PREP;
    expect(stored()).toMatchObject({ phase: "answered", receipt: { attemptId: h.step("PREP").task!.last!.id } });
    expect(focus.row("PREP").querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Failed");
    expect(focus.row("PREP").querySelector("[role=alert]")).toBeNull();

    // An unknown press on NOTES whose ask-again meets a held lock: kept unknown, the reason shown, nothing cleared.
    const source = h.source();
    source.launchStep = async () => {
      throw new OperatorError("conflict", "A loop tick or another launch is running right now. Try again in a minute.", true, { outcome: "busy" });
    };
    const busy = await device(source, <Focus step={null} />);
    setPendingLaunch("NOTES", { baseline: { taskId: null, attemptId: null, attempts: 0 }, phase: "unknown", requestKey: "press-notes000000001", project: "midi" });
    await busy.refresh();
    await busy.press("Ask the host again", busy.row("NOTES"));
    expect((JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { phase: string }>).NOTES.phase).toBe("unknown");
    expect(busy.row("NOTES").querySelector("[role=alert]")!.textContent).toMatch(/another launch is running/);
    expect(busy.buttons(busy.row("NOTES"))).not.toContain("Launch agent");
  });

  it("an Answer the step needs stays available while a launch is unknown", async () => {
    const h = host();
    await h.source().launchStep("PREP");
    h.launcher.outcomes.set("worker-1", { kind: "needs-you", summary: "Which keyboard?", question: "Which keyboard?", questionKey: "keyboard", options: [{ id: "a", label: "Red", consequence: "Red" }, { id: "b", label: "Blue", consequence: "Blue" }] });
    await h.api.pollWorkers(h.deps);
    setPendingLaunch("PREP", { baseline: launchBaseline(h.step("PREP")), phase: "unknown", requestKey: "press-answer00000001", project: "midi" });
    const focus = await device(h.source(), <Focus step={null} />);
    expect(focus.buttons(focus.row("PREP"))).toContain("Answer");
  });
});

describe("rechecked at launch", () => {
  it("each refusal names its reason and starts no worker; a duplicate request starts at most one", async () => {
    const h = host();
    const s = h.source();
    const reviewed = (await s.board()).steps.find((step) => step.code === "PREP")!.selectionRevision;
    const refusals: [string, () => void, RegExp, () => void][] = [
      ["stale permission", () => h.api.reviseBoardStep("PREP", { detail: "Review and rewrite the notes", why: "Scope grew", by: "rowan" }), /review it again/, () => {}],
      ["pause", () => h.api.updateSettings("midi", { paused: true }), /project is paused/, () => h.api.updateSettings("midi", { paused: false })],
      ["OFF switch", () => h.api.store.kill("Stopped for the night"), /OFF switch is set/, () => h.api.store.unkill()],
      ["exhausted budget", () => h.setSpend({ ok: false, reason: "Spend guard: this month's budget is exhausted." }), /budget is exhausted/, () => h.setSpend({ ok: true })],
      ["absent agent", () => (h.launcher.agents = new AgentRouter(h.api.store, { env: {}, preflight: () => "Claude Code isn't installed on this host." })), /isn't installed/, () => (h.launcher.agents = undefined)]
    ];
    for (const [what, set, reason, clear] of refusals) {
      set();
      // The stale race sends the revision the operator reviewed; every other press sends the one it sees now.
      const revision = what === "stale permission" ? reviewed : (await s.board()).steps.find((step) => step.code === "PREP")!.selectionRevision;
      await expect(s.launchStep("PREP", revision), what).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(reason) });
      clear();
      expect(h.launcher.starts, what).toHaveLength(0);
      expect(h.step("PREP").task, what).toBeNull();
    }

    // Capacity: one worker at a time, and NOTES holds it.
    h.api.updateSettings("midi", { maxConcurrent: 1 });
    await s.launchStep("NOTES");
    await expect(s.launchStep("PREP")).rejects.toThrow(/can't start another worker: 1 of 1 workers running/);
    expect(h.launcher.starts.map((r) => r.task.title)).toEqual(["NOTES: Draft the release notes"]);
    h.api.updateSettings("midi", { maxConcurrent: 3 });

    // A double tap: two requests at once start one worker; the other names why.
    const results = await Promise.allSettled([s.launchStep("PREP"), s.launchStep("PREP")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.objectContaining({ message: expect.stringMatching(/already running/) }) });
    expect(h.launcher.starts).toHaveLength(2);
    // Every gate held: the hand launch is the operator's, and the step's own words and criteria went to the worker.
    const attempt = h.step("PREP").task!.last!;
    expect(attempt.launchedBy).toBe("operator");
    expect(h.launcher.starts[1].task.acceptance).toEqual(["The input notes are ready"]);
  });

  it("a press goes through OperatorSource.launchStep to LoopApi.launchBoardStep, with the host's live checks, not the page's", async () => {
    const h = host();
    const focus = await device(h.source(), <Focus step="PREP" />);
    // The page still offers Launch agent, but the host's spend guard now refuses.
    h.setSpend({ ok: false, reason: "Spend guard: this month's budget is exhausted." });
    await focus.press("Launch agent");
    const reviewed = (await h.source().board()).steps.find((s) => s.code === "PREP")!.selectionRevision;
    expect(h.calls).toEqual([
      { layer: "OperatorSource.launchStep", args: ["PREP", reviewed] },
      { layer: "LoopApi.launchBoardStep", args: ["PREP", reviewed] }
    ]);
    expect(focus.sheet()!.querySelector("[role=alert]")!.textContent).toMatch(/budget is exhausted/);
    expect(h.launcher.starts).toHaveLength(0);
    h.setSpend({ ok: true });

    // The host set its OFF switch after the page read it: the live check refuses the press the page offered.
    h.api.store.kill("Stopped for the night");
    await focus.press("Launch agent");
    expect(h.calls).toHaveLength(4);
    expect(focus.sheet()!.querySelector("[role=alert]")!.textContent).toMatch(/review it again/);
    expect(h.launcher.starts).toHaveLength(0);
    // Reviewed, the sheet has no permitted path: a proposal, no button.
    await focus.press("Review this step again");
    expect(focus.buttons()).not.toContain("Launch agent");
    expect(focus.sheet()!.querySelector(".step-proposal")!.textContent).toMatch(/OFF switch is set\. Proposal: clear the OFF switch/);

    h.api.store.unkill();
    await focus.refresh();
    await focus.press("Review this step again");
    await focus.press("Launch agent");
    expect(h.calls.at(-1)!.layer).toBe("LoopApi.launchBoardStep");
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("distinguishes manual from unattended authority", async () => {
    const h = host();
    const s = h.source();
    // The loop's own ticks are off, yet the operator's deliberate press starts the step.
    expect(h.api.switches().enabled).toBe(false);
    await s.launchStep("PREP");
    expect(h.step("PREP").task!.last!.launchedBy).toBe("operator");
    // Unattended, the loop never starts a Focus Board step: its plan stays paused for hand launches.
    h.api.setLoopOn(true);
    await h.api.tick({ ...h.deps });
    expect(h.launcher.starts.map((r) => r.task.title)).toEqual(["PREP: Prepare the input notes"]);
    expect(h.step("NOTES").task).toBeNull();
  });

  it("recovers an ambiguous start by its linked task and attempt before considering a retry", async () => {
    const h = host();
    const s = h.source();
    // The host stopped between claiming the attempt and saving the worker's handle.
    h.launcher.hold = { release: () => {} };
    const lost = s.launchStep("PREP");
    await vi.waitFor(() => expect(h.launcher.starts).toHaveLength(1));
    const claimed = h.step("PREP").task!;
    expect(claimed).toMatchObject({ status: "running", attempts: 1 });
    expect(claimed.last!.workerId).toBeNull();
    h.launcher.hold.release();
    await lost;
    h.api.store.updateProject("midi", (p) => void (p.tasks.find((t) => t.id === claimed.id)!.attempts.at(-1)!.workerId = null));

    // Another press is refused with the attempt it is checking; no second worker.
    await expect(s.launchStep("PREP")).rejects.toThrow(new RegExp(`^Checking start: PREP already has attempt ${claimed.last!.id} on task ${claimed.id}`));
    expect(h.launcher.starts).toHaveLength(1);

    // The poll finds the worker by that attempt and adopts it, rather than failing or retrying.
    h.launcher.byAttempt.set(claimed.last!.id, { id: "worker-1" });
    await h.api.pollWorkers(h.deps);
    expect(h.step("PREP").task).toMatchObject({ id: claimed.id, status: "running", attempts: 1, last: { id: claimed.last!.id, workerId: "worker-1" } });
    expect(h.launcher.starts).toHaveLength(1);
  });
});

describe("telling a launch only from evidence", () => {
  it("shows Requested, then Accepted and Running from the attempt; a failure keeps the request and offers a permitted recovery", async () => {
    const h = host();
    const focus = await device(h.source(), <Focus step="PREP" />);
    h.launcher.hold = { release: () => {} };
    await focus.press("Launch agent");
    // Sent, but the host hasn't answered: Requested only, and no way to press again.
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Requested");
    expect(stageWords(focus.sheet()!)).toEqual(["Requested:yes", "Accepted:no", "Running:no", "Finished:no"]);
    expect(focus.buttons()).not.toContain("Launch agent");

    h.launcher.hold.release();
    await settle();
    await focus.refresh();
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
    expect(stageWords(focus.sheet()!)).toEqual(["Requested:yes", "Accepted:yes", "Running:yes", "Finished:no"]);

    h.launcher.outcomes.set("worker-1", { kind: "failed", summary: "The notes folder was missing", retryable: true });
    await h.api.pollWorkers(h.deps);
    await focus.refresh();
    // The original request is kept, word for word, with its failed attempt.
    const step = h.step("PREP");
    expect(step).toMatchObject({ title: "Prepare the input notes", detail: "Review the notes only", acceptance: ["The input notes are ready"] });
    expect(step.task).toMatchObject({ attempts: 1, last: { outcome: "failed", summary: "The notes folder was missing" } });
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Failed");
    expect(focus.sheet()!.textContent).toContain("The worker failed: The notes folder was missing Your request is kept as it was.");
    expect(stageWords(focus.sheet()!)).toEqual(["Requested:yes", "Accepted:yes", "Running:yes", "Finished:yes"]);
    // The permitted recovery is the failure card's own Try again, then Launch again.
    await focus.press("Review this step again");
    const card = h.api.listCards({ open: true }).find((c) => c.taskId === step.task!.id)!;
    expect(card.options.map((o) => o.id)).toContain("retry");
    expect(focus.sheet()!.textContent).toContain(card.title);
    expect(h.launcher.starts).toHaveLength(1);
    h.api.answerCard(card.id, { optionId: "retry" });
    await focus.refresh();
    await focus.press("Review this step again");
    await focus.press("Launch again");
    expect(h.launcher.starts).toHaveLength(2);
    expect(h.step("PREP").task).toMatchObject({ id: step.task!.id, attempts: 2 });
  });

  it("an agent cannot record an answer on behalf of the person", async () => {
    const h = host();
    const source = h.source();
    await source.launchStep("PREP");
    h.launcher.outcomes.set("worker-1", { kind: "needs-you", summary: "Which keyboard?", question: "Which keyboard should I use?", questionKey: "keyboard", options: [{ id: "a", label: "The red one", consequence: "Uses red" }, { id: "b", label: "The blue one", consequence: "Uses blue" }] });
    await h.api.pollWorkers(h.deps);
    const card = h.api.listCards({ open: true }).find((c) => c.questionKey === "keyboard")!;
    // The worker's own outcome asks; it never answers.
    expect(card.answer).toBeNull();
    // The coordinator (an agent) can answer only with the operator's own words, quoted from their latest message.
    const verbs = createCoordinatorActions({
      source, log: { append: () => {} }, pulls: {} as never, reviews: {} as never, allowedRepos: async () => [],
      logFile: join(h.dir, "coordinator-actions.jsonl"), settleMs: 0
    })({ slug: "midi", operatorWords: "How is the input step going?" });
    const answer = verbs.find((v) => v.name === "answer_card")!;
    expect(await answer.run({ cardId: card.id, optionId: "a", quote: "use the red one" })).toMatch(/^Not done\./);
    expect(h.api.listCards({ open: false }).find((c) => c.id === card.id)!.answer).toBeNull();
    // A launch is no answer either.
    await expect(source.launchStep("PREP")).rejects.toThrow(/waiting on your answer/);
    expect(h.api.listCards({ open: false }).find((c) => c.id === card.id)!.answer).toBeNull();
  });

  it("a lost answer shows Checking start in the step's sheet, sends no second launch, and shows the matching attempt once the host does", async () => {
    const h = host();
    const source = h.source();
    const real = source.launchStep.bind(source);
    let posts = 0;
    // The host starts the worker and answers 200; the response is lost on the way back.
    source.launchStep = async (code, revision, key) => {
      posts += 1;
      await real(code, revision, key);
      throw new TypeError("Failed to fetch");
    };
    const focus = await device(source, <Focus step="PREP" />);
    const second = await device(h.source(), <Focus step={null} />);
    await focus.press("Launch agent");
    await focus.refresh();
    const sheet = focus.sheet()!;
    expect(posts).toBe(1);
    expect(h.launcher.starts).toHaveLength(1);
    expect(sheet.textContent).not.toMatch(/failed to fetch/i);
    expect(sheet.querySelector("[role=alert]")).toBeNull();
    // The sheet reconciled the read by the linked task and the new attempt: running, shown read-only.
    expect(sheet.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
    expect(stageWords(sheet)).toEqual(["Requested:yes", "Accepted:yes", "Running:yes", "Finished:no"]);
    expect(focus.buttons()).not.toContain("Launch agent");
    expect(focus.buttons()).not.toContain("Launch again");
    // The other view of the step, mounted before the press, offers no launch either.
    await second.refresh();
    expect(second.buttons(second.row("PREP"))).not.toContain("Launch agent");
    expect(posts).toBe(1);
  });

  it("with no evidence at all it keeps checking, never resends, and Check again only reads", async () => {
    const h = host();
    const source = h.source();
    let posts = 0;
    // The request never reached the host.
    source.launchStep = async () => {
      posts += 1;
      throw new TypeError("Failed to fetch");
    };
    const focus = await device(source, <Focus step="PREP" />);
    await focus.press("Launch agent");
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    expect(focus.sheet()!.textContent).toContain("Checking start. The host hasn't shown this launch yet");
    expect(focus.buttons()).not.toContain("Launch agent");
    await focus.press("Check again");
    await focus.press("Check again");
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    expect(posts).toBe(1);
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("an unreadable or proxy reply is unknown, not a refusal; a host refusal clears the request", () => {
    expect(new OperatorError("unavailable", "Unreadable reply from /board/:code/launch", false).hostAnswered).toBe(false);
    const step = { code: "PREP", kind: "agent", task: null } as unknown as BoardStep;
    const baseline = launchBaseline(step);
    setPendingLaunch("PREP", { baseline, phase: "unknown" });
    expect(mayRequestLaunch(step)).toBe(false);
    expect(launchProgress(step, { baseline, phase: "unknown" })!.word).toBe("Checking start");
    // An attempt on another task is no evidence for this press.
    const elsewhere = { ...step, task: { id: "other", status: "running", attempts: 1, last: { id: "a1", workerId: "w", endedAt: null } } } as unknown as BoardStep;
    expect(launchProgress(elsewhere, { baseline: { taskId: "mine", attemptId: null, attempts: 0 }, phase: "unknown" })!.word).toBe("Checking start");
    // Once the matching attempt has ended, a new deliberate press is allowed.
    const ended = { ...step, task: { id: "t1", status: "failed", attempts: 1, last: { id: "a1", workerId: "w", endedAt: "2026-12-19T12:05:00.000Z", outcome: "failed", summary: null } } } as unknown as BoardStep;
    expect(mayRequestLaunch(ended)).toBe(true);
    expect(launchProgress(ended, { baseline, phase: "unknown" })!.word).toBe("Failed");
  });
});

/** A normal reload in the same browser session: the page and its memory go, this tab's sessionStorage stays. */
async function reload(gone: { close: () => void }, source: OperatorSource, node: ReactNode) {
  gone.close();
  resetPendingLaunchesForTests();
  return device(source, node);
}

const launchWrites = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([key]) => key === PENDING_LAUNCHES_KEY).length;

describe("an unresolved launch across a reload (#3732)", () => {
  it("lost before the host saw it: after a reload it still says Checking start, offers no launch and sends nothing", async () => {
    const h = host();
    let posts = 0;
    const lossy = () => {
      const source = h.source();
      source.launchStep = async () => {
        posts += 1;
        throw new TypeError("Failed to fetch");
      };
      return source;
    };
    const before = await device(lossy(), <Focus step="PREP" />);
    await before.press("Launch agent");
    expect(before.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    const after = await reload(before, lossy(), <Focus step="PREP" />);
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    expect(after.buttons()).not.toContain("Launch agent");
    expect(after.buttons()).not.toContain("Launch again");
    expect(after.buttons(after.row("PREP"))).not.toContain("Launch agent");
    await after.press("Check again");
    expect(posts).toBe(1);
    expect(h.launcher.starts).toHaveLength(0);
    expect(h.step("PREP").task).toBeNull();
  });

  it("a request still in flight at the reload comes back as unknown, never as launchable", async () => {
    const h = host();
    let posts = 0;
    const source = h.source();
    // The request never answers before the page goes.
    source.launchStep = () => {
      posts += 1;
      return new Promise<BoardStep>(() => {});
    };
    const before = await device(source, <Focus step="PREP" />);
    await before.press("Launch agent");
    expect(before.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Requested");
    const after = await reload(before, h.source(), <Focus step="PREP" />);
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    expect(after.buttons()).not.toContain("Launch agent");
    expect(posts).toBe(1);
    expect(h.calls).toEqual([]);
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("with the linked attempt on the host, a reload shows it running from that evidence; a later change stays read-only", async () => {
    const h = host();
    const source = h.source();
    const real = source.launchStep.bind(source);
    source.launchStep = async (code, revision, key) => {
      await real(code, revision, key);
      throw new TypeError("Failed to fetch");
    };
    const before = await device(source, <Focus step="PREP" />);
    await before.press("Launch agent");
    expect(h.launcher.starts).toHaveLength(1);
    const after = await reload(before, h.source(), <Focus step="PREP" />);
    const attempt = h.step("PREP").task!.last!;
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
    expect(stageWords(after.sheet()!)).toEqual(["Requested:yes", "Accepted:yes", "Running:yes", "Finished:no"]);
    expect(after.sheet()!.querySelector('[data-stage="Accepted"]')!.getAttribute("title")).toBe(`Attempt ${attempt.id} on task ${h.step("PREP").task!.id}`);
    expect(after.buttons()).not.toContain("Launch agent");

    // The step's words change on the host: the sheet asks for review and still shows the launch only read-only.
    h.api.reviseBoardStep("PREP", { detail: "Review and rewrite the notes", why: "Scope grew", by: "rowan" });
    await after.refresh();
    expect(after.sheet()!.textContent).toContain("Review this step again");
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
    expect(after.buttons()).not.toContain("Launch agent");
    expect(after.buttons()).not.toContain("Launch again");
    expect(h.calls.filter((c) => c.layer === "LoopApi.launchBoardStep")).toHaveLength(1);
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("looking writes nothing: render, refresh and reload hydration leave the launch record untouched", async () => {
    const h = host();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    cleanups.push(() => {
      setItem.mockRestore();
      removeItem.mockRestore();
    });
    const look = await device(h.source(), <Focus step="PREP" />);
    await look.refresh();
    const again = await reload(look, h.source(), <Focus step={null} />);
    await again.refresh();
    expect(launchWrites(setItem) + launchWrites(removeItem)).toBe(0);
    expect(sessionStorage.getItem(PENDING_LAUNCHES_KEY)).toBeNull();

    // A stored unresolved launch is read on reload, not rewritten (not even its in-flight phase).
    const stored = JSON.stringify({ PREP: { baseline: { taskId: null, attemptId: null, attempts: 0 }, phase: "requested" } });
    sessionStorage.setItem(PENDING_LAUNCHES_KEY, stored);
    setItem.mockClear();
    const reloaded = await reload(again, h.source(), <Focus step="PREP" />);
    await reloaded.refresh();
    expect(reloaded.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    expect(launchWrites(setItem) + launchWrites(removeItem)).toBe(0);
    expect(sessionStorage.getItem(PENDING_LAUNCHES_KEY)).toBe(stored);
    expect(h.calls).toEqual([]);
  });
});

describe("asking the host again about one press (#3732)", () => {
  const KEY = "press-0123456789abcdef";

  it("a repeat of a recorded press gets back the same task and attempt, pending, active or finished, with no second worker", async () => {
    const h = host();
    const reviewed = (await h.source().board()).steps.find((s) => s.code === "PREP")!.selectionRevision;
    const first = await h.api.launchBoardStep("PREP", h.deps, reviewed, KEY);
    expect(first.recovered).toBeUndefined();
    const { taskId, attemptId } = first.launch;
    expect(h.api.getProject("midi").tasks.find((t) => t.id === taskId)!.attempts[0].requestKey).toBe(KEY);
    const same = async () => {
      // The step's revision has moved on since; the press's own key still finds its attempt first.
      const again = await h.api.launchBoardStep("PREP", h.deps, reviewed, KEY);
      expect(again).toMatchObject({ recovered: true, launch: { taskId, attemptId } });
    };
    // Pending: the claim without a saved handle.
    h.api.store.updateProject("midi", (p) => void (p.tasks.find((t) => t.id === taskId)!.attempts[0].workerId = null));
    await same();
    // Active.
    h.api.store.updateProject("midi", (p) => void (p.tasks.find((t) => t.id === taskId)!.attempts[0].workerId = "worker-1"));
    await same();
    // Finished.
    h.launcher.outcomes.set("worker-1", { kind: "done", summary: "Notes ready" });
    await h.api.pollWorkers(h.deps);
    expect(h.step("PREP").task!.last).toMatchObject({ id: attemptId, outcome: "done" });
    await same();
    expect(h.launcher.starts).toHaveLength(1);
    // A malformed key is refused before anything is read.
    await expect(h.api.launchBoardStep("PREP", h.deps, reviewed, "no spaces allowed")).rejects.toThrow(/request key/);
  });

  it("a duplicate or a late original with the same key starts one worker; a genuinely new key still meets every rail", async () => {
    const h = host();
    const s = h.source();
    const results = await Promise.all([s.launchStep("PREP", undefined, KEY), s.launchStep("PREP", undefined, KEY)]);
    expect(results.map((r) => r.task!.last!.id)).toEqual([results[0].task!.last!.id, results[0].task!.last!.id]);
    expect(h.launcher.starts).toHaveLength(1);
    // Only the first press is noted in the Project's conversation.
    const notes = (await s.conversation("midi")).filter((m) => m.parts.some((part) => part.kind === "text" && part.text.startsWith("Launched from the Focus Board")));
    expect(notes).toHaveLength(1);
    // A different key on another step still has to pass the OFF switch.
    h.api.store.kill("Stopped for the night");
    await expect(s.launchStep("NOTES", undefined, "press-fedcba9876543210")).rejects.toThrow(/OFF switch is set/);
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("a press that never reached the host: after a reload, Ask the host again starts it once with its own key, and a late original starts nothing more", async () => {
    const h = host();
    let posts = 0;
    const source = h.source();
    const real = source.launchStep.bind(source);
    let reach = false;
    source.launchStep = async (code, revision, key) => {
      posts += 1;
      if (!reach) throw new TypeError("Failed to fetch");
      return real(code, revision, key);
    };
    const before = await device(source, <Focus step="PREP" />);
    await before.press("Launch agent");
    const stored = JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { requestKey: string; revision: string }>;
    const { requestKey, revision } = stored.PREP;
    expect(requestKey).toMatch(/^press-[0-9a-f]{32}$/);
    const after = await reload(before, source, <Focus step="PREP" />);
    await after.press("Check again");
    // Reload and Check again send nothing.
    expect(posts).toBe(1);
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    reach = true;
    await after.press("Ask the host again");
    await after.refresh();
    expect(posts).toBe(2);
    expect(h.launcher.starts).toHaveLength(1);
    const attempt = h.step("PREP").task!.last!;
    expect(h.api.getProject("midi").tasks.find((t) => t.id === h.step("PREP").task!.id)!.attempts.at(-1)!.requestKey).toBe(requestKey);
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
    expect(after.buttons()).not.toContain("Ask the host again");
    // The original request finally arrives: the host already has its key.
    await expect(real("PREP", revision, requestKey)).resolves.toMatchObject({ task: { last: { id: attempt.id } } });
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("another device's start is never this press's receipt: a distinct key shows Checking start, and asking again starts nothing", async () => {
    const h = host();
    const phoneSource = h.source();
    const real = phoneSource.launchStep.bind(phoneSource);
    let reach = false;
    phoneSource.launchStep = async (code, revision, key) => {
      if (!reach) throw new TypeError("Failed to fetch");
      return real(code, revision, key);
    };
    const phone = await device(phoneSource, <Focus step="PREP" />);
    await phone.press("Launch agent");
    const phoneKey = (JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { requestKey: string }>).PREP.requestKey;
    // The desk, its own browser, starts the same step with its own key.
    await h.source().launchStep("PREP", undefined, "press-desk0000000000000001");
    expect(h.launcher.starts).toHaveLength(1);
    const after = await reload(phone, phoneSource, <Focus step="PREP" />);
    expect(h.step("PREP").task!.last!.requestKey).toBe("press-desk0000000000000001");
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Checking start");
    expect(stageWords(after.sheet()!)).toEqual(["Requested:yes", "Accepted:no", "Running:no", "Finished:no"]);
    reach = true;
    await after.press("Ask the host again");
    // The host has no attempt for the phone's key, and the step moved on since the phone reviewed it: refused, nothing more starts.
    expect(after.sheet()!.querySelector("[role=alert]")!.textContent).toMatch(/review it again/);
    expect(h.launcher.starts).toHaveLength(1);
    expect(h.api.getProject("midi").tasks.flatMap((t) => t.attempts).some((x) => x.requestKey === phoneKey)).toBe(false);
  });

  it("a host refusal of the asked-again press clears it with the reason; a changed step still needs review", async () => {
    const h = host();
    const source = h.source();
    const real = source.launchStep.bind(source);
    let reach = false;
    source.launchStep = async (code, revision, key) => {
      if (!reach) throw new TypeError("Failed to fetch");
      return real(code, revision, key);
    };
    const focus = await device(source, <Focus step="PREP" />);
    await focus.press("Launch agent");
    h.api.reviseBoardStep("PREP", { detail: "Review and rewrite the notes", why: "Scope grew", by: "rowan" });
    reach = true;
    await focus.press("Ask the host again");
    expect(focus.sheet()!.querySelector("[role=alert]")!.textContent).toMatch(/review it again/);
    expect(h.launcher.starts).toHaveLength(0);
    expect(sessionStorage.getItem(PENDING_LAUNCHES_KEY)).toBeNull();
  });

  it("a view that fails to take the host's answer leaves it answered, not unknown", async () => {
    const h = host();
    const focus = await device(h.source(), <Focus step="PREP" />);
    const dispatch = vi.spyOn(window, "dispatchEvent").mockImplementationOnce(() => {
      throw new Error("shared session is gone");
    });
    cleanups.push(() => dispatch.mockRestore());
    await focus.press("Launch agent");
    expect((JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { phase: string }>).PREP.phase).toBe("answered");
    expect(focus.buttons()).not.toContain("Ask the host again");
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("restores each well-formed stored row and skips a malformed one", async () => {
    const h = host();
    sessionStorage.setItem(PENDING_LAUNCHES_KEY, JSON.stringify({
      NOTES: { baseline: "broken", phase: "unknown" },
      PREP: { baseline: { taskId: null, attemptId: null, attempts: 0 }, phase: "unknown", requestKey: KEY }
    }));
    resetPendingLaunchesForTests();
    const focus = await device(h.source(), <Focus step={null} />);
    expect(focus.buttons(focus.row("PREP"))).not.toContain("Launch agent");
    expect(focus.buttons(focus.row("NOTES"))).toContain("Launch agent");
  });
});

describe("a press stays with the step it was made on (#3735)", () => {
  const moved = (h: ReturnType<typeof host>) => {
    h.api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: mkdtempSync(join(tmpdir(), "arcadia-ppn-")) });
    h.api.importBoard({
      title: "Focus",
      projects: [{ slug: "midi", title: "MIDI Opener", goal: "Verify an input", stand: [] }, { slug: "ppn", title: "Private Practice Now", goal: "Launch", stand: [] }],
      steps: [
        { code: "PREP", project: "ppn", kind: "agent", title: "Write the welcome email", acceptance: ["Email drafted"] },
        { code: "NOTES", project: "midi", kind: "agent", title: "Draft the release notes", acceptance: ["Notes drafted"] }
      ]
    });
  };

  it.each(["answered", "lost"])("a %s press on project A's PREP neither blocks nor describes project B's PREP after an import and reload", async (how) => {
    const h = host();
    const source = h.source();
    const real = source.launchStep.bind(source);
    source.launchStep = async (code, revision, key) => {
      if (how === "lost") throw new TypeError("Failed to fetch");
      return real(code, revision, key);
    };
    const before = await device(source, <Focus step="PREP" />);
    await before.press("Launch agent");
    expect(sessionStorage.getItem(PENDING_LAUNCHES_KEY)).toContain('"project":"midi"');
    moved(h);
    const after = await reload(before, h.source(), <Focus step="PREP" />);
    expect(h.step("PREP")).toMatchObject({ project: "ppn", task: null });
    expect(after.sheet()!.querySelector("[data-launch]")).toBeNull();
    expect(after.buttons()).not.toContain("Ask the host again");
    await after.press("Launch agent");
    expect(h.step("PREP").task).toMatchObject({ status: "running", attempts: 1 });
    expect(h.launcher.starts.map((r) => r.task.title)).toEqual(how === "lost" ? ["PREP: Write the welcome email"] : ["PREP: Prepare the input notes", "PREP: Write the welcome email"]);
    expect(after.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
  });

  it("in a mounted tab, A's late answer neither overwrites nor adopts over a press made since on B's step with the same code", async () => {
    const h = host();
    const source = h.source();
    const real = source.launchStep.bind(source);
    const gates: Record<string, () => void> = {};
    const gate = (name: string) => new Promise<void>((resolve) => (gates[name] = resolve));
    let presses = 0;
    source.launchStep = async (code, revision, key) => {
      presses += 1;
      if (presses === 1) {
        // A reaches the host; its answer is held on the way back.
        const saved = await real(code, revision, key);
        await gate("A");
        return saved;
      }
      // B is held before it reaches the host.
      await gate("B");
      return real(code, revision, key);
    };
    const focus = await device(source, <Focus step="PREP" />);
    await focus.press("Launch agent");
    await vi.waitFor(() => expect(h.launcher.starts).toHaveLength(1));
    const keyA = (JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { requestKey: string }>).PREP.requestKey;
    moved(h);
    await focus.refresh();
    // A different step under the same code: reviewed before any press.
    await focus.press("Review this step again");
    await focus.press("Launch agent");
    const stored = () => (JSON.parse(sessionStorage.getItem(PENDING_LAUNCHES_KEY)!) as Record<string, { requestKey: string; project: string; phase: string }>).PREP;
    const keyB = stored().requestKey;
    expect(stored()).toMatchObject({ project: "ppn", phase: "requested" });
    expect(keyB).not.toBe(keyA);
    gates.A();
    await settle();
    // A's late answer changed nothing: B is still Requested on B's own sheet.
    expect(stored()).toMatchObject({ requestKey: keyB, project: "ppn", phase: "requested" });
    expect(focus.sheet()!.textContent).not.toContain("This step changed.");
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Requested");
    gates.B();
    await settle(10);
    await focus.refresh();
    expect(stored()).toMatchObject({ requestKey: keyB, project: "ppn", phase: "answered" });
    expect(focus.sheet()!.querySelector("[data-launch]")!.getAttribute("data-launch")).toBe("Running");
    expect(h.launcher.starts.map((r) => r.task.title)).toEqual(["PREP: Prepare the input notes", "PREP: Write the welcome email"]);
  });
});

describe("preparation links on the board (#3733)", () => {
  const board = (steps: Record<string, unknown>[]) => ({
    title: "Focus",
    projects: [{ slug: "midi", title: "MIDI Opener", goal: "x", stand: [] }, { slug: "ppn", title: "PPN", goal: "y", stand: [] }],
    steps: [
      { code: "INPUT", project: "midi", kind: "you", title: "Check one key", instructions: ["Press one key"] },
      { code: "OTHER", project: "ppn", kind: "you", title: "Elsewhere", instructions: ["Look"] },
      { code: "AGENT", project: "midi", kind: "agent", title: "An agent step", acceptance: ["a"] },
      ...steps
    ]
  });

  it("an import keeps every step and drops a link to a missing, wrong-kind, other-project or over-long target", () => {
    const h = host();
    const report = h.api.importBoard(board([
      { code: "P1", project: "midi", kind: "agent", title: "Missing", acceptance: ["a"], prepares: "GONE" },
      { code: "P2", project: "midi", kind: "agent", title: "Wrong kind", acceptance: ["a"], prepares: "AGENT" },
      { code: "P3", project: "midi", kind: "agent", title: "Other project", acceptance: ["a"], prepares: "OTHER" },
      { code: "P4", project: "midi", kind: "agent", title: "Over-long", acceptance: ["a"], prepares: `INPUT${" ".repeat(0)}${"X".repeat(30)}` },
      { code: "P5", project: "midi", kind: "agent", title: "Not text", acceptance: ["a"], prepares: 7 },
      { code: "P6", project: "midi", kind: "agent", title: "Valid", acceptance: ["a"], prepares: "input" }
    ]));
    expect([...report.added, ...report.updated]).toEqual(expect.arrayContaining(["P1", "P2", "P3", "P4", "P5", "P6", "INPUT", "OTHER", "AGENT"]));
    const steps = h.api.board().steps;
    expect(steps.map((s) => s.code)).toEqual(["INPUT", "OTHER", "AGENT", "P1", "P2", "P3", "P4", "P5", "P6"]);
    expect(steps.filter((s) => s.prepares).map((s) => [s.code, s.prepares])).toEqual([["P6", "INPUT"]]);
  });

  it("a link to a plan's own operator step, kept by the import, is honoured", () => {
    const h = host();
    const plan = h.api.addPlan("midi", { title: "Device check", outcome: "Verify the keyboard" });
    h.api.addTask("midi", { planId: plan.id, owner: "operator", title: "Listen to a note", instructions: ["Play one note"], acceptance: ["Heard"] });
    h.api.setPlanStatus("midi", plan.id, "approved");
    h.api.syncOperatorSteps();
    const operator = h.api.board().steps.find((x) => x.planTask)!;
    h.api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener", goal: "x", stand: [] }], steps: [
      { code: "PREP", project: "midi", kind: "agent", title: "Collect the notes", acceptance: ["Notes ready"], prepares: operator.code },
      { code: "BAD", project: "midi", kind: "agent", title: "Bad", acceptance: ["a"], prepares: "GONE" }
    ] });
    const steps = h.api.board().steps;
    expect(steps.find((x) => x.code === operator.code)?.planTask).toBeTruthy();
    expect(steps.find((x) => x.code === "PREP")?.prepares).toBe(operator.code);
    expect(steps.find((x) => x.code === "BAD")?.prepares).toBeUndefined();
  });

  it("a historical link in the saved board shows no preparation, keeps the other steps, and reading changes nothing", async () => {
    const h = host();
    const file = join(h.dir, "board.json");
    const saved = JSON.parse(readFileSync(file, "utf8")) as { steps: Record<string, unknown>[] };
    for (const step of saved.steps) if (step.code === "PREP") step.prepares = "NOTES";
    for (const step of saved.steps) if (step.code === "NOTES") step.prepares = 42;
    writeFileSync(file, JSON.stringify(saved));
    const before = readFileSync(file, "utf8");
    const focus = await device(h.source(), <Focus step="INPUT" />);
    expect(focus.sheet()!.textContent).toContain("Press one key");
    expect(focus.sheet()!.querySelector('[aria-label="Independent preparation"]')).toBeNull();
    expect(focus.buttons()).not.toContain("Open the preparation");
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(h.launcher.starts).toHaveLength(0);
  });
});

describe("the barrier outside a plan", () => {
  it("planless work stays available: implicit order applies only inside an actual plan; explicit dependencies still hold", () => {
    const h = host();
    const project = h.api.getProject("midi");
    const base = { acceptance: ["x"], persona: "ellis", attempts: [], openCardId: null, askedKeys: [], pendingMerges: [], sourceId: null, createdAt: "", updatedAt: "" };
    const earlier = { ...base, id: "t-op", planId: "", title: "Some operator step", status: "ready", dependsOn: [], order: 1, owner: "operator", instructions: [{ text: "x" }] };
    const later = { ...base, id: "t-agent", planId: "", title: "Planless agent work", status: "ready", dependsOn: [], order: 2 };
    const listed = { ...later, id: "t-listed", title: "Listed", dependsOn: ["t-op"], order: 3 };
    const tasks = [earlier, later, listed] as unknown as typeof project.tasks;
    const planless = { ...project, tasks: [...project.tasks, ...tasks] };
    expect(samePlanBarrier(planless, tasks[1])).toBeNull();
    expect(samePlanBarrier(planless, tasks[2])).toMatch(/waits for "Some operator step"/);
  });
});
