/**
 * Use waiting time to reduce the work left for the operator (Zen launchpad
 * plan, step zen-help-over-time, REQ-06), on the host's own records with no
 * display open: a "device" or a reconnected host is a fresh LoopApi over the
 * same state folder. The fixture is the MIDI Opener walk-away shape: one
 * operator listening step holding one dependent, plus independent work.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { launchedAttempt } from "../apps/web/src/client/launchProgress.js";
import { HelpClaims, helpClaimKey, helpRequestKey, helpTaskRevision, HOUR_MS, reachedStage, type HelpAuthority, type HelpProjection } from "../src/loop/helpOverTime.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const DEFAULT_START = Date.parse("2026-12-19T12:00:00Z");
const START = DEFAULT_START;
const LISTEN = "Listen to one MIDI note";
const INSTRUCTIONS = [
  { text: "Plug the keyboard in", materials: ["USB cable"], check: "The keyboard's light is on" },
  { text: "Play one note and listen", check: "You hear the note" }
];

/** Counts every worker start. One prior worker's poll can be held open. */
class CountingLauncher implements WorkerLauncher {
  readonly name = "fake";
  starts: WorkerStartRequest[] = [];
  /** Workers that keep running silently (a stall) until stopped. */
  quiet = new Set<string>();
  quietSince = new Date(START);
  private held: { entered: () => void; gate: Promise<void> } | null = null;
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.starts.push(request);
    const id = `worker-${this.starts.length}`;
    if (this.quietByDefault) this.quiet.add(id);
    return { id };
  }
  quietByDefault = false;
  /** What every finished worker reports, when set. */
  nextOutcome: WorkerOutcome | null = null;
  async poll(handle?: WorkerHandle): Promise<WorkerOutcome | null> {
    const held = this.held;
    if (held) {
      this.held = null;
      held.entered();
      await held.gate;
    }
    if (handle && this.quiet.has(handle.id)) return null;
    if (this.nextOutcome) return this.nextOutcome;
    return { kind: "failed", summary: "", retryable: true };
  }
  lastActivity(handle: WorkerHandle): Date | null {
    return this.quiet.has(handle.id) ? this.quietSince : null;
  }
  async stop(handle: WorkerHandle): Promise<boolean> {
    this.quiet.delete(handle.id);
    return true;
  }
  holdPoll(): { inside: Promise<void>; release: () => void } {
    let release!: () => void;
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    this.held = { entered, gate: new Promise<void>((resolve) => (release = resolve)) };
    return { inside, release };
  }
}

