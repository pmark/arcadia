/**
 * Use waiting time to reduce the work left for the operator (Zen launchpad
 * plan, step zen-help-over-time, REQ-06), on the host's own records with no
 * display open: a "device" or a reconnected host is a fresh LoopApi over the
 * same state folder. The fixture is the MIDI Opener walk-away shape: one
 * operator listening step holding one dependent, plus independent work.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { HelpClaims, helpClaimKey, helpTaskRevision, HOUR_MS, reachedStage, type HelpAuthority, type HelpProjection } from "../src/loop/helpOverTime.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const START = Date.parse("2026-12-19T12:00:00Z");
const LISTEN = "Listen to one MIDI note";
const INSTRUCTIONS = [
  { text: "Plug the keyboard in", materials: ["USB cable"], check: "The keyboard's light is on" },
  { text: "Play one note and listen", check: "You hear the note" }
];

/** Counts every worker start. One prior worker's poll can be held open. */
class CountingLauncher implements WorkerLauncher {
  readonly name = "fake";
  starts: WorkerStartRequest[] = [];
  private held: { entered: () => void; gate: Promise<void> } | null = null;
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.starts.push(request);
    return { id: `worker-${this.starts.length}` };
  }
  async poll(): Promise<WorkerOutcome | null> {
    const held = this.held;
    if (held) {
      this.held = null;
      held.entered();
      await held.gate;
    }
    return { kind: "failed", summary: "", retryable: true };
  }
  holdPoll(): { inside: Promise<void>; release: () => void } {
    let release!: () => void;
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    this.held = { entered, gate: new Promise<void>((resolve) => (release = resolve)) };
    return { inside, release };
  }
}

function host(opts: { independent?: boolean; authorized?: boolean; split?: boolean; prep?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-help-over-time-"));
  temporary.push(dir);
  let now = START;
  const env: NodeJS.ProcessEnv = opts.authorized ? { ARCADIA_LOOP: "1" } : {};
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
  if (opts.independent !== false) {
    const other = api.addPlan("midi", { title: "Independent docs", outcome: "Update documentation" });
    independent = api.addTask("midi", { planId: other.id, title: "Check the manual", acceptance: ["Review the draft"] });
    api.setPlanStatus("midi", other.id, "approved");
  }
  if (opts.prep) {
    const third = api.addPlan("midi", { title: "Short test clip", outcome: "A one-note clip to listen to" });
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
    setNow: (ms: number) => (now = START + ms), at: () => now - START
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
      reason: `"${title}" doesn't wait for "${LISTEN}", and nothing in its plan ("${plan}") holds it.`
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
    // "Draft notes" depends on the held step, so only the order-held step may move.
    expect(proposal.text).toContain('"Tidy the changelog"');
    expect(proposal.text).not.toContain("Draft notes from the result");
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
    expect(result).toMatchObject({ action: "refused", reason: expect.stringContaining("closed") });
    expect(h.launcher.starts).toHaveLength(0);
    expect(h.attempts().map((attempt) => attempt.id)).toEqual(["att_prior"]);
  });

  it("a reconnected host revalidates only the highest useful stage, without a burst of missed jobs", async () => {
    const h = host({ authorized: true, prep: true });
    h.walkTo(24 * HOUR_MS);
    // A valid grant for the 24-hour stage, made while it was current; the host then misses that stage's pass.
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