function host(opts: { independent?: boolean; authorized?: boolean; split?: boolean; prep?: boolean; start?: number; modules?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-help-over-time-"));
  temporary.push(dir);
  const START = opts.start ?? DEFAULT_START;
  let now = START;
  const env: NodeJS.ProcessEnv = opts.authorized ? { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" } : {};
  const open = () => new LoopApi(dir, env, () => new Date(now));
  const api = open();
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
  const plan = api.addPlan("midi", { title: "Confirm the device", outcome: "Verify physical playback" });
  const human = api.addTask("midi", { planId: plan.id, owner: "operator", title: LISTEN, instructions: INSTRUCTIONS, acceptance: ["Record what was heard"] });
  const held = api.addTask("midi", { planId: plan.id, title: "Verify the release from the test note", dependsOn: [human.id], acceptance: ["The result is retained"] });
  const extra = opts.split ? {
    after: api.addTask("midi", { planId: plan.id, title: "Draft notes from the result", dependsOn: [held.id], acceptance: ["Notes drafted"] }),
    loose: api.addTask("midi", { planId: plan.id, title: "Tidy the changelog", acceptance: ["Changelog tidy"] })
  } : null;
  api.setPlanStatus("midi", plan.id, "approved");
  let independent = null;
  let prep = null;
  if (opts.modules) {
    api.addModule("midi", "manual");
    api.addModule("midi", "audio");
  }
  if (opts.independent !== false) {
    const other = api.addPlan("midi", { title: "Independent docs", outcome: "Update documentation", ...(opts.modules ? { module: "manual" } : {}) });
    independent = api.addTask("midi", { planId: other.id, title: "Check the manual", acceptance: ["Review the draft"] });
    api.setPlanStatus("midi", other.id, "approved");
  }
  if (opts.prep) {
    const third = api.addPlan("midi", { title: "Short test clip", outcome: "A one-note clip to listen to", ...(opts.modules ? { module: "audio" } : {}) });
    prep = api.addTask("midi", { planId: third.id, title: "Prepare a one-note test clip", acceptance: ["The clip plays one note"] });
    api.setPlanStatus("midi", third.id, "approved");
  }
  // A lone operator choice nothing waits on: a cosmetic choice.
  const cosmeticPlan = api.addPlan("midi", { title: "Pick a colour", outcome: "The icon colour is chosen" });
  const cosmetic = api.addTask("midi", { planId: cosmeticPlan.id, owner: "operator", title: "Choose the icon colour", instructions: ["Pick blue or green"], acceptance: ["A colour is picked"] });
  api.setPlanStatus("midi", cosmeticPlan.id, "approved");
  if (opts.authorized) api.setEnabled(true);
  api.syncOperatorSteps();
  api.observeRequestWaits();
  const launcher = new CountingLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
  let observedAt = START;
  /** The host's sampler, every 60 s at most, landing exactly on `ms` after the start. */
  const walkTo = (ms: number, apiAt: LoopApi = api) => {
    for (let at = observedAt + 60_000; at < START + ms; at += 60_000) {
      now = at;
      apiAt.observeRequestWaits();
    }
    now = START + ms;
    apiAt.observeRequestWaits();
    observedAt = now;
  };
  const help = (on: LoopApi = api, title = LISTEN) => on.helpOverTime(["midi"]).find((entry) => entry.title === title)!;
  const step = () => api.board().steps.find((entry) => entry.planTask === human.id)!;
  const attempts = () => api.getProject("midi").tasks.flatMap((task) => task.attempts);
  const authority = (projection: HelpProjection, taskId: string, over: Partial<HelpAuthority> = {}): HelpAuthority => {
    const task = api.getProject("midi").tasks.find((entry) => entry.id === taskId)!;
    return {
      operation: "launch-task", verifiedBy: "fixture: separately verified host operation", project: "midi",
      requestId: projection.requestId, stage: projection.stage as HelpAuthority["stage"], taskId,
      taskRevision: helpTaskRevision(task), inputs: projection.proposals[0].revision,
      allowance: { attempts: 1, maxStartsPerDay: api.getProject("midi").settings.maxStartsPerDay }, ...over
    };
  };
  return {
    dir, api, open, human, held, independent, prep, extra, cosmetic, launcher, deps, walkTo, help, step, attempts, authority,
    setNow: (ms: number) => (now = START + ms), at: () => now - START, start: START
  };
}

describe("stage boundaries (2, 6, 24 and 48 eligible hours)", () => {
  it("reaches each stage exactly at its hour, never before, and starts nothing on the way", () => {
    expect([1.999, 2, 5.999, 6, 23.999, 24, 47.999, 48].map((h) => reachedStage(h * HOUR_MS))).toEqual(
      [null, "gather", "gather", "candidate", "candidate", "smaller-test", "smaller-test", "alternative"]);
    expect(reachedStage(null)).toBeNull();
    const h = host();
    const fetch = vi.spyOn(globalThis, "fetch");
    const before = readFileSync(path.join(h.dir, "projects", "midi.json"), "utf8").length;
    const seen: Record<string, string | null> = {};
    for (const hours of [2, 6, 24, 48]) {
      for (const delta of [-1, 0, 1]) {
        const ms = hours * HOUR_MS + delta;
        h.walkTo(ms);
        const now = h.help();
        expect(now.eligibleMs).toBe(ms);
        expect(now.suppressed).toBeNull();
        seen[`${hours}h${delta < 0 ? "-1ms" : delta > 0 ? "+1ms" : ""}`] = now.stage;
      }
    }
    expect(seen).toEqual({
      "2h-1ms": null, "2h": "gather", "2h+1ms": "gather",
      "6h-1ms": "gather", "6h": "candidate", "6h+1ms": "candidate",
      "24h-1ms": "candidate", "24h": "smaller-test", "24h+1ms": "smaller-test",
      "48h-1ms": "smaller-test", "48h": "alternative", "48h+1ms": "alternative"
    });
    // Read-only throughout: no worker, no model or network call, no claim, no new permission.
    expect(h.attempts()).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(existsSync(path.join(h.dir, "help-claims.json"))).toBe(false);
    expect(existsSync(path.join(h.dir, "standing-allows.json"))).toBe(false);
    expect(h.api.getProject("midi").tasks.every((task) => task.allowTools === undefined)).toBe(true);
    expect(readFileSync(path.join(h.dir, "projects", "midi.json"), "utf8").length).toBe(before);
  }, 120_000);

  it("checks scope, dependencies, impact, allowance and authorization on every read", () => {
    const h = host();
    h.walkTo(2 * HOUR_MS);
    const { checks, mode } = h.help();
    expect(checks.scope.ok).toBe(true);
    expect(checks.dependencies.ok).toBe(true);
    expect(checks.impact).toEqual({ ok: true, detail: "It holds 1 step." });
    expect(checks.allowance.ok).toBe(true);
    expect(checks.authorization.ok).toBe(false);
    expect(mode).toBe("proposal-only");
    h.api.updateSettings("midi", { paused: true });
    expect(h.help().checks.allowance).toEqual({ ok: false, detail: "No remaining capacity: project is paused." });
  });
});

describe("what each stage shows", () => {
  it("2 h gathers one set of approved instructions, links and checks; completed, proposals and human steps stay separate", () => {
    const h = host();
    h.walkTo(2 * HOUR_MS);
    const help = h.help();
    expect(help.target).toEqual({ kind: "step", code: h.step().code });
    expect(help.gathered).toEqual({
      instructions: [
        { text: "Plug the keyboard in", materials: ["USB cable"], check: "The keyboard's light is on" },
        { text: "Play one note and listen", check: "You hear the note" }
      ],
      links: [],
      checks: ["The keyboard's light is on", "You hear the note", "Record what was heard"]
    });
    expect(help.completed).toEqual([]);
    expect(help.proposals).toEqual([]);
    expect(help.candidate).toBeNull();
    expect(help.humanSteps).toEqual(["Plug the keyboard in", "Play one note and listen"]);
    // The board step carries the same projection for the step sheet.
    expect(h.step().help?.stage).toBe("gather");
  });

  it("6 h shows at most one independent candidate with its reason, never a held step", () => {
    const h = host({ prep: true });
    h.walkTo(6 * HOUR_MS);
    const help = h.help();
    // Two independent steps are eligible; exactly one is shown, by plan order with a stable tie-break.
    const eligible = new Map([[h.independent!.id, ["Check the manual", "Independent docs"]], [h.prep!.id, ["Prepare a one-note test clip", "Short test clip"]]]);
    const [title, plan] = eligible.get(help.candidate!.taskId)!;
    expect(help.candidate).toEqual({
      taskId: help.candidate!.taskId, title,
      reason: `"${title}" doesn't wait for "${LISTEN}", and nothing in its plan ("${plan}") or its module holds it.`
    });
    expect(help.candidate!.taskId).not.toBe(h.held.id);
    expect(h.help().candidate).toEqual(help.candidate);
    expect(help.proposals).toEqual([]);
    expect(h.attempts()).toHaveLength(0);
  });

  it("6 h with no independent work explains the plan barrier instead", () => {
    const h = host({ independent: false });
    h.walkTo(6 * HOUR_MS);
    const help = h.help();
    expect(help.candidate).toBeNull();
    expect(help.candidateNote).toContain(`"Verify the release from the test note" waits for "${LISTEN}"`);
  });

  it("24 h proposes one smaller test from the sample and checks, keeping the evidence and every human step", () => {
    const h = host();
    h.walkTo(24 * HOUR_MS);
    const help = h.help();
    expect(help.proposals).toHaveLength(1);
    expect(help.proposals[0]).toMatchObject({
      stage: "smaller-test", kind: "smaller-test", taskId: null,
      text: "Try a smaller test first: Plug the keyboard in, using USB cable. It counts when: The keyboard's light is on.",
      retains: ["Record what was heard", "Still yours: Plug the keyboard in", "Still yours: Play one note and listen"]
    });
    expect(help.humanSteps).toEqual(["Plug the keyboard in", "Play one note and listen"]);
    expect(h.attempts()).toHaveLength(0);
  });

  it("48 h offers one alternative route through verified independent work", () => {
    const h = host();
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(help.proposals).toHaveLength(1);
    expect(help.proposals[0]).toMatchObject({ stage: "alternative", kind: "independent-route", taskId: h.independent!.id });
    expect(help.proposals[0].retains).toContain("Still yours: Play one note and listen");
  });

  it("48 h without independent work proposes a plan split that keeps transitive dependencies", () => {
    const h = host({ independent: false, split: true });
    h.walkTo(48 * HOUR_MS);
    const [proposal] = h.help().proposals;
    expect(proposal.kind).toBe("plan-split");
    // H -> B -> C: "Draft notes" depends on the held step, so only the order-held step may move; C is named only as still waiting.
    const [moves, waits] = proposal.text.split(`stop waiting for "${LISTEN}".`);
    expect(moves).toContain('"Tidy the changelog" doesn\'t use this step\'s result');
    expect(moves).not.toContain("Draft notes from the result");
    expect(waits).toContain('"Draft notes from the result"');
    expect(waits).toContain("keep waiting for it");
    expect(proposal.retains).toContain("Still yours: Play one note and listen");
  });

  it("aging alone never adds work for a cosmetic choice", () => {
    const h = host();
    h.walkTo(48 * HOUR_MS);
    const cosmetic = h.help(h.api, "Choose the icon colour");
    expect(cosmetic.eligibleMs).toBe(48 * HOUR_MS);
    expect(cosmetic.suppressed?.cause).toBe("cosmetic");
    expect(cosmetic).toMatchObject({ stage: null, gathered: null, candidate: null, proposals: [] });
  });
});

describe("closed, deferred, changed, unverified or withdrawn requests suppress work", () => {
  it("closed: marking the step done", () => {
    const h = host();
    h.walkTo(24 * HOUR_MS);
    h.api.markBoardStep(h.step().code, { done: true });
    expect(h.help().suppressed?.cause).toBe("closed");
  });

  it("deferred: the back burner", () => {
    const h = host();
    h.walkTo(24 * HOUR_MS);
    h.api.markBoardStep(h.step().code, { park: { wake: { kind: "someday" }, why: "Later" } });
    expect(h.help().suppressed?.cause).toBe("deferred");
  });

  it("changed: rewritten instructions start a new wait", () => {
    const h = host();
    h.walkTo(24 * HOUR_MS);
    const before = h.help().requestId;
    h.api.reviseBoardStep(h.step().code, { instructions: [{ text: "Play two notes and listen" }], why: "Clearer", by: "rowan" });
    h.walkTo(24 * HOUR_MS + 60_000);
    const after = h.help();
    expect(after.requestId).not.toBe(before);
    expect(after.stage).toBeNull();
  });

  it("unverified: no recent host sample", () => {
    const h = host();
    h.walkTo(24 * HOUR_MS);
    h.setNow(24 * HOUR_MS + 5 * 60_000);
    expect(h.help().suppressed?.cause).toBe("unverified");
    expect(h.help(h.open()).suppressed?.cause).toBe("unverified");
  });

  it("withdrawn: taken out of its plan", () => {
    const h = host();
    h.walkTo(24 * HOUR_MS);
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((task) => task.id === h.human.id)!.withdrawn = true;
    });
    expect(h.help().suppressed?.cause).toBe("withdrawn");
  });
});

describe("proposal only by default; preparation only under an exact verified authority", () => {
  it("starts nothing with no authority, a mismatched one, or automatic starts off", async () => {
    const h = host();
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(await h.api.advanceHelp(h.deps, [])).toEqual([]);
    const good = h.authority(help, h.independent!.id);
    const wrong: HelpAuthority[] = [
      { ...good, taskRevision: "older" },
      { ...good, inputs: "other inputs" },
      { ...good, taskId: h.held.id },
      { ...good, verifiedBy: " " },
      { ...good, allowance: { attempts: 1, maxStartsPerDay: 999 } },
      { ...good, stage: "smaller-test" }
    ];
    for (const grant of wrong) {
      const results = await h.api.advanceHelp(h.deps, [grant]);
      expect(results.every((result) => result.action === "proposal")).toBe(true);
    }
    // The exact authority still needs automatic starts on: production is never activated here.
    expect((await h.api.advanceHelp(h.deps, [good]))[0]).toMatchObject({ action: "proposal", reason: expect.stringContaining("Automatic starts are off") });
    expect(h.launcher.starts).toHaveLength(0);
    expect(existsSync(path.join(h.dir, "help-claims.json"))).toBe(false);
  });

  it("a grant's narrower daily allowance is counted against today's starts", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: h.api.getProject("midi").settings.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(START + 48 * HOUR_MS));
    h.api.store.updateProject("midi", (project) => {
      project.startsByDay = { [today]: 1 };
    });
    expect(h.api.getProject("midi").settings.maxStartsPerDay).toBeGreaterThan(1);
    for (const maxStartsPerDay of [0, 1]) {
      const grant = h.authority(help, h.independent!.id, { allowance: { attempts: 1, maxStartsPerDay } });
      expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "proposal" });
    }
    expect(h.launcher.starts).toHaveLength(0);
    expect(existsSync(path.join(h.dir, "help-claims.json"))).toBe(false);
    // The same grant with room left today is honoured.
    const roomy = h.authority(help, h.independent!.id, { allowance: { attempts: 1, maxStartsPerDay: 2 } });
    expect((await h.api.advanceHelp(h.deps, [roomy]))[0]).toMatchObject({ action: "dispatched" });
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("an earlier hand launch is never unattended authority", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((task) => task.id === h.independent!.id)!.attempts.push({
        id: "att_hand", persona: "ellis", workerId: "worker-hand", startedAt: new Date(START).toISOString(), endedAt: new Date(START + 1000).toISOString(),
        outcome: "failed", summary: "Stopped", links: [], launchedBy: "operator"
      });
    });
    expect(await h.api.advanceHelp(h.deps, [])).toEqual([]);
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("claims durably before dispatch; after a stop between dispatch and receipt, two devices recover the original attempt by key and at most one job runs", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(help.mode).toBe("proposal-only");
    const grant = h.authority(help, h.independent!.id);
    expect(h.api.helpOverTime(["midi"], [grant]).find((entry) => entry.title === LISTEN)!.mode).toBe("authorized");
    const settle = vi.spyOn(HelpClaims.prototype, "settle").mockImplementationOnce(() => {
      throw new Error("The host stopped before the receipt.");
    });
    await expect(h.api.advanceHelp(h.deps, [grant])).rejects.toThrow("before the receipt");
    settle.mockRestore();
    expect(h.launcher.starts).toHaveLength(1);
    const key = helpClaimKey("midi", help.requestId, "alternative");
    const [claim] = new HelpClaims(h.dir).read();
    expect(claim).toMatchObject({ key, result: "pending", attemptId: null, taskId: h.independent!.id });
    const original = h.attempts().find((attempt) => attempt.requestKey === claim.requestKey)!;
    expect(original).toBeTruthy();

    // Reconnect two devices: each reads the same original attempt by its key.
    const phone = h.open();
    const desk = h.open();
    for (const device of [phone, desk]) {
      const seen = h.help(device);
      expect(seen.attempts).toEqual([expect.objectContaining({ key, attemptId: original.id, state: "running" })]);
      expect(seen.completed).toEqual([]);
    }
    // The host reconnects too: its sampler verifies the wait again, then two help passes race.
    const reconnected = h.open();
    for (const ms of [60_000, 120_000]) {
      h.setNow(48 * HOUR_MS + ms);
      reconnected.observeRequestWaits();
    }
    const results = await Promise.all([reconnected.advanceHelp(h.deps, [grant]), reconnected.advanceHelp(h.deps, [grant]), phone.advanceHelp(h.deps, [grant])]);
    // The two verified passes find the recovered claim; the device without fresh samples runs no stage. None starts a job.
    expect(results.map((pass) => pass.map((result) => result.action))).toEqual([["recorded"], ["recorded"], []]);
    expect(h.launcher.starts).toHaveLength(1);
    expect(h.attempts()).toHaveLength(1);
    expect(new HelpClaims(h.dir).read()).toEqual([expect.objectContaining({ key, result: "started", attemptId: original.id })]);
  });

  it("an unknown result blocks every retry for the request", async () => {
    const h = host({ authorized: true });
    h.walkTo(24 * HOUR_MS);
    const at24 = h.help();
    // A dispatch on record with no receipt, and no attempt carries its key.
    new HelpClaims(h.dir).claim({
      key: helpClaimKey("midi", at24.requestId, "smaller-test"), project: "midi", requestId: at24.requestId, scopeRevision: "x", stage: "smaller-test",
      taskId: h.independent!.id, requestKey: "help_lost", claimedAt: new Date().toISOString(), attemptId: null, result: "pending"
    });
    h.walkTo(48 * HOUR_MS);
    const grant = h.authority(h.help(), h.independent!.id);
    const [result] = await h.api.advanceHelp(h.deps, [grant]);
    expect(result).toMatchObject({ action: "blocked", stage: "alternative" });
    expect(h.launcher.starts).toHaveLength(0);
    expect(h.help().attempts).toEqual([expect.objectContaining({ state: "unknown" })]);
  });

  it("a request closed while the dispatch waits starts nothing at the claim", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    // A prior worker on the task: the launch polls it before claiming, and the request closes meanwhile.
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((task) => task.id === h.independent!.id)!.attempts.push({
        id: "att_prior", persona: "ellis", workerId: "worker-prior", startedAt: new Date(START).toISOString(), endedAt: new Date(START + 1000).toISOString(),
        outcome: "failed", summary: "Retry", links: []
      });
    });
    const grant = h.authority(h.help(), h.independent!.id);
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    h.api.markBoardStep(h.step().code, { done: true });
    hold.release();
    const [result] = await advancing;
    expect(result).toMatchObject({ action: "deferred", reason: expect.stringContaining("closed") });
    expect(h.launcher.starts).toHaveLength(0);
    expect(h.attempts().map((attempt) => attempt.id)).toEqual(["att_prior"]);
    // The closed request stays ineligible on every later verified pass.
    for (const minute of [1, 2, 3]) {
      h.walkTo(48 * HOUR_MS + minute * 60_000);
      expect(await h.api.advanceHelp(h.deps, [grant])).toEqual([]);
    }
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("a reconnected host revalidates only the highest useful stage, without a burst of missed jobs", async () => {
    const h = host({ authorized: true, prep: true });
    h.walkTo(24 * HOUR_MS);
    // A grant for the 24-hour stage, made while it was current; the host then misses that stage's pass.
    // (A taskless smaller test is never authorized anyway; the 48 h route below is the task-bound one.)
    const grant24 = h.authority(h.help(), h.prep!.id);
    expect(grant24.stage).toBe("smaller-test");
    h.walkTo(48 * HOUR_MS + 60 * 60_000);
    const route = h.help().proposals[0].taskId!;
    const grant48 = h.authority(h.help(), route);
    // The host reconnects as a fresh process: no stage runs until its own samples verify the wait again.
    const back = h.open();
    expect(await back.advanceHelp(h.deps, [grant24, grant48])).toEqual([]);
    h.walkTo(48 * HOUR_MS + 61 * 60_000, back);
    h.walkTo(48 * HOUR_MS + 62 * 60_000, back);
    // Two passes at once: one dispatches, the other finds its claim.
    const passes = await Promise.all([back.advanceHelp(h.deps, [grant24, grant48]), back.advanceHelp(h.deps, [grant24, grant48])]);
    expect(passes.flat().map((result) => `${result.stage}:${result.action}`).sort()).toEqual(["alternative:dispatched", "alternative:recorded"]);
    expect(h.launcher.starts.map((start) => start.task.id)).toEqual([route]);
    expect(new HelpClaims(h.dir).read().map((claim) => claim.stage)).toEqual(["alternative"]);
    // Running again adds nothing.
    await back.advanceHelp(h.deps, [grant24, grant48]);
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("with all displays closed, 48 hours of waiting saves no human step silently: help never removes one", async () => {
    const h = host();
    const baseline = h.help().humanSteps;
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(help.humanSteps).toEqual(baseline);
    expect(help.completed).toEqual([]);
    expect(h.launcher.starts).toHaveLength(0);
  }, 120_000);
});

describe("CodeRabbit review of d51cca4: plan conflicts, live target rails, one time, provenance, damage", () => {
  const runIn = (h: ReturnType<typeof host>, title: string, module: string) => {
    const plan = h.api.addPlan("midi", { title, outcome: "Busy", module });
    const task = h.api.addTask("midi", { planId: plan.id, title: `${title} work`, acceptance: ["Done"] });
    h.api.setPlanStatus("midi", plan.id, "approved");
    // Not ready until it runs, so it is never itself the candidate.
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((entry) => entry.id === task.id)!.status = "failed";
    });
    return { plan, task, run: () => h.api.store.updateProject("midi", (project) => {
      project.tasks.find((entry) => entry.id === task.id)!.status = "running";
    }) };
  };
  const priorWorker = (h: ReturnType<typeof host>, taskId: string) => h.api.store.updateProject("midi", (project) => {
    project.tasks.find((task) => task.id === taskId)!.attempts.push({
      id: "att_prior", persona: "ellis", workerId: "worker-prior", startedAt: new Date(h.start).toISOString(), endedAt: new Date(h.start + 1000).toISOString(),
      outcome: "failed", summary: "Retry", links: []
    });
  });

  it("never offers a step whose plan waits for running work in its module; another module stays eligible", () => {
    const h = host({ modules: true, prep: true });
    runIn(h, "Manual rewrite", "manual").run();
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(help.candidate?.taskId).toBe(h.prep!.id);
    expect(help.proposals[0]).toMatchObject({ kind: "independent-route", taskId: h.prep!.id });
    const alone = host({ modules: true });
    runIn(alone, "Manual rewrite", "manual").run();
    alone.walkTo(6 * HOUR_MS);
    expect(alone.help().candidate).toBeNull();
    expect(alone.help().candidateNote).toContain('"Independent docs" waits while "Manual rewrite" runs in the same module.');
  });

  it("48 h with every held step using the result says no verified split, and offers none", () => {
    const h = host({ independent: false });
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(help.proposals).toEqual([]);
    expect(help.routeNote).toBe('No verified alternative route or split: "Verify the release from the test note" uses this step\'s result, so it waits for it.');
  });

  it("refuses at the claim when the target's module gets running work during the prior worker's poll", async () => {
    const h = host({ authorized: true, modules: true });
    const busy = runIn(h, "Manual rewrite", "manual");
    // Room for another worker, so the module conflict is what refuses it.
    h.api.updateSettings("midi", { maxConcurrent: 3 });
    h.walkTo(48 * HOUR_MS);
    priorWorker(h, h.independent!.id);
    const grant = h.authority(h.help(), h.independent!.id);
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    busy.run();
    hold.release();
    const [outcome] = await advancing;
    expect(outcome, JSON.stringify(outcome)).toMatchObject({ action: "deferred", reason: expect.stringContaining("runs in the same module") });
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("never authorizes a taskless 24 h smaller test: a grant naming an unrelated ready task makes no claim and starts nothing", async () => {
    const h = host({ authorized: true, prep: true });
    h.walkTo(24 * HOUR_MS);
    const help = h.help();
    expect(help.proposals[0]).toMatchObject({ kind: "smaller-test", taskId: null });
    for (const taskId of [h.independent!.id, h.prep!.id]) {
      const grant = h.authority(help, taskId);
      expect(h.api.helpOverTime(["midi"], [grant]).find((entry) => entry.title === LISTEN)!.mode).toBe("proposal-only");
      expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "proposal" });
    }
    expect(h.launcher.starts).toHaveLength(0);
    expect(existsSync(path.join(h.dir, "help-claims.json"))).toBe(false);
    // The proposal keeps its scope, the listening step and the acceptance evidence.
    expect(h.help().proposals[0].retains).toEqual(["Record what was heard", "Still yours: Plug the keyboard in", "Still yours: Play one note and listen"]);
  });

  it("never authorizes a taskless 48 h plan split", async () => {
    const h = host({ authorized: true, independent: false, split: true });
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    expect(help.proposals[0]).toMatchObject({ kind: "plan-split", taskId: null });
    const grant = h.authority(help, h.extra!.loose.id);
    expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "proposal" });
    expect(h.launcher.starts).toHaveLength(0);
    expect(existsSync(path.join(h.dir, "help-claims.json"))).toBe(false);
  });

  it("refuses at the claim when the 48 h route's plan is parked during the prior worker's poll", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    priorWorker(h, h.independent!.id);
    const grant = h.authority(h.help(), h.independent!.id);
    expect(h.api.helpOverTime(["midi"], [grant]).find((entry) => entry.title === LISTEN)!.mode).toBe("authorized");
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    h.api.parkPlan("midi", h.independent!.planId, { wake: { kind: "someday" }, why: "Later" });
    hold.release();
    expect((await advancing)[0]).toMatchObject({ action: "deferred", reason: expect.stringContaining("back burner") });
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("refuses at the claim when the 48 h route's dependency reopens during the prior worker's poll", async () => {
    const h = host({ authorized: true });
    h.api.store.updateProject("midi", (project) => {
      const route = project.tasks.find((task) => task.id === h.independent!.id)!;
      project.tasks.push({ ...route, id: "task_record", title: "Record the clip", status: "done", order: route.order - 1, attempts: [], dependsOn: [] });
      route.dependsOn = ["task_record"];
    });
    h.walkTo(48 * HOUR_MS);
    priorWorker(h, h.independent!.id);
    const help = h.help();
    expect(help.proposals[0]).toMatchObject({ kind: "independent-route", taskId: h.independent!.id });
    const grant = h.authority(help, h.independent!.id);
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((task) => task.id === "task_record")!.status = "ready";
    });
    hold.release();
    expect((await advancing)[0]).toMatchObject({ action: "deferred", reason: expect.stringContaining('waits for "Record the clip"') });
    expect(h.launcher.starts).toHaveLength(0);
  });

  it("uses one time after the await for the final allowance, the attempt's start and its day", async () => {
    // 48 h lands at 23:59:30 in Los Angeles; the prior worker's poll ends after midnight.
    const h = host({ authorized: true, start: Date.parse("2026-12-19T07:59:30Z") });
    h.walkTo(48 * HOUR_MS);
    priorWorker(h, h.independent!.id);
    const grant = h.authority(h.help(), h.independent!.id, { allowance: { attempts: 1, maxStartsPerDay: 1 } });
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    h.setNow(48 * HOUR_MS + 60_000);
    hold.release();
    expect((await advancing)[0]).toMatchObject({ action: "dispatched" });
    const attempt = h.attempts().find((entry) => entry.launchedBy === "help")!;
    expect(attempt.startedAt).toBe("2026-12-21T08:00:30.000Z");
    expect(h.api.getProject("midi").startsByDay).toEqual({ "2026-12-21": 1 });
  });

  it("holds the cards journal and the board from the final check to the attempt's commit", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    const grant = h.authority(h.help(), h.independent!.id);
    const locks: boolean[] = [];
    const update = h.api.store.updateProject.bind(h.api.store);
    vi.spyOn(h.api.store, "updateProject").mockImplementation(((slug: string, mutate: (project: never) => unknown, at?: Date) => update(slug, (project: never) => {
      const result = mutate(project);
      if ((project as { tasks: { attempts: { launchedBy?: string; endedAt: string | null }[] }[] }).tasks.some((task) => task.attempts.some((a) => a.launchedBy === "help" && !a.endedAt))) {
        locks.push(existsSync(path.join(h.dir, "cards.json.lock")) && existsSync(path.join(h.dir, "board.json.lock")));
      }
      return result;
    }, at)));
    expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "dispatched" });
    expect(locks[0]).toBe(true);
  });

  it("never restarts help's one attempt after a stall, while an ordinary launch still restarts", async () => {
    const h = host({ authorized: true });
    h.launcher.quietByDefault = true;
    h.walkTo(48 * HOUR_MS);
    const grant = h.authority(h.help(), h.independent!.id);
    expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "dispatched" });
    h.launcher.quietSince = new Date(h.start + 48 * HOUR_MS);
    for (let minute = 0; minute <= 120; minute += 5) {
      h.setNow(48 * HOUR_MS + minute * 60_000);
      await h.api.pollWorkers(h.deps);
    }
    expect(h.launcher.starts).toHaveLength(1);
    const task = h.api.getProject("midi").tasks.find((entry) => entry.id === h.independent!.id)!;
    expect(task.attempts).toHaveLength(1);
    expect(task.attempts[0]).toMatchObject({ launchedBy: "help", outcome: "failed" });
    expect(task.attempts[0].summary).toContain("never restarted");
    expect(h.help().attempts).toEqual([expect.objectContaining({ state: "failed" })]);

    // Control: the same stall on an ordinary launch restarts once.
    const c = host({ authorized: true });
    c.launcher.quietByDefault = true;
    await c.api.launchTask("midi", c.independent!.id, c.deps);
    c.launcher.quietSince = new Date(c.start);
    for (let minute = 0; minute <= 120; minute += 5) {
      c.setNow(minute * 60_000);
      await c.api.pollWorkers(c.deps);
    }
    expect(c.launcher.starts).toHaveLength(2);
  });

  it("keeps adopting help's original worker after a lost handle, with no second start", async () => {
    const h = host({ authorized: true });
    h.launcher.quietByDefault = true;
    h.walkTo(48 * HOUR_MS);
    const grant = h.authority(h.help(), h.independent!.id);
    const [dispatched] = await h.api.advanceHelp(h.deps, [grant]);
    // The host lost the handle after starting the worker; the launcher still knows it by attempt.
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((task) => task.id === h.independent!.id)!.attempts[0].workerId = null;
    });
    const launcher = h.launcher as CountingLauncher & { findByAttempt?: (id: string) => WorkerHandle | null };
    launcher.findByAttempt = (id) => (id === dispatched.attemptId ? { id: "worker-1" } : null);
    await h.api.pollWorkers(h.deps);
    expect(h.launcher.starts).toHaveLength(1);
    expect(h.attempts()).toEqual([expect.objectContaining({ id: dispatched.attemptId, workerId: "worker-1", launchedBy: "help" })]);
    expect(h.help().attempts).toEqual([expect.objectContaining({ attemptId: dispatched.attemptId, state: "running" })]);
  });

  it("help and a deliberate press never take each other's attempt as a receipt", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    const help = h.help();
    const key = helpClaimKey("midi", help.requestId, "alternative");
    const claims = new HelpClaims(h.dir);
    const { row } = claims.claim({ key, project: "midi", requestId: help.requestId, scopeRevision: "r", stage: "alternative", taskId: h.independent!.id,
      requestKey: helpRequestKey(key), claimedAt: new Date().toISOString(), attemptId: null, result: "pending" });
    // A hand launch's attempt carrying the same key is not help's receipt: the claim's result stays unknown.
    h.api.store.updateProject("midi", (project) => {
      project.tasks.find((task) => task.id === h.independent!.id)!.attempts.push({
        id: "att_hand", persona: "ellis", workerId: "worker-hand", startedAt: new Date().toISOString(), endedAt: null, outcome: null, summary: null, links: [],
        launchedBy: "operator", requestKey: row.requestKey
      });
    });
    expect(h.help().attempts).toEqual([expect.objectContaining({ state: "unknown", attemptId: null })]);
    const grant = h.authority(h.help(), h.independent!.id);
    await h.api.advanceHelp(h.deps, [grant]);
    expect(claims.read()[0]).toMatchObject({ result: "unknown", attemptId: null });
    // A press can't use help's key space, and a help attempt is never a press's receipt in the app.
    await expect(h.api.launchBoardStep("ANY", h.deps, undefined, row.requestKey)).rejects.toThrow("help_");
    const step = { task: { id: "t", attempts: 1, last: { id: "a1", launchedBy: "help", requestKey: "press-0000000000000001" } } } as unknown as Parameters<typeof launchedAttempt>[0];
    expect(launchedAttempt(step, { baseline: { taskId: null, attemptId: null, attempts: 0 }, requestKey: "press-0000000000000001" })).toBeNull();
    expect(launchedAttempt({ task: { ...step.task!, last: { ...step.task!.last!, launchedBy: "operator" } } } as typeof step,
      { baseline: { taskId: null, attemptId: null, attempts: 0 }, requestKey: "press-0000000000000001" })).not.toBeNull();
  });

  it("a damaged project fails closed for its own request, keeps its pending claim, and the pass continues", async () => {
    const h = host({ authorized: true });
    // A second project, processed first, with its own waiting request and a pending dispatch.
    h.api.registerProject({ slug: "aaa", title: "Another", repoPath: h.dir });
    const plan = h.api.addPlan("aaa", { title: "Check", outcome: "Checked" });
    const human = h.api.addTask("aaa", { planId: plan.id, owner: "operator", title: "Listen to the other note", instructions: ["Listen"], acceptance: ["Heard"] });
    h.api.addTask("aaa", { planId: plan.id, title: "Use the result", dependsOn: [human.id], acceptance: ["Used"] });
    h.api.setPlanStatus("aaa", plan.id, "approved");
    h.api.syncOperatorSteps();
    h.walkTo(48 * HOUR_MS);
    const other = h.api.helpOverTime().find((entry) => entry.title === "Listen to the other note")!;
    const otherStage = other.stage as "smaller-test" | "alternative";
    expect(["smaller-test", "alternative"]).toContain(otherStage);
    const claims = new HelpClaims(h.dir);
    const otherKey = helpClaimKey("aaa", other.requestId, otherStage);
    claims.claim({ key: otherKey, project: "aaa", requestId: other.requestId, scopeRevision: "r", stage: otherStage, taskId: "task_x",
      requestKey: helpRequestKey(otherKey), claimedAt: new Date().toISOString(), attemptId: null, result: "pending" });
    const grant = h.authority(h.help(), h.independent!.id);
    // The project file becomes unreadable after the projection was read.
    const real = h.api.helpOverTime.bind(h.api);
    let damaged = false;
    vi.spyOn(h.api, "helpOverTime").mockImplementation((...args) => {
      const out = real(...args);
      damaged = true;
      return out;
    });
    const read = h.api.store.readProject.bind(h.api.store);
    vi.spyOn(h.api.store, "readProject").mockImplementation((slug: string) => {
      if (damaged && slug === "aaa") throw new SyntaxError("Unexpected token in JSON");
      return read(slug);
    });
    const results = await h.api.advanceHelp(h.deps, [grant]);
    expect(results.map((result) => `${result.project}:${result.action}`)).toEqual(["aaa:blocked", "midi:dispatched"]);
    expect(claims.read().find((row) => row.key === otherKey)).toMatchObject({ result: "pending" });
    expect(h.launcher.starts).toHaveLength(1);
  });

  it("an unreadable claims ledger fails closed: no stage, no start", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    const grant = h.authority(h.help(), h.independent!.id);
    writeFileSync(path.join(h.dir, "help-claims.json"), "{ not json");
    expect(h.help().suppressed?.cause).toBe("unverified");
    expect(await h.api.advanceHelp(h.deps, [grant])).toEqual([]);
    expect(h.launcher.starts).toHaveLength(0);
    expect(readFileSync(path.join(h.dir, "help-claims.json"), "utf8")).toBe("{ not json");
  });
});

describe("Sage's review of 889bc22: a proven pre-claim refusal is reconsidered, anything unproven is final", () => {
  const priorWorker = (h: ReturnType<typeof host>, taskId: string) => h.api.store.updateProject("midi", (project) => {
    project.tasks.find((task) => task.id === taskId)!.attempts.push({
      id: "att_prior", persona: "ellis", workerId: "worker-prior", startedAt: new Date(h.start).toISOString(), endedAt: new Date(h.start + 1000).toISOString(),
      outcome: "failed", summary: "Retry", links: []
    });
  });
  const helpAttempts = (h: ReturnType<typeof host>) => h.attempts().filter((attempt) => attempt.launchedBy === "help");

  /** A rail flips during the prior worker's poll; the pass refuses before any attempt is saved. */
  async function flipDuringPoll(h: ReturnType<typeof host>, grant: HelpAuthority, flip: () => void) {
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    flip();
    hold.release();
    return (await advancing)[0];
  }

  for (const rail of ["pause", "capacity"] as const) {
    it(`${rail} flipping during the poll defers; once it clears the same key starts once and later passes stay one`, async () => {
      const h = host({ authorized: true });
      h.walkTo(48 * HOUR_MS);
      priorWorker(h, h.independent!.id);
      const grant = h.authority(h.help(), h.independent!.id);
      const key = helpClaimKey("midi", h.help().requestId, "alternative");
      const flip = rail === "pause" ? () => h.api.updateSettings("midi", { paused: true }) : () => h.api.updateSettings("midi", { maxConcurrent: 0 });
      const restore = rail === "pause" ? () => h.api.updateSettings("midi", { paused: false }) : () => h.api.updateSettings("midi", { maxConcurrent: 1 });
      if (rail === "capacity") {
        // Capacity runs out during the poll: another plan's task starts running.
        const plan = h.api.addPlan("midi", { title: "Busy", outcome: "Busy" });
        const busy = h.api.addTask("midi", { planId: plan.id, title: "Busy work", acceptance: ["Done"] });
        h.api.store.updateProject("midi", (project) => {
          project.tasks.find((task) => task.id === busy.id)!.status = "failed";
        });
        const setBusy = (status: "running" | "failed") => h.api.store.updateProject("midi", (project) => {
          project.tasks.find((task) => task.id === busy.id)!.status = status;
        });
        const first = await flipDuringPoll(h, grant, () => setBusy("running"));
        expect(first).toMatchObject({ action: "deferred", key, reason: expect.stringContaining("No remaining capacity") });
        expect(h.launcher.starts).toHaveLength(0);
        expect(helpAttempts(h)).toHaveLength(0);
        // Still full: the next pass shows the proposal and starts nothing.
        h.walkTo(48 * HOUR_MS + 60_000);
        expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "proposal" });
        expect(h.launcher.starts).toHaveLength(0);
        setBusy("failed");
      } else {
        const first = await flipDuringPoll(h, grant, flip);
        expect(first).toMatchObject({ action: "deferred", key, reason: expect.stringContaining("paused") });
        expect(h.launcher.starts).toHaveLength(0);
        expect(helpAttempts(h)).toHaveLength(0);
        h.walkTo(48 * HOUR_MS + 60_000);
        expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "proposal" });
        expect(h.launcher.starts).toHaveLength(0);
        restore();
      }
      expect(new HelpClaims(h.dir).read()).toEqual([expect.objectContaining({ key, result: "deferred", attemptId: null })]);
      // Cleared: the host samples the live request again, then the same key starts exactly once.
      h.walkTo(48 * HOUR_MS + 2 * 60_000);
      h.walkTo(48 * HOUR_MS + 3 * 60_000);
      expect(h.help().checks.allowance.ok).toBe(true);
      expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "dispatched", key });
      for (const minute of [4, 5]) {
        h.walkTo(48 * HOUR_MS + minute * 60_000);
        expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "recorded", key });
      }
      expect(h.launcher.starts).toHaveLength(1);
      const claims = new HelpClaims(h.dir).read();
      expect(claims).toHaveLength(1);
      expect(helpAttempts(h)).toEqual([expect.objectContaining({ requestKey: claims[0].requestKey, id: claims[0].attemptId })]);
    });
  }

  it("an unproven refusal (the project can't be read after it) is unknown and never re-dispatches", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    priorWorker(h, h.independent!.id);
    const grant = h.authority(h.help(), h.independent!.id);
    const read = h.api.store.readProject.bind(h.api.store);
    let broken = false;
    vi.spyOn(h.api.store, "readProject").mockImplementation((slug: string) => {
      if (broken && slug === "midi") throw new SyntaxError("Unexpected end of JSON input");
      return read(slug);
    });
    const first = await flipDuringPoll(h, grant, () => {
      broken = true;
    });
    expect(first).toMatchObject({ action: "blocked" });
    broken = false;
    expect(new HelpClaims(h.dir).read()).toEqual([expect.objectContaining({ result: "unknown" })]);
    for (const minute of [1, 2, 3]) {
      h.walkTo(48 * HOUR_MS + minute * 60_000);
      const [again] = await h.api.advanceHelp(h.deps, [grant]);
      expect(again.action).not.toBe("dispatched");
    }
    expect(h.launcher.starts).toHaveLength(0);
    expect(helpAttempts(h)).toHaveLength(0);
  });

  it("a deferred key is never reused once the request changed or was withdrawn", async () => {
    for (const change of ["changed", "withdrawn"] as const) {
      const h = host({ authorized: true });
      h.walkTo(48 * HOUR_MS);
      priorWorker(h, h.independent!.id);
      const grant = h.authority(h.help(), h.independent!.id);
      expect((await flipDuringPoll(h, grant, () => h.api.updateSettings("midi", { paused: true })))[ "action"]).toBe("deferred");
      h.api.updateSettings("midi", { paused: false });
      if (change === "changed") h.api.reviseBoardStep(h.step().code, { instructions: [{ text: "Play two notes and listen" }], why: "Clearer", by: "rowan" });
      else h.api.store.updateProject("midi", (project) => {
        project.tasks.find((task) => task.id === h.human.id)!.withdrawn = true;
      });
      for (const minute of [1, 2, 3]) {
        h.walkTo(48 * HOUR_MS + minute * 60_000);
        await h.api.advanceHelp(h.deps, [grant]);
      }
      expect(h.launcher.starts, change).toHaveLength(0);
      expect(new HelpClaims(h.dir).read(), change).toEqual([expect.objectContaining({ result: "deferred" })]);
    }
  });

  it("reports nothing, with no made-up stage or key, for a request with no preparing stage", async () => {
    const h = host({ authorized: true });
    h.walkTo(6 * HOUR_MS);
    expect(await h.api.advanceHelp(h.deps, [h.authority({ ...h.help(), stage: "alternative", proposals: [{ revision: "x" } as never] }, h.independent!.id)])).toEqual([]);
  });

  it("the project's updatedAt is help's post-lock claim time", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    priorWorker(h, h.independent!.id);
    const grant = h.authority(h.help(), h.independent!.id);
    // The project's updatedAt as written by the claim's own update.
    const written: string[] = [];
    const update = h.api.store.updateProject.bind(h.api.store);
    vi.spyOn(h.api.store, "updateProject").mockImplementation(((slug: string, mutate: (project: never) => unknown, at?: Date) => {
      const result = update(slug, mutate, at);
      const saved = h.api.getProject("midi");
      if (saved.tasks.some((task) => task.attempts.some((a) => a.launchedBy === "help")) && written.length === 0) written.push(saved.updatedAt);
      return result;
    }));
    const hold = h.launcher.holdPoll();
    const advancing = h.api.advanceHelp(h.deps, [grant]);
    await hold.inside;
    h.setNow(48 * HOUR_MS + 30_000);
    hold.release();
    expect((await advancing)[0]).toMatchObject({ action: "dispatched" });
    const after = new Date(h.start + 48 * HOUR_MS + 30_000).toISOString();
    expect(helpAttempts(h)[0].startedAt).toBe(after);
    expect(written).toEqual([after]);
  });
});

describe("Sage's round 3 note: a usage limit never returns help's one attempt for an unprompted retry", () => {
  const usage = (at: number): WorkerOutcome => ({ kind: "failed", summary: "Claude Code ran out of usage", retryable: true, usageLimited: { agent: "claude", until: new Date(at + HOUR_MS).toISOString() } });

  it("help's usage-limited attempt waits for the operator, and the ordinary tick starts nothing; an ordinary launch still goes back to ready", async () => {
    const h = host({ authorized: true });
    h.walkTo(48 * HOUR_MS);
    const grant = h.authority(h.help(), h.independent!.id);
    expect((await h.api.advanceHelp(h.deps, [grant]))[0]).toMatchObject({ action: "dispatched" });
    h.launcher.nextOutcome = usage(h.start + 48 * HOUR_MS);
    await h.api.pollWorkers(h.deps);
    const task = () => h.api.getProject("midi").tasks.find((entry) => entry.id === h.independent!.id)!;
    expect(task().status).toBe("needs-you");
    expect(task().attempts).toEqual([expect.objectContaining({ launchedBy: "help", outcome: "failed" })]);
    h.launcher.nextOutcome = null;
    await h.api.tick(h.deps);
    await h.api.tick(h.deps);
    expect(h.launcher.starts).toHaveLength(1);
    expect(task().attempts).toHaveLength(1);
    // The operator decides the next step on the failure card.
    expect(h.api.listCards({ open: true }).some((card) => card.taskId === h.independent!.id && card.body.includes("help over time's one authorized attempt"))).toBe(true);

    // Control: the same usage limit on an ordinary loop launch goes back to ready and the tick starts it again.
    const c = host({ authorized: true });
    await c.api.tick(c.deps);
    expect(c.launcher.starts.map((start) => start.task.id)).toEqual([c.independent!.id]);
    c.launcher.nextOutcome = usage(c.start);
    await c.api.pollWorkers(c.deps);
    const ordinary = () => c.api.getProject("midi").tasks.find((entry) => entry.id === c.independent!.id)!;
    expect(ordinary().status).toBe("ready");
    c.launcher.nextOutcome = null;
    await c.api.tick(c.deps);
    expect(c.launcher.starts).toHaveLength(2);
  });
});
