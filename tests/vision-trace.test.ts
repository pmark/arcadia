/**
 * The vision trace (src/loop/visionTrace.ts, `arcadia loop vision trace |
 * synthesis | record`): F01–F14 traced to milestones, owners, Plan steps,
 * deferrals and evidence; Projects linked to portfolio aspirations; and the
 * suggested synthesis the operator alone adopts, edits or dismisses.
 * Fixtures only: a synthetic recovery and throwaway Projects in a temp folder.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerLoopCommands } from "../src/commands/loop.js";
import * as visionRecovery from "../src/ask/visionRecovery.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";
import type { VisionRecovery, RecoveredIntention } from "../src/ask/visionRecovery.js";
import { LoopApi } from "../src/loop/api.js";
import { nextReadyTaskIn } from "../src/loop/model.js";
import { LoopStore } from "../src/loop/store.js";
import { applyOutcome } from "../src/loop/tick.js";
import type { LoopTask } from "../src/loop/types.js";
import { MILESTONE_MAP, TraceRefusal, type LedgerInput } from "../src/loop/visionTrace.js";
import { createVisionSource } from "../apps/web/server/vision.ts";
import { createLoopSource } from "../apps/web/server/loopSource.ts";

const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const operator = { surface: "operator" as const };
const rowanAgent = { surface: "claude" as const, name: "Rowan" };
const FLOW = { requestId: "operator-flow-vision-20261217", proposalId: "agentask_8a9c8641d2cd4dd0ff", fingerprint: "rev-a".padEnd(64, "0"), createdAt: "2026-12-17T10:00:00.000Z" };

/** A complete recovery shaped like the real one: F01–F14 on the Plan's milestones. */
function recovery(overrides: { milestoneOf?: Record<string, string>; fingerprint?: string } = {}): VisionRecovery {
  const readFrom = { ...FLOW, fingerprint: overrides.fingerprint ?? FLOW.fingerprint };
  const intentions: RecoveredIntention[] = Object.entries(MILESTONE_MAP).flatMap(([m, ids]) => ids.map((id) => ({
    id, name: `Name of ${id}.`, milestone: overrides.milestoneOf?.[id] ?? m, motivation: `Promise of ${m}.`,
    recommendation: `Name of ${id}. Recommend ${id}.`, test: `Demo ${m}.`, original: `${m} • ${id} — Name of ${id}.`,
    criterionIndex: Number(id.slice(1)) + 2, source: { requestId: FLOW.requestId, proposalId: FLOW.proposalId, lessonId: "lesson_79e1652676ed3a54684b" }, boardLandmark: m
  }))).sort((a, b) => a.id.localeCompare(b.id));
  return {
    kind: "vision-recovery", project: "arcadia", status: "complete",
    vision: { lessonId: "lesson_79e1652676ed3a54684b", text: "Protect flow.\nKeep every promise.", version: 2, scope: "project:arcadia", lastKnown: false, freshness: "current", versions: [] },
    sources: {
      flow: { role: "flow", requested: FLOW, status: "found", readFrom, criteriaCount: 18, settlement: null, supersededBy: [] },
      board: { role: "board", requested: visionRecovery.ARCADIA_VISION_SOURCES.board, status: "found", readFrom: { ...readFrom, ...visionRecovery.ARCADIA_VISION_SOURCES.board }, criteriaCount: 6, settlement: null, supersededBy: [] }
    },
    framing: [], intentions, landmarks: [], boardGuidance: [], problems: [], readOnly: true
  };
}

let tick = 0;
function setUp(slugs: string[] = ["arcadia"]) {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-vision-trace-"));
  temporary.push(root);
  const stateDir = path.join(root, "state");
  tick = 0;
  const clock = () => new Date(Date.UTC(2026, 11, 18, 12, 0, tick++));
  const api = new LoopApi(stateDir, {}, clock);
  for (const slug of slugs) {
    mkdirSync(path.join(root, slug, ".git"), { recursive: true });
    api.registerProject({ slug, title: slug, repoPath: path.join(root, slug) });
  }
  const store = new LoopStore(stateDir);
  const ledgerFile = path.join(stateDir, "visions", "trace.json");
  const bytes = (file: string) => existsSync(file) ? readFileSync(file, "utf8") : null;
  return { root, stateDir, api, store, ledgerFile, bytes };
}

function task(id: string, title: string, over: Partial<LoopTask> = {}): LoopTask {
  return { id, planId: "plan_vb", title, acceptance: [], persona: "ellis", status: "ready", dependsOn: [], order: 0, attempts: [], openCardId: null, createdAt: "2026-12-17T12:00:00.000Z", updatedAt: "2026-12-17T12:00:00.000Z", ...over };
}

/** The Vision Board Plan on the Arcadia Project: steps that cite F IDs as Plan steps do. */
function plan(store: LoopStore, tasks: LoopTask[], status: "approved" | "draft" = "approved") {
  const project = store.readProject("arcadia")!;
  project.plans.push({ id: "plan_vb", moduleId: null, title: "Arcadia Vision Board · Nothing is lost", outcome: "Protect flow.", status, proposalId: null, priority: 1, approvedAt: null, createdAt: "2026-12-17T12:00:00.000Z", updatedAt: "2026-12-17T12:00:00.000Z" });
  project.tasks.push(...tasks);
  store.writeProject(project);
}

function refusal(fn: () => unknown): TraceRefusal {
  try { fn(); } catch (error) { if (error instanceof TraceRefusal) return error; throw error; }
  throw new Error("expected a refusal");
}

const rec = (api: LoopApi, requestId: string, input: LedgerInput, by: { surface: "operator" | "claude" | "codex" | "opencode"; name?: string } = operator) => api.recordVision(input, { requestId, by });

const checkpointTime = () => new Date("2026-12-19T10:00:00Z");

const criterion = "Compare the board with the incoming agent brief.";
function proofTask(met: "yes" | "partly") {
  return task("proof", "M0.6 · Prove recovery", {
    status: "done", acceptance: [criterion], persona: "quinn",
    attempts: [{ id: "proof-attempt", workerId: null, persona: "quinn", startedAt: FLOW.createdAt,
      endedAt: "2026-12-18T19:42:00.000Z", outcome: "done", links: [], summary: null,
      report: { checks: [{ criterion, met, evidence: "Compared all 14 intentions." }] } }]
  });
}

describe("REQ-10 milestone evidence", () => {
  it("seeds historical M0 proof and records a fresh proof once across first load, retry, reconnect and withdrawal", async () => {
    const { root, stateDir, store, bytes } = setUp();
    let now = "2026-12-19T10:00:00.000Z";
    let complete = true;
    const connect = () => createLoopSource(new LoopApi(stateDir, {}, () => new Date(now),
      () => ({ ...recovery(), status: complete ? "complete" : "incomplete" })), { conversationsDir: path.join(root, "conversations") });
    const evidence = async (source = connect()) => (await source.portfolio()).projects[0].milestoneEvidence;
    const file = path.join(stateDir, "visions", "milestone-events.json");
    const projectFile = path.join(stateDir, "projects", "arcadia.json");
    const historical = proofTask("yes");
    plan(store, [historical]);
    const beforeRead = bytes(projectFile);
    expect(await evidence()).toEqual({ status: "verified", achievements: [{
      project: "arcadia", milestone: "M0", revision: "proof-attempt", at: "2026-12-18T19:42:00.000Z",
      proof: { kind: "task", task: "proof", attempt: "proof-attempt", owner: "quinn" }
    }] });
    expect(bytes(projectFile)).toBe(beforeRead);
    expect(connect().milestoneRecap!("arcadia", FLOW.createdAt)).toEqual([]);
    expect(JSON.parse(bytes(file)!).events).toEqual([]);

    const replace = (value: LoopTask) => store.updateProject("arcadia", (p) => { p.tasks[0] = value; });
    const at = "2026-12-19T11:00:00.000Z";
    const fresh = { ...historical, attempts: [{ ...historical.attempts[0], id: "new-proof", endedAt: at }] };
    replace({ ...fresh, status: "running" });
    expect(await evidence()).toEqual({ status: "unknown" });
    now = "2026-12-19T11:01:00.000Z";
    replace(fresh);
    const client = connect();
    const won = await evidence(client);
    expect(won).toMatchObject({ status: "verified", achievements: [{ revision: "new-proof", at, eventId: expect.any(String) }] });
    const saved = bytes(file);
    expect(await evidence(client)).toEqual(won);
    expect(await evidence()).toEqual(won);
    expect(connect().milestoneRecap!("arcadia", FLOW.createdAt)).toEqual(["Arcadia M0 · Milestone verified on 2026-12-19 UTC."]);
    expect(connect().milestoneRecap!("arcadia", at)).toEqual([]);
    expect(bytes(file)).toBe(saved);
    expect(JSON.parse(saved!).events).toHaveLength(1);

    complete = false;
    expect(await evidence()).toEqual({ status: "unknown" });
    expect(bytes(file)).toBe(saved);
    complete = true;
    replace({ ...fresh, withdrawn: true });
    expect(await evidence()).toEqual({ status: "unknown" });
    expect(connect().milestoneRecap!("arcadia", FLOW.createdAt)).toEqual([]);
    // A late proof received after withdrawal does not count above the recorded high-water mark.
    replace({ ...historical, attempts: [{ ...historical.attempts[0], id: "late-report" }] });
    expect(await evidence()).toMatchObject({ status: "verified", achievements: [{ revision: "late-report" }] });
    replace({ ...fresh, status: "ready" });
    expect(await evidence()).toEqual({ status: "unknown" });
    replace(fresh);
    expect(await evidence()).toEqual(won);
    expect(JSON.parse(bytes(file)!).events).toHaveLength(1);
  });

  it("requires M0, all landmark intentions and operator proof, then corrects regressions without counting replay", async () => {
    const { stateDir, store, bytes } = setUp();
    const api = new LoopApi(stateDir, {}, () => new Date(Date.UTC(2026, 11, 19, 10, tick++)), recovery);
    const evidence = () => api.visionCheckpoints.milestoneEvidence("arcadia");
    const attempts = [{ ...proofTask("yes").attempts[0], links: ["https://github.com/pmark/arcadia/pull/1"] }];
    const ids = MILESTONE_MAP.M1;
    plan(store, [proofTask("partly"), ...ids.map((id) => task(id, `Deliver ${id}`, { status: "done", mergedAt: FLOW.createdAt, attempts }))]);
    const record = (id: string, stage: "reachable" | "in-use" | "regression", suffix: string, ref = `proof:${id}:${suffix}`) =>
      rec(api, `${stage}-${id}-${suffix}`, { kind: "evidence", intention: id, stage, sourceRevision: FLOW.fingerprint, ref }, rowanAgent);
    const verify = (id: string, suffix: string, ref?: string) => {
      record(id, "in-use", suffix, ref);
      const confirm = { kind: "confirm", intention: id, observation: `in-use-${id}-${suffix}` } as const;
      rec(api, `confirm-${id}-${suffix}`, confirm);
      expect(rec(api, `confirm-${id}-${suffix}`, confirm).replayed).toBe(true);
      rec(api, `recognize-${id}-${suffix}`, { kind: "recognized", intention: id, ref: `msg:${id}-${suffix}`, sourceRevision: FLOW.fingerprint });
    };
    const file = path.join(stateDir, "visions", "milestone-events.json");
    expect(evidence()).toEqual({ status: "unknown" }); // Merged steps and the Plan title are insufficient.
    for (const id of ids) { record(id, "reachable", "first"); verify(id, "first"); }
    expect(evidence()).toEqual({ status: "unknown" }); // Even complete M1 evidence waits for M0.6.
    store.updateProject("arcadia", (p) => { p.tasks[0] = proofTask("yes"); });
    const first = evidence();
    expect(first).toMatchObject({ status: "verified", achievements: [
      { project: "arcadia", milestone: "M1", revision: expect.any(String), at: expect.any(String), eventId: expect.any(String),
        proof: { kind: "vision-ledger", owner: "operator", records: ids.flatMap((id) => [`confirm-${id}-first`, `recognize-${id}-first`]) } },
      { milestone: "M0" }
    ] });
    const projectFile = path.join(stateDir, "projects", "arcadia.json");
    const governed = bytes(projectFile);
    record("F01", "in-use", "before-failure");
    record("F01", "regression", "failed");
    expect(evidence()).toMatchObject({ status: "verified", achievements: [{ milestone: "M0" }] });
    expect(api.visionCheckpoints.milestoneRecap("arcadia", FLOW.createdAt)).toEqual([]);
    rec(api, "late-confirm-f01", { kind: "confirm", intention: "F01", observation: "in-use-F01-before-failure" });
    rec(api, "late-recognize-f01", { kind: "recognized", intention: "F01", ref: "msg:late-recognize", sourceRevision: FLOW.fingerprint });
    expect(evidence()).toMatchObject({ status: "verified", achievements: [{ milestone: "M0" }] });
    verify("F01", "duplicate", "proof:F01:first");
    expect(evidence()).toMatchObject({ status: "verified", achievements: [{ milestone: "M1" }, { milestone: "M0" }] });
    expect(JSON.parse(bytes(file)!).events).toHaveLength(1);
    record("F01", "regression", "again");
    expect(evidence()).toMatchObject({ status: "verified", achievements: [{ milestone: "M0" }] });
    verify("F01", "new-proof");
    expect(evidence()).toMatchObject({ status: "verified", achievements: [{ milestone: "M1" }, { milestone: "M0" }] });
    const { events } = JSON.parse(bytes(file)!) as { events: { id: string }[] };
    expect(events).toHaveLength(2);
    expect(events[0].id).not.toBe(events[1].id);
    expect(api.visionCheckpoints.milestoneRecap("arcadia", FLOW.createdAt)).toEqual(["Arcadia M1 · Milestone verified on 2026-12-19 UTC."]);
    expect(bytes(projectFile)).toBe(governed);
    // If the prerequisite is proved later, M1 cannot be dated before that proof.
    const prerequisiteAt = "2026-12-19T11:00:00.000Z";
    store.updateProject("arcadia", (p) => { p.tasks[0].attempts[0].endedAt = prerequisiteAt; });
    expect(evidence()).toMatchObject({ status: "verified", achievements: [
      { milestone: "M0", at: prerequisiteAt }, { milestone: "M1", at: prerequisiteAt }
    ] });
  });

  it("exposes unknown for another Project even when it has pending, blocked and unknown linked milestones", async () => {
    const { root, stateDir, store, bytes } = setUp(["arcadia", "garden"]);
    const api = new LoopApi(stateDir, {}, checkpointTime, recovery);
    api.drafts.setConsent("garden", "operator", "on", "cli");
    api.visions.declare({ kind: "project", slug: "garden" }, { requestId: "garden-vision", text: "A garden journal.", by: operator, shareable: true });
    rec(api, "asp-garden", { kind: "aspiration", aspiration: "garden-joy", text: "Enjoy gardening" });
    store.updateProject("garden", (p) => {
      p.tasks.push(task("finished", "Finished step", { status: "done", mergedAt: FLOW.createdAt }),
        task("blocked", "Blocked step", { status: "failed" }));
    });
    for (const milestone of ["finished", "blocked", "unmapped"]) {
      rec(api, `link-garden-${milestone}`, { kind: "link", project: "garden", aspiration: "garden-joy", milestone, evidence: "A linked report", stance: "advances" });
    }
    const vision = await createVisionSource(api, recovery).vision!();
    expect(vision.milestones.map((m) => m.status)).toEqual(["pending", "blocked", "unknown"]);
    const source = createLoopSource(api, { conversationsDir: path.join(root, "conversations") });
    expect((await source.portfolio()).projects.find((p) => p.slug === "garden")?.milestoneEvidence).toEqual({ status: "unknown" });
    expect(source.milestoneRecap!("garden", FLOW.createdAt)).toEqual([]);
    expect(JSON.parse(bytes(path.join(stateDir, "visions", "milestone-events.json"))!).events).toEqual([]);
  });
});

describe("REQ-11 milestone moments over real win events", () => {
  it("grants one durable claim for a fresh win, then refuses replays, other screens and late asks", async () => {
    const { root, stateDir, store, bytes } = setUp();
    let now = "2026-12-19T10:00:00.000Z";
    const connect = () => createLoopSource(new LoopApi(stateDir, {}, () => new Date(now), recovery),
      { conversationsDir: path.join(root, "conversations") });
    const historical = proofTask("yes");
    plan(store, [historical]);
    await connect().portfolio(); // The baseline: no win yet.
    const at = "2026-12-19T11:00:00.000Z";
    const fresh = { ...historical, attempts: [{ ...historical.attempts[0], id: "new-proof", endedAt: at }] };
    store.updateProject("arcadia", (p) => { p.tasks[0] = { ...fresh, status: "running" }; });
    await connect().portfolio(); // The proof is being redone: no current M0.
    store.updateProject("arcadia", (p) => { p.tasks[0] = fresh; });
    now = "2026-12-19T11:00:10.000Z";
    const evidence = (await connect().portfolio()).projects[0].milestoneEvidence;
    const win = evidence?.status === "verified" ? evidence.achievements[0].eventId : undefined;
    expect(win).toEqual(expect.any(String));
    const ask = (device: string) => connect().claimMoment!({ project: "arcadia", win: win!, device, eligible: true }, { preferred: false, preferredPresent: false });
    expect(await connect().claimMoment!({ project: "arcadia", win: "no-such-win", device: "desk", eligible: true })).toMatchObject({ reason: "unknown" });
    expect(await ask("desk")).toEqual({ status: "granted", win, remainingMs: 20_000 });
    expect(await ask("desk")).toMatchObject({ status: "recap-only", reason: "claimed" });
    expect(await ask("tablet")).toMatchObject({ status: "recap-only", reason: "claimed" });
    const ledger = JSON.parse(bytes(path.join(stateDir, "visions", "milestone-moments.json"))!) as { claims: unknown[] };
    expect(ledger.claims).toEqual([{ win, device: "desk", at: now }]);
    // The recap keeps the win exactly once, whatever happened to the moment.
    expect(connect().milestoneRecap!("arcadia", "2026-12-19T10:30:00.000Z")).toEqual(["Arcadia M0 · Milestone verified on 2026-12-19 UTC."]);
    expect(JSON.parse(bytes(path.join(stateDir, "visions", "milestone-events.json"))!).events).toHaveLength(1);
  });

  it("refuses a win first seen more than 30 seconds after it was verified", async () => {
    const { root, stateDir, store } = setUp();
    let now = "2026-12-19T10:00:00.000Z";
    const connect = () => createLoopSource(new LoopApi(stateDir, {}, () => new Date(now), recovery),
      { conversationsDir: path.join(root, "conversations") });
    const historical = proofTask("yes");
    plan(store, [historical]);
    await connect().portfolio();
    const fresh = { ...historical, attempts: [{ ...historical.attempts[0], id: "new-proof", endedAt: "2026-12-19T11:00:00.000Z" }] };
    store.updateProject("arcadia", (p) => { p.tasks[0] = { ...fresh, status: "running" }; });
    await connect().portfolio(); // The proof is being redone: no current M0.
    store.updateProject("arcadia", (p) => { p.tasks[0] = fresh; });
    now = "2026-12-19T11:00:30.000Z";
    const evidence = (await connect().portfolio()).projects[0].milestoneEvidence;
    const win = evidence?.status === "verified" ? evidence.achievements[0].eventId! : "";
    expect(await connect().claimMoment!({ project: "arcadia", win, device: "desk", eligible: true })).toMatchObject({ status: "recap-only", reason: "expired" });
  });
});

describe("vision checkpoints", () => {
  it("gates scheduled and direct launches on a settled M0.6 proof with evidence for every check", async () => {
    const { store, stateDir } = setUp();
    const api = new LoopApi(stateDir, {}, checkpointTime, recovery);
    const at = checkpointTime();
    const criterion = "Recover the Vision from a fresh session";
    const proof = task("t_proof", "M0.6 · Verify recovery", { acceptance: [criterion], status: "running",
      attempts: [{ id: "a_proof", persona: "quinn", workerId: null, startedAt: at.toISOString(),
        endedAt: null, outcome: null, summary: null, links: [] }] });
    plan(store, [proof, task("t_m1", "M1 · Deliver F01", { dependsOn: [proof.id], acceptance: ["Deliver focus"] })]);

    const proofBrief = api.visionCheckpoints.run("handoff", { kind: "worker", project: "arcadia", task: proof.id }).lines.join("\n");
    expect(proofBrief).toContain(recovery().vision!.text);
    expect(proofBrief).toContain("Resolve the source records from Project context.");
    expect(proofBrief).not.toContain(FLOW.proposalId);
    expect(proofBrief).not.toContain(FLOW.requestId);
    expect(applyOutcome(store, "arcadia", proof.id, { kind: "done", summary: "No structured evidence." }, at)).toBe("failed");
    const project = store.requireProject("arcadia");
    expect(project.tasks.find((item) => item.id === proof.id)?.status).toBe("needs-you");
    expect(nextReadyTaskIn(project, "plan_vb")).toBeNull();
    project.tasks.find((item) => item.id === proof.id)!.status = "skipped";
    expect(nextReadyTaskIn(project, "plan_vb")).toBeNull();

    const start = vi.fn(async () => ({ id: "worker" }));
    await expect(api.launchTask("arcadia", "t_m1", {
      launcher: { name: "fixture", start, poll: async () => null, stop: async () => true },
      provider: "claude", spendCheck: () => ({ ok: true as const })
    })).rejects.toThrow("waits for verified M0.6");
    expect(start).not.toHaveBeenCalled();

    store.updateProject("arcadia", (fresh) => {
      const rerun = fresh.tasks.find((item) => item.id === proof.id)!;
      rerun.status = "running";
      rerun.attempts.push({ ...proof.attempts[0], id: "a_rerun" });
    }, at);
    const report = { checks: [{ criterion: "1. " + criterion, met: "yes" as const, evidence: "Replayed from a clean session." }] };
    applyOutcome(store, "arcadia", proof.id, { kind: "done", summary: "Proof passed.", report, links: ["https://github.com/example/arcadia/pull/1"] }, at);
    expect(nextReadyTaskIn(store.requireProject("arcadia"), "plan_vb")).toBeNull();
    store.updateProject("arcadia", (fresh) => { fresh.tasks.find((item) => item.id === proof.id)!.pendingMerges = []; }, at);
    expect(nextReadyTaskIn(store.requireProject("arcadia"), "plan_vb")?.id).toBe("t_m1");
  });


  it("dates M0 in the ordinary written and spoken briefing only after the actual proof passes", async () => {
    const { root, store, stateDir } = setUp();
    const api = new LoopApi(stateDir, {}, checkpointTime, recovery);
    const source = createLoopSource(api, { conversationsDir: path.join(root, "conversations"), now: checkpointTime });
    plan(store, [proofTask("partly"), { ...proofTask("yes"), id: "fix", title: "M0.6 fix · Show M0" }]);
    const before = await source.brief!();
    expect(before.lines.join(" ")).not.toContain("M0");
    expect(before.spoken).not.toContain("M0");
    const project = store.readProject("arcadia")!;
    project.tasks[0] = proofTask("yes");
    store.writeProject(project);
    const after = await source.brief!();
    const win = "M0 · Nothing is lost. M0.6 proof passed on 2026-12-18 UTC.";
    expect(after.lines).toContain(win);
    expect(after.spoken).toContain(win);
    expect(api.visionTrace(recovery()).m0.waiting).toEqual([]);
    project.tasks[0].pendingMerges = ["https://github.com/example/test/pull/1"];
    store.writeProject(project);
    expect((await source.brief!()).spoken).not.toContain(win);
  });

  it("routes all four causes once across repeated handoffs and a restart without opening Vision", () => {
    const { store, stateDir } = setUp();
    const restart = () => new LoopApi(stateDir, {}, checkpointTime, recovery);
    const api = restart();
    plan(store, recovery().intentions.filter((i) => i.id !== "F01").map((i) => task(i.id, "Deliver " + i.id)));
    rec(api, "defer-f02", { kind: "deferral", intention: "F02", owner: "ellis", reason: "wait", wake: { kind: "date", on: "2026-12-18" } }, rowanAgent);
    rec(api, "stale-f03", { kind: "evidence", intention: "F03", stage: "reachable", ref: "older build", sourceRevision: "old" }, rowanAgent);
    rec(api, "broken-f04", { kind: "evidence", intention: "F04", stage: "regression", ref: "check failed", sourceRevision: FLOW.fingerprint }, rowanAgent);
    const handoff = (loop: LoopApi) => loop.visionCheckpoints.run("handoff", { kind: "coordinator" });
    const first = handoff(api);
    expect(first.changed.map((r) => [r.intention, r.cause, r.owner]).sort()).toEqual([
      ["F01", "missing-link", "rowan"], ["F02", "deferral-due", "ellis"],
      ["F03", "stale-evidence", "rowan"], ["F04", "regression-open", "ellis"]
    ]);
    api.visionCheckpoints.acknowledge(first.occurrences);
    for (const loop of [api, restart()]) {
      expect(handoff(loop)).toMatchObject({ open: first.changed, changed: [], occurrences: [] });
      expect(loop.listCards()).toEqual([]);
      expect(loop.getProject("arcadia").tasks.every((t) => !t.attempts.length)).toBe(true);
    }
  });

  it("runs the same check on plan approval, worker handoff, milestone review and release review without a board read", async () => {
    const { store, stateDir } = setUp();
    let available = true;
    const api = new LoopApi(stateDir, {}, checkpointTime, () => available ? recovery() : undefined);
    const check = vi.spyOn(api.visionCheckpoints, "run");
    const acceptance = ["Show current proof"];
    plan(store, [task("t_f01", "Deliver F01", { acceptance }), task("t_other", "Unrelated", { acceptance }), task("t_f04", "Deliver F04", { acceptance, persona: "" })], "draft");
    api.setPlanStatus("arcadia", "plan_vb", "approved");
    rec(api, "defer-at-checkpoint", { kind: "deferral", intention: "F01", owner: "ellis", reason: "Private personal reason", wake: { kind: "date", on: "2026-12-18" } }, rowanAgent);
    const start = vi.fn(async (_request: import("../src/loop/types.js").WorkerStartRequest) => ({ id: "worker-1" }));
    const deps = { launcher: { name: "offline fixture", start, poll: async () => null, stop: async () => true }, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("arcadia", "t_f01", deps);
    expect(start.mock.calls[0][0].brief).toContain("F01 (deferral-due, ellis)");
    expect(start.mock.calls[0][0].brief).not.toMatch(/Private personal reason|F04 \(missing-owner|F02 \(missing-link/);
    const restricted = api.visionCheckpoints.run("handoff", { kind: "worker", project: "arcadia", task: "t_other" });
    expect(restricted.lines.join(" ")).not.toContain("Vision follow-up");

    rec(api, "regression-at-checkpoint", { kind: "evidence", intention: "F01", stage: "regression", sourceRevision: FLOW.fingerprint, ref: "private observation" }, rowanAgent);
    rec(api, "milestone-checkpoint", { kind: "review", intentions: ["F01"] }, rowanAgent);
    const source = createVisionSource(api);
    source.visionReleaseReview!();
    expect(check.mock.calls.map(([event]) => event)).toEqual(["planning", "handoff", "handoff", "milestone-review", "release-review"]);
    expect(api.visionCheckpoints.run("handoff", { kind: "worker", project: "other", task: "t_f01" }).lines).toEqual([]);
    const open = (await source.vision!()).followUps!;
    expect(open).toEqual(expect.arrayContaining([
      expect.objectContaining({ intention: "F01", cause: "regression-open", owner: "ellis" }),
      expect.objectContaining({ intention: "F02", cause: "missing-link", owner: "rowan" }),
      expect.objectContaining({ intention: "F04", cause: "missing-owner", owner: "rowan" })
    ]));
    expect(source.prepareVisionBrief!("other-project")).toBeNull();
    const pending = source.prepareVisionBrief!("arcadia")!;
    expect(pending.lines.length).toBeGreaterThan(0);
    expect(pending.lines.join(" ")).not.toMatch(/private|observation/i);
    source.acknowledgeVisionBrief!(pending.occurrences);
    for (const brief of [start.mock.calls[0][0].brief, source.prepareVisionBrief!("arcadia")!.lines.join("\n")]) {
      expect(brief).toContain(recovery().vision!.text);
      const { flow, board, lessonId } = visionRecovery.ARCADIA_VISION_SOURCES;
      for (const id of [flow.requestId, flow.proposalId, board.requestId, board.proposalId, lessonId]) expect(brief).toContain(id);
      for (const id of visionRecovery.INTENTION_IDS) expect(brief).toContain(`Name of ${id}.`);
    }
    expect(source.prepareVisionBrief!("arcadia")!.occurrences).not.toEqual(expect.arrayContaining(pending.occurrences));

    available = false;
    source.visionReleaseReview!();
    const unavailable = (await source.vision!()).followUps!;
    expect(unavailable).toEqual(expect.arrayContaining(open));
    expect(unavailable.some((row) => row.cause === "recovery-incomplete")).toBe(true);
    available = true;
    expect((await source.vision!()).followUps).toEqual(open);
    expect(api.listCards()).toEqual([]);
  });

  it("serializes simultaneous processes, replays events, catches missed checkpoints, clears on proof and reopens on recurrence", async () => {
    const { store, stateDir, bytes } = setUp();
    const api = new LoopApi(stateDir, {}, checkpointTime, recovery);
    plan(store, [task("t_f01", "Deliver F01")]);
    const request = { kind: "deferral", intention: "F01", owner: "ellis", reason: "private", wake: { kind: "date", on: "2026-12-18" } } as const;
    rec(api, "defer-for-replay", request, rowanAgent);
    // No handoff ran when the deferral came due. Two independent offline processes catch it now.
    const child = `
      import { VisionCheckpoints } from ${JSON.stringify(new URL("../src/loop/visionCheckpoint.ts", import.meta.url).href)};
      import { DeclaredVisions } from ${JSON.stringify(new URL("../src/loop/visions.ts", import.meta.url).href)};
      import { VisionLedger } from ${JSON.stringify(new URL("../src/loop/visionTrace.ts", import.meta.url).href)};
      import { LoopStore } from ${JSON.stringify(new URL("../src/loop/store.ts", import.meta.url).href)};
      globalThis.fetch = () => { throw new Error("network disabled"); };
      const [state, recovered] = process.argv.slice(1);
      const store = new LoopStore(state);
      const visions = new DeclaredVisions(store, () => null);
      const ledger = new VisionLedger(state, () => visions.portfolio(), (slug) => !!store.readProject(slug));
      const checkpoints = new VisionCheckpoints(store, visions, ledger, "arcadia", () => JSON.parse(recovered), () => new Date("2026-12-19T10:00:00Z"));
      console.log(JSON.stringify(checkpoints.run("handoff")));
    `;
    const run = () => promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", child, stateDir, JSON.stringify(recovery())], { timeout: 35_000 });
    const results = (await Promise.all([run(), run()])).map(({ stdout }) => JSON.parse(stdout) as ReturnType<typeof api.visionCheckpoints.run>);
    expect(results.flatMap((r) => r.changed).filter((r) => r.cause === "deferral-due")).toHaveLength(1);
    expect(results[0].open).toEqual(results[1].open);
    const first = results[0].open.find((r) => r.cause === "deferral-due")!;
    const checkpointFile = path.join(stateDir, "visions", "follow-ups.json");
    const before = bytes(checkpointFile);
    expect(rec(api, "defer-for-replay", request, rowanAgent).replayed).toBe(true);
    expect(api.visionCheckpoints.run("handoff").changed).toEqual([]);
    expect(bytes(checkpointFile)).toBe(before);
    expect(before).not.toContain("private");

    rec(api, "proof-for-resume", { kind: "resume", intention: "F01" }, rowanAgent);
    const restarted = new LoopApi(stateDir, {}, checkpointTime, recovery);
    expect(restarted.visionCheckpoints.run("planning").open).not.toContainEqual(first);
    rec(restarted, "second-deferral", request, rowanAgent);
    expect(restarted.visionCheckpoints.run("release-review").changed).toContainEqual(first);
  }, 40_000);
});

describe("built but not proven", () => {
  it("stays open with Rowan as one follow-up per milestone after every step is done, until the operator recognizes the benefit", () => {
    const { store, stateDir } = setUp();
    let source = recovery();
    const api = new LoopApi(stateDir, {}, checkpointTime, () => source);
    const done = { status: "done" as const, mergedAt: "2026-12-18T15:00:00.000Z" };
    plan(store, Object.entries(MILESTONE_MAP).map(([m, ids]) => task(m, `${m} · ${ids.join(" ")}`, done)));
    const handoff = () => api.visionCheckpoints.run("handoff", { kind: "coordinator" });
    const next = (id: string) => api.visionTrace(recovery()).intentions.find((i) => i.id === id)!.next;

    const first = handoff();
    expect(first.open.map((r) => [r.milestone, r.cause, r.owner])).toEqual(["M1", "M2", "M3", "M4", "M5"].map((m) => [m, "unproven", "rowan"]));
    expect(first.lines.filter((l) => l.startsWith("Vision follow-up M"))).toHaveLength(5);
    expect(api.visionCheckpoints.run("handoff", { kind: "worker", project: "arcadia", task: "M1" }).lines.join(" ")).not.toContain("unproven");
    api.visionCheckpoints.acknowledge(first.occurrences);
    expect(handoff()).toMatchObject({ changed: [], occurrences: [] });

    // Partial proof briefs its own milestone again, and only that one.
    const prove = (id: string) => {
      rec(api, `reach-${id}`, { kind: "evidence", intention: id, stage: "reachable", ref: "http://127.0.0.1/#/focus", sourceRevision: FLOW.fingerprint }, rowanAgent);
      rec(api, `use-${id}-seen`, { kind: "evidence", intention: id, stage: "in-use", ref: "the operator's focus period", sourceRevision: FLOW.fingerprint }, rowanAgent);
    };
    prove("F10");
    expect(next("F10")).toEqual({ kind: "proof", stage: "verified-in-use", owner: "operator" });
    expect(handoff().changed.map((r) => r.milestone)).toEqual(["M5"]);
    const recognize = (id: string) => {
      rec(api, `confirm-${id}`, { kind: "confirm", intention: id, observation: `use-${id}-seen` });
      rec(api, `recognize-${id}`, { kind: "recognized", intention: id, ref: "It helped.", sourceRevision: FLOW.fingerprint });
    };
    recognize("F10");
    expect(next("F10")).toEqual({ kind: "none" });
    expect(handoff().open.map((r) => r.milestone)).toContain("M5"); // F11 is still unproven
    prove("F11");
    recognize("F11");
    expect(handoff().open.map((r) => r.milestone)).toEqual(["M1", "M2", "M3", "M4"]);

    // Losing the source proves nothing; a deferral takes the reminder's place.
    source = { ...recovery(), status: "incomplete", intentions: [] } as unknown as VisionRecovery;
    expect(handoff().open.filter((r) => r.cause === "unproven")).toHaveLength(4);
    const partial = recovery();
    source = { ...partial, status: "incomplete", intentions: partial.intentions.filter((i) => i.id !== "F01") };
    expect(handoff().changed.filter((r) => r.cause === "unproven")).toEqual([]);
    source = recovery();
    for (const id of MILESTONE_MAP.M4) rec(api, `defer-${id}-later`, { kind: "deferral", intention: id, reason: "After launch.", wake: { kind: "date", on: "2027-02-01" } }, rowanAgent);
    expect(handoff().open.map((r) => r.milestone)).toEqual(["M1", "M2", "M3"]);
    expect(api.listCards()).toEqual([]);
  });
});

describe("Did this help?", () => {
  function seen() {
    const s = setUp();
    const api = new LoopApi(s.stateDir, {}, () => new Date(Date.UTC(2026, 11, 19, 10, tick++)), recovery);
    plan(s.store, [proofTask("yes"), task("M5", "M5 · F10 F11", { status: "done", mergedAt: "2026-12-18T15:00:00.000Z" })]);
    const evidence = (id: string, stage: "reachable" | "in-use" | "regression", suffix = "first") =>
      rec(api, `${stage}-${id}-${suffix}`, { kind: "evidence", intention: id, stage, ref: `Observed ${suffix}`, sourceRevision: FLOW.fingerprint }, rowanAgent);
    for (const id of MILESTONE_MAP.M5) { evidence(id, "reachable"); evidence(id, "in-use"); }
    const of = (id: string) => api.visionTrace(recovery()).intentions.find((i) => i.id === id)!;
    const milestones = () => { const e = api.visionCheckpoints.milestoneEvidence("arcadia"); return e.status === "verified" ? e.achievements.map((a) => a.milestone) : []; };
    const followUps = () => api.visionCheckpoints.run("handoff", { kind: "coordinator" }).open.filter((r) => r.milestone).map((r) => [r.milestone, r.cause]);
    const answer = (requestId: string, answer: "helped" | "did-not-help" | "skipped", observations = ["in-use-F10-first", "in-use-F11-first"], by: Parameters<typeof rec>[3] = operator) =>
      rec(api, requestId, { kind: "answer", milestone: "M5", answer, observations }, by);
    return { ...s, api, evidence, of, milestones, followUps, answer };
  }

  it("counts only a yes, records no and skip as they are, and lets the operator change it", () => {
    const { api, of, milestones, followUps, answer } = seen();
    expect(of("F10").next).toEqual({ kind: "proof", stage: "verified-in-use", owner: "operator" });
    expect(followUps()).toEqual([["M5", "unproven"]]);

    answer("answer-skip", "skipped");
    expect(of("F10")).toMatchObject({ next: { owner: "rowan", answer: "skipped" }, wins: [], observation: { answer: { answer: "skipped" } } });
    expect([milestones(), followUps()]).toEqual([["M0"], [["M5", "unproven"]]]);

    answer("answer-no-1", "did-not-help");
    expect(of("F11")).toMatchObject({ next: { owner: "rowan", answer: "did-not-help" }, wins: [], stages: { "verified-in-use": null, recognized: null } });
    expect([milestones(), followUps()]).toEqual([["M0"], [["M5", "did-not-help"]]]);

    expect(answer("answer-yes", "helped").replayed).toBe(false);
    expect(answer("answer-yes", "helped").replayed).toBe(true);
    expect(of("F10")).toMatchObject({ next: { kind: "none" }, stage: "recognized" });
    expect([milestones(), followUps()]).toEqual([["M5", "M0"], []]);

    // A mistaken yes can be taken back.
    answer("answer-no-2", "did-not-help");
    expect([milestones(), of("F10").wins]).toEqual([["M0"], []]);
    expect(api.listCards()).toEqual([]);
  });

  it("belongs to the operator, covers only what was shown, and asks again only when something new is seen", () => {
    const { evidence, of, answer, bytes, ledgerFile } = seen();
    const before = bytes(ledgerFile);
    expect(refusal(() => answer("agent-answer", "helped", undefined, rowanAgent)).code).toBe("not-operator");
    expect(refusal(() => answer("wrong-evidence", "helped", ["reachable-F10-first"])).code).toBe("invalid");
    expect(refusal(() => answer("no-evidence", "helped", [])).code).toBe("invalid");
    expect(bytes(ledgerFile)).toBe(before);

    answer("answer-f10", "helped", ["in-use-F10-first"]);
    expect(of("F10").next).toEqual({ kind: "none" });
    expect(of("F11").next).toMatchObject({ owner: "operator" });
    evidence("F10", "in-use", "second");
    expect(of("F10").next).toEqual({ kind: "none" }); // already recognized, so not asked again

    answer("answer-f11-no", "did-not-help", ["in-use-F11-first"]);
    evidence("F11", "in-use", "second");
    expect(of("F11").next).toEqual({ kind: "proof", stage: "verified-in-use", owner: "operator" });
    expect(refusal(() => answer("answer-old", "helped", ["in-use-F11-first"])).code).toBe("stale");

    evidence("F10", "regression", "broke");
    expect(of("F10")).toMatchObject({ observation: null, regression: { ref: "Observed broke" }, stages: { recognized: null } });
    expect(refusal(() => answer("answer-broken", "helped", ["in-use-F10-second"])).code).toBe("stale");

    // Seen working again: the regression stays open until the operator says yes.
    evidence("F10", "in-use", "fixed");
    expect(of("F10")).toMatchObject({ regression: { ref: "Observed broke" }, next: { kind: "proof", owner: "operator" } });
    answer("answer-fixed", "helped", ["in-use-F10-fixed"]);
    expect(of("F10")).toMatchObject({ regression: null, next: { kind: "none" }, stage: "recognized" });
  });

  it("lets a later no withdraw a yes after newer observations, and keeps a win dated before a regression", () => {
    const { api, evidence, of, milestones, followUps, answer } = seen();
    answer("yes-first", "helped");
    for (const id of MILESTONE_MAP.M5) evidence(id, "in-use", "second");
    expect(of("F10")).toMatchObject({ next: { kind: "none" }, observation: { answer: { answer: "helped", current: false } } });
    answer("no-later", "did-not-help", ["in-use-F10-second", "in-use-F11-second"]);
    expect(of("F10")).toMatchObject({ wins: [], next: { owner: "rowan", answer: "did-not-help" } });
    expect([milestones(), followUps()]).toEqual([["M0"], [["M5", "did-not-help"]]]);

    // The terminal's recognition is the operator's word too: the latest one stands, either way.
    rec(api, "terminal-yes", { kind: "recognized", intention: "F10", ref: "msg:yes", sourceRevision: FLOW.fingerprint });
    expect(of("F10")).toMatchObject({ stages: { recognized: { requestId: "terminal-yes" } }, observation: { answer: null } });
    answer("no-again", "did-not-help", ["in-use-F10-second"]);
    expect(of("F10")).toMatchObject({ wins: [], stages: { recognized: null }, next: { answer: "did-not-help" } });

    answer("yes-again", "helped", ["in-use-F10-second"]);
    evidence("F10", "regression", "broke");
    evidence("F10", "in-use", "third");
    answer("no-after-fix", "did-not-help", ["in-use-F10-third"]);
    expect(of("F10")).toMatchObject({ wins: [{ stage: "verified-in-use" }, { stage: "recognized" }], stages: { recognized: null }, regression: { ref: "Observed broke" } });
  });

  it("treats the same observation recorded twice as nothing new, and never leaves a regression without a next step", () => {
    const { api, store, evidence, of, answer } = seen();
    answer("no-for-f11", "did-not-help", ["in-use-F11-first"]);
    rec(api, "in-use-F11-copy", { kind: "evidence", intention: "F11", stage: "in-use", ref: "Observed first", sourceRevision: FLOW.fingerprint }, rowanAgent);
    expect(of("F11").next).toMatchObject({ owner: "rowan", answer: "did-not-help" });
    evidence("F11", "in-use", "second");
    expect(of("F11")).toMatchObject({ next: { owner: "operator" }, observation: { answer: { answer: "did-not-help", current: false } } });

    // An older observation recorded again doesn't hide the question about the newer one.
    rec(api, "in-use-F11-recopy", { kind: "evidence", intention: "F11", stage: "in-use", ref: "Observed first", sourceRevision: FLOW.fingerprint }, rowanAgent);
    expect(of("F11").next).toMatchObject({ owner: "operator" });
    // A skip is no answer: the question rests, and the earlier no still stands.
    answer("skip-f11", "skipped", ["in-use-F11-recopy"]);
    expect(of("F11")).toMatchObject({ next: { owner: "rowan", answer: "did-not-help" }, observation: { answer: { requestId: "no-for-f11", current: true } } });

    // A page left open on an older source can't undo what was answered about the newer one.
    rec(api, "in-use-F11-newer", { kind: "evidence", intention: "F11", stage: "in-use", ref: "Newer source", sourceRevision: "next-revision" }, rowanAgent);
    answer("yes-newer", "helped", ["in-use-F11-newer"]);
    expect(refusal(() => answer("late-no-old", "did-not-help", ["in-use-F11-recopy"])).code).toBe("stale");

    store.updateProject("arcadia", (p) => { p.tasks[1].status = "backlog"; p.plans.forEach((x) => { x.status = "draft"; }); });
    evidence("F10", "regression", "broke");
    evidence("F10", "in-use", "fixed");
    expect(of("F10")).toMatchObject({ regression: { ref: "Observed broke" }, next: { kind: "gap", owner: "rowan" } });
  });
});

describe("done but not landed", () => {
  it("stays open when a done step has no merge on record, such as the operator's own step", () => {
    const { store, api } = setUp();
    plan(store, [task("t_own", "Deliver F10", { status: "done" }), task("t_landed", "Deliver F11", { status: "done", mergedAt: "2026-12-18T15:00:00.000Z" })]);
    const next = (id: string) => api.visionTrace(recovery()).intentions.find((i) => i.id === id)!.next;
    expect(next("F10")).toEqual({ kind: "proof", stage: "built", owner: "rowan" });
    expect(next("F11")).toEqual({ kind: "proof", stage: "reachable", owner: "rowan" });
    rec(api, "built-f10", { kind: "evidence", intention: "F10", stage: "built", ref: "operator's record", sourceRevision: FLOW.fingerprint }, rowanAgent);
    expect(next("F10")).toMatchObject({ kind: "proof", stage: "reachable" });
  });
});

describe("vision trace: F01–F14", () => {
  it("resolves every F ID to milestone, rationale, owner, next step or deferral, source revision, last review and proof from one source, and reading writes nothing", () => {
    const { api, store, ledgerFile, bytes, stateDir } = setUp();
    plan(store, [
      task("t_m1", "M1 focus guard (F01, F02, F05)", { status: "done", mergedAt: "2026-12-17T15:00:00.000Z", attempts: [{ id: "a1", persona: "ellis", workerId: null, startedAt: "x", endedAt: "y", outcome: "done", summary: null, links: ["https://github.com/pmark/arcadia/pull/9001"], report: { decisions: ["Use the Focus Board timer."] } }] }),
      task("t_m2", "M2 · I can walk away · F07 F08 F12", { acceptance: ["F07 and F08 return to the thread"], persona: "nadia" }),
      // A mapping step names every ID in its criteria: a reference, never the owner or the next step.
      task("t_map", "M0.2 · Link intentions", { acceptance: ["Map M2 F07/F08/F12 and M5 F10/F11"], persona: "rowan" }),
      ...["F06", "F09", "F13", "F03", "F04", "F14", "F10"].map((id) => task(`t_${id}`, `Step for ${id}`))
    ]);
    rec(api, "defer-f11-1", { kind: "deferral", intention: "F11", reason: "Needs M4 first.", wake: { kind: "after-intention", intention: "F03" } }, rowanAgent);
    rec(api, "review-m1-1", { kind: "review", intentions: ["F01", "F02"] }, rowanAgent);
    rec(api, "reach-f01-1", { kind: "evidence", intention: "F01", stage: "reachable", ref: "http://127.0.0.1:5173/focus", sourceRevision: FLOW.fingerprint }, rowanAgent);

    const ledgerBefore = bytes(ledgerFile);
    const projectBefore = bytes(path.join(stateDir, "projects", "arcadia.json"));
    const view = api.visionTrace(recovery());
    expect(api.visionTrace(recovery())).toEqual(view);
    expect(bytes(ledgerFile)).toBe(ledgerBefore);
    expect(bytes(path.join(stateDir, "projects", "arcadia.json"))).toBe(projectBefore);
    expect(view.authority).toEqual({ createsWork: false, changesPriorities: false });

    expect(view.intentions.map((it) => it.id)).toEqual(Object.values(MILESTONE_MAP).flat().sort());
    for (const it of view.intentions) {
      expect(it.milestone).toBe(it.expectedMilestone);
      expect(it.rationale.recommendation).toContain(it.id);
      expect(it.source.revision).toBe(FLOW.fingerprint);
      expect(it.owner).toBeTruthy();
      expect(["step", "deferred", "proof"]).toContain(it.next.kind);
    }
    const f01 = view.intentions.find((it) => it.id === "F01")!;
    expect(f01).toMatchObject({ milestone: "M1", rationale: { promise: "Promise of M1." }, stage: "reachable", lastReview: { by: "claude" }, next: { kind: "proof", stage: "verified-in-use", owner: "rowan" } });
    expect(view.intentions.find((it) => it.id === "F02")!.next).toEqual({ kind: "proof", stage: "reachable", owner: "rowan" });
    expect(f01.steps[0]).toMatchObject({ task: "t_m1", decisions: ["Use the Focus Board timer."] });
    expect(f01.proof).toEqual(["https://github.com/pmark/arcadia/pull/9001", "http://127.0.0.1:5173/focus"]);
    expect(view.intentions.find((it) => it.id === "F08")).toMatchObject({ owner: "nadia", next: { kind: "step", task: "t_m2", persona: "nadia" } });
    expect(view.intentions.find((it) => it.id === "F07")!.steps.map((x) => [x.task, x.role])).toEqual([["t_m2", "delivers"], ["t_map", "references"]]);
    expect(view.intentions.find((it) => it.id === "F11")).toMatchObject({ owner: "rowan", next: { kind: "deferred", reason: "Needs M4 first.", wake: { kind: "after-intention", intention: "F03" }, due: false } });
    expect(view.problems).toEqual([]);
  });

  it("exposes missing links, milestone drift, stale evidence and invalid or due triggers, with Rowan owning gaps, and invents no delivery", () => {
    const { api, store, ledgerFile, bytes } = setUp();
    const merged = { status: "done" as const, mergedAt: "2026-12-17T15:00:00.000Z" };
    plan(store, [
      task("t_f01", "F01 guard"), task("t_f99", "Cites F99, which is not an intention"),
      // Done and merged, but neither delivers F02 or F14: a range and a criterion mention are not delivery.
      task("t_m01", "M0.1 · Recover all 14 intentions", { ...merged, acceptance: ["F01–F14 recovered", "F02 is quoted verbatim"] })
    ]);
    // Built evidence without a done step is not delivery.
    rec(api, "built-f02-1", { kind: "evidence", intention: "F02", stage: "built", ref: "https://github.com/pmark/arcadia/pull/1", sourceRevision: FLOW.fingerprint }, rowanAgent);
    rec(api, "reach-f05-1", { kind: "evidence", intention: "F05", stage: "reachable", ref: "http://127.0.0.1/old", sourceRevision: "rev-old" }, rowanAgent);
    rec(api, "defer-f07-1", { kind: "deferral", intention: "F07", reason: "Waits on a step that was removed.", wake: { kind: "after-step", task: "t_gone" } }, rowanAgent);
    rec(api, "defer-f08-1", { kind: "deferral", intention: "F08", reason: "After the holidays.", wake: { kind: "date", on: "2026-12-01" } }, rowanAgent);

    const before = bytes(ledgerFile);
    expect(refusal(() => rec(api, "defer-f09-1", { kind: "deferral", intention: "F09", reason: "Someday.", wake: { kind: "when-ready" } as never }, rowanAgent)).code).toBe("invalid");
    expect(refusal(() => rec(api, "defer-f09-2", { kind: "deferral", intention: "F09", reason: "Bad day.", wake: { kind: "date", on: "next tuesday" } }, rowanAgent)).code).toBe("invalid");
    expect(bytes(ledgerFile)).toBe(before);

    const view = api.visionTrace(recovery({ milestoneOf: { F06: "M2" } }));
    const codes = (code: string) => view.problems.filter((p) => p.code === code).map((p) => [p.ref, p.owner]);
    expect(codes("missing-link")).toEqual(expect.arrayContaining([["F02", "rowan"], ["F14", "rowan"]]));
    expect(view.intentions.find((it) => it.id === "F14")!.steps).toEqual([]);
    expect(codes("missing-link").map(([ref]) => ref)).not.toContain("F07");
    expect(codes("milestone-mismatch")).toEqual([["F06", "rowan"]]);
    expect(codes("unknown-intention")).toEqual([["F99", "rowan"]]);
    expect(codes("stale-evidence")).toEqual([["F05", "rowan"]]);
    expect(codes("invalid-trigger")).toEqual([["F07", "rowan"]]);
    expect(codes("deferral-due")).toEqual([["F08", "rowan"]]);
    const f02 = view.intentions.find((it) => it.id === "F02")!;
    expect(f02.stages.built).toBeNull();
    expect(f02.stage).toBe("captured");
    expect(f02.steps.map((x) => [x.task, x.role])).toEqual([["t_m01", "references"]]);
    expect(f02.next).toEqual({ kind: "gap", owner: "rowan" });
    const f05 = view.intentions.find((it) => it.id === "F05")!;
    expect(f05.stages.reachable).toBeNull();
    expect(f05.stale).toHaveLength(1);
  });

  it("preserves links when an intention is merged, replaced, rejected or retired", () => {
    const { api, store } = setUp();
    plan(store, [task("t_f03", "F03 attention"), task("t_f04", "F04 attention"), task("t_f13", "F13 time"), task("t_f14", "F14 choose")]);
    expect(refusal(() => rec(api, "merge-f04-0", { kind: "disposition", intention: "F04", disposition: "merged", into: "F03", reason: "Same promise." }, rowanAgent)).code).toBe("not-operator");
    rec(api, "merge-f04-1", { kind: "disposition", intention: "F04", disposition: "merged", into: "F03", reason: "Same promise." });
    rec(api, "replace-f13-1", { kind: "disposition", intention: "F13", disposition: "replaced", into: "F06", reason: "Superseded." });
    rec(api, "reject-f14-1", { kind: "disposition", intention: "F14", disposition: "rejected", reason: "Not wanted." });
    rec(api, "retire-f10-1", { kind: "disposition", intention: "F10", disposition: "retired", reason: "Done elsewhere." });
    const view = api.visionTrace(recovery());
    const byId = (id: string) => view.intentions.find((it) => it.id === id)!;
    expect(byId("F04")).toMatchObject({ next: { kind: "disposed", disposition: "merged", into: "F03" }, steps: [{ task: "t_f04" }] });
    expect(byId("F03").absorbed).toEqual(["F04"]);
    expect(byId("F06").absorbed).toEqual(["F13"]);
    expect(byId("F13").steps.map((s) => s.task)).toEqual(["t_f13"]);
    expect(byId("F14")).toMatchObject({ disposition: { disposition: "rejected", reason: "Not wanted." }, steps: [{ task: "t_f14" }] });
    expect(byId("F10").disposition?.disposition).toBe("retired");
    expect(view.problems.filter((p) => ["F04", "F13", "F14", "F10"].includes(p.ref))).toEqual([]);
  });
});

describe("vision trace: stages from captured to recognized", () => {
  it("needs a confirmed observation and the operator's own recognition, keeps the dated win after a regression, and reopens with an owner", () => {
    const { api, store, ledgerFile, bytes } = setUp();
    plan(store, [task("t_f12", "F12 return", { status: "done", mergedAt: "2026-12-17T16:00:00.000Z", attempts: [{ id: "a", persona: "ellis", workerId: null, startedAt: "x", endedAt: "y", outcome: "done", summary: null, links: ["https://github.com/pmark/arcadia/pull/77"] }] })]);
    const stage = () => api.visionTrace(recovery()).intentions.find((it) => it.id === "F12")!;
    expect(stage()).toMatchObject({ stage: "built", stages: { captured: { ref: `${FLOW.requestId}#15` }, planned: { ref: "t_f12" }, built: { ref: "https://github.com/pmark/arcadia/pull/77" } } });

    rec(api, "reach-f12-1", { kind: "evidence", intention: "F12", stage: "reachable", ref: "http://127.0.0.1:5173/return", sourceRevision: FLOW.fingerprint }, rowanAgent);
    expect(stage().stage).toBe("reachable");

    // A code change can't show use; an agent's observation alone isn't verified; an agent can't confirm or recognize.
    const before = bytes(ledgerFile);
    expect(refusal(() => rec(api, "use-f12-0", { kind: "evidence", intention: "F12", stage: "in-use", ref: "https://github.com/pmark/arcadia/pull/77", sourceRevision: FLOW.fingerprint }, rowanAgent)).code).toBe("code-is-not-use");
    expect(bytes(ledgerFile)).toBe(before);
    rec(api, "use-f12-1", { kind: "evidence", intention: "F12", stage: "in-use", ref: "observation:return-after-lunch", sourceRevision: FLOW.fingerprint }, rowanAgent);
    expect(stage().stage).toBe("reachable");
    expect(stage().stages["verified-in-use"]).toBeNull();
    expect(refusal(() => rec(api, "confirm-f12-0", { kind: "confirm", intention: "F12", observation: "use-f12-1" }, rowanAgent)).code).toBe("not-operator");
    expect(refusal(() => rec(api, "recog-f12-0", { kind: "recognized", intention: "F12", ref: "msg:m_1", sourceRevision: FLOW.fingerprint }, rowanAgent)).code).toBe("not-operator");
    expect(refusal(() => rec(api, "recog-f12-x", { kind: "recognized", intention: "F12", ref: "0123456789abcdef0123456789abcdef01234567", sourceRevision: FLOW.fingerprint })).code).toBe("code-is-not-use");

    rec(api, "confirm-f12-1", { kind: "confirm", intention: "F12", observation: "use-f12-1" });
    expect(stage().stage).toBe("verified-in-use");
    rec(api, "recog-f12-1", { kind: "recognized", intention: "F12", ref: "msg:m_42", sourceRevision: FLOW.fingerprint });
    const won = stage();
    expect(won.stage).toBe("recognized");
    expect(won.wins.map((w) => [w.stage, w.ref])).toEqual([["verified-in-use", "observation:return-after-lunch"], ["recognized", "msg:m_42"]]);
    const winAt = won.wins[0].at;

    rec(api, "regress-f12-1", { kind: "evidence", intention: "F12", stage: "regression", ref: "check:return-replay-failed", sourceRevision: FLOW.fingerprint }, rowanAgent);
    const regressed = api.visionTrace(recovery());
    const f12 = regressed.intentions.find((it) => it.id === "F12")!;
    expect(f12.stage).toBe("reachable");
    expect(f12.stages["verified-in-use"]).toBeNull();
    expect(f12.stages.recognized).toBeNull();
    expect(f12.wins.map((w) => [w.stage, w.ref, w.at])).toEqual([["verified-in-use", "observation:return-after-lunch", winAt], ["recognized", "msg:m_42", won.wins[1].at]]);
    expect(f12.regression).toMatchObject({ ref: "check:return-replay-failed", owner: "rowan" });
    expect(f12.next).toEqual({ kind: "gap", owner: "rowan" });
    expect(regressed.problems.filter((p) => p.code === "regression-open")).toEqual([expect.objectContaining({ ref: "F12", owner: "rowan" })]);

    // A newer confirmed observation closes the regression; the history stays.
    rec(api, "use-f12-2", { kind: "evidence", intention: "F12", stage: "in-use", ref: "observation:return-next-day", sourceRevision: FLOW.fingerprint }, rowanAgent);
    rec(api, "confirm-f12-2", { kind: "confirm", intention: "F12", observation: "use-f12-2" });
    const recovered = stage();
    expect(recovered.regression).toBeNull();
    expect(recovered.stage).toBe("verified-in-use");
    expect(recovered.wins).toHaveLength(3);

    // A regression checked against an older source revision still reopens the intention (and is flagged stale).
    rec(api, "regress-f12-2", { kind: "evidence", intention: "F12", stage: "regression", ref: "check:old-replay-failed", sourceRevision: "rev-old" }, rowanAgent);
    const reopened = api.visionTrace(recovery());
    expect(reopened.intentions.find((it) => it.id === "F12")!.regression).toMatchObject({ ref: "check:old-replay-failed", owner: "rowan" });
    expect(reopened.problems.map((p) => p.code)).toEqual(expect.arrayContaining(["regression-open", "stale-evidence"]));
    expect(reopened.intentions.find((it) => it.id === "F12")!.wins).toHaveLength(3);
  });
});

describe("portfolio aspirations and the suggested synthesis", () => {
  function portfolioSetUp() {
    const env = setUp(["arcadia", "number-trek", "clinic", "garden"]);
    const { api } = env;
    for (const slug of ["arcadia", "number-trek", "clinic", "garden"]) api.drafts.setConsent(slug, "operator", "on", "cli");
    api.visions.declare({ kind: "project", slug: "arcadia" }, { requestId: "arcadia-vision-1", text: "Calm builders keep momentum without interruptions.", by: operator, shareable: true });
    api.visions.declare({ kind: "project", slug: "number-trek" }, { requestId: "trek-vision-1", text: "Children keep momentum in maths adventures.", by: operator, shareable: true });
    api.visions.declare({ kind: "project", slug: "clinic" }, { requestId: "clinic-vision-1", text: "Therapists see clients, paperwork never interrupts.", by: operator, shareable: true });
    api.visions.declare({ kind: "project", slug: "garden" }, { requestId: "garden-vision-1", text: "A quiet garden journal with momentum.", by: operator, shareable: true });
    api.visions.declare({ kind: "portfolio" }, { requestId: "portfolio-vision-1", text: "Sustainable, calm work across everything I build.", by: operator, cites: ["arcadia", "number-trek"] });
    rec(api, "asp-flow-1", { kind: "aspiration", aspiration: "protect-flow", text: "Protect deep focus" });
    rec(api, "asp-revenue-1", { kind: "aspiration", aspiration: "earn-a-living", text: "Earn a sustainable living" });
    rec(api, "asp-health-1", { kind: "aspiration", aspiration: "stay-healthy", text: "Keep a healthy pace" });
    rec(api, "link-arcadia-flow", { kind: "link", project: "arcadia", aspiration: "protect-flow", milestone: "M1", evidence: "F01 verified in use", stance: "advances" });
    rec(api, "link-trek-flow", { kind: "link", project: "number-trek", aspiration: "protect-flow", milestone: "Level 3", evidence: "session-length chart", stance: "advances" });
    rec(api, "link-clinic-flow", { kind: "link", project: "clinic", aspiration: "protect-flow", milestone: "Intake v2", evidence: "after-hours pings", stance: "strains" });
    rec(api, "link-clinic-earn", { kind: "link", project: "clinic", aspiration: "earn-a-living", milestone: "Billing", evidence: "first invoice", stance: "advances" });
    rec(api, "solo-garden", { kind: "standalone", project: "garden", standalone: true, reason: "A personal hobby; keep it apart." });
    return env;
  }

  it("refreshes shared goals, changed evidence and one conflict, preserves overrides and drops removed or revoked projects", async () => {
    const { api, store, stateDir, bytes } = portfolioSetUp();
    const source = createVisionSource(api);
    const check = () => api.visionCheckpoints.run("planning");
    const theme = api.visionSynthesis().suggested.find((s) => s.text.startsWith("arcadia, number-trek each advance"))!;
    rec(api, "edit-before-refresh", { kind: "choice", suggestion: theme.id, choice: "edit", text: "Keep our focus on calm work." });
    expect(check().open.filter((r) => r.cause === "portfolio-divergence").map((r) => r.project)).toEqual(["clinic"]);
    api.visions.revise({ kind: "project", slug: "number-trek" }, { requestId: "trek-changed", baseRevision: 1, text: "Shorter play sessions, with timers.", by: operator });
    expect(check().changed).toEqual(expect.arrayContaining([expect.objectContaining({ project: "number-trek", cause: "portfolio-link" })]));
    let board = await source.vision!();
    expect(board.synthesis.heldChoices).toContainEqual(expect.objectContaining({ suggestion: theme.id, text: "Keep our focus on calm work." }));
    expect(board.synthesis.suggested.some((s) => s.text.includes("the Project vision changed"))).toBe(true);

    rec(api, "trek-conflict-proof", { kind: "link", project: "number-trek", aspiration: "protect-flow", milestone: "Level 3", evidence: "Observed forced resets interrupt sessions", stance: "strains" });
    const changed = check().changed.filter((r) => r.project === "number-trek");
    expect(changed).toEqual([expect.objectContaining({ cause: "portfolio-divergence", owner: "rowan" })]);
    expect(check().changed).toEqual([]);
    expect(api.visionCheckpoints.judgmentLines().join(" ")).toContain('strain "Protect deep focus"');
    board = await source.vision!();
    expect(board.synthesis.suggested.some((s) => s.kind === "tension" && s.citations.some((c) => c.evidence === "Observed forced resets interrupt sessions"))).toBe(true);
    expect(board.synthesis.observed.some((l) => l.requestId === "link-trek-flow")).toBe(false);
    expect((await source.vision!("garden")).followUps).toEqual([]);

    // Removing a Project and revoking consent suppresses even an unread briefing before another checkpoint.
    rmSync(path.join(stateDir, "projects", "number-trek.json"));
    api.drafts.setConsent("clinic", "operator", "off", "cli");
    board = await source.vision!();
    expect(JSON.stringify(board)).not.toMatch(/number-trek|clinic|first invoice|forced resets|Keep our focus on calm work\./);
    expect(check().open.some((r) => r.project === "number-trek" || r.project === "clinic")).toBe(false);
    expect(api.visionCheckpoints.judgmentLines()).toEqual([]);
    expect(bytes(path.join(stateDir, "visions", "follow-ups.json"))).not.toMatch(/first invoice|forced resets|calm work/);

    plan(store, [task("task_test", "Deliver F01")]);
    rec(api, "local-milestone-link", { kind: "link", project: "arcadia", aspiration: "protect-flow", milestone: "task_test", evidence: "Local proof", stance: "advances" });
    expect(check().open.some((r) => r.cause === "portfolio-link")).toBe(false);
    store.updateProject("arcadia", (p) => { p.tasks.find((t) => t.id === "task_test")!.withdrawn = true; }, checkpointTime());
    expect(check().changed).toContainEqual(expect.objectContaining({ project: "arcadia", cause: "portfolio-link" }));
    expect((await source.vision!()).synthesis.observed.find((l) => l.milestone === "task_test")).toMatchObject({ stale: true, staleReason: "the local milestone link is missing" });
  });

  it("links many Projects to many aspirations, traces each to milestone, evidence and source revision, and shows gaps and stand-alone Projects without touching their own goals", () => {
    const { api, stateDir, bytes } = portfolioSetUp();
    const visionFiles = ["arcadia", "number-trek", "clinic", "garden"].map((s) => path.join(stateDir, "visions", "projects", `${s}.json`));
    const before = visionFiles.map(bytes);
    const trace = api.portfolioTrace();
    const flow = trace.aspirations.find((a) => a.id === "protect-flow")!;
    expect(flow.contributions.map((c) => [c.project, c.milestone, c.evidence, c.stance, c.sourceRevision, c.stale])).toEqual([
      ["arcadia", "M1", "F01 verified in use", "advances", "arcadia@1", false],
      ["number-trek", "Level 3", "session-length chart", "advances", "number-trek@1", false],
      ["clinic", "Intake v2", "after-hours pings", "strains", "clinic@1", false]
    ]);
    expect(trace.aspirations.find((a) => a.id === "stay-healthy")).toMatchObject({ noContribution: true, contributions: [] });
    expect(trace.projects.find((p) => p.project === "clinic")?.aspirations).toEqual(["protect-flow", "earn-a-living"]);
    expect(trace.projects.find((p) => p.project === "garden")).toMatchObject({ standalone: { reason: "A personal hobby; keep it apart." }, aspirations: [], ownVision: { text: "A quiet garden journal with momentum." } });
    expect(visionFiles.map(bytes)).toEqual(before);

    // A link needs a shareable vision: one never shared is refused.
    api.visions.revise({ kind: "project", slug: "garden" }, { requestId: "garden-vision-2", baseRevision: 1, by: operator, shareable: false });
    expect(refusal(() => rec(api, "link-garden-flow", { kind: "link", project: "garden", aspiration: "protect-flow", milestone: "x", evidence: "y", stance: "advances" })).code).toBe("not-shareable");
    expect(refusal(() => rec(api, "link-trek-health", { kind: "link", project: "number-trek", aspiration: "stay-healthy", milestone: "x", evidence: "y", stance: "advances" }, rowanAgent)).code).toBe("not-operator");
    // A Project vision revised after linking marks the link stale.
    api.visions.revise({ kind: "project", slug: "number-trek" }, { requestId: "trek-vision-2", baseRevision: 1, text: "Children love maths.", by: operator });
    expect(api.portfolioTrace().aspirations[0].contributions.find((c) => c.project === "number-trek")).toMatchObject({ sourceRevision: "number-trek@1", currentRevision: "number-trek@2", stale: true });
  });

  it("derives cited themes, tensions, conflicts, opportunities and uncertainty, kept apart from declarations and observations", () => {
    const { api } = portfolioSetUp();
    rec(api, "link-trek-flow-2", { kind: "link", project: "number-trek", aspiration: "protect-flow", milestone: "Level 4", evidence: "kids rushed by timers", stance: "strains" });
    const s = api.visionSynthesis();
    expect(api.visionSynthesis()).toEqual(s);
    const by = (kind: string) => s.suggested.filter((x) => x.kind === kind);
    expect(by("theme").map((x) => x.text)).toEqual(expect.arrayContaining([
      'arcadia, number-trek each advance "Protect deep focus".',
      '"momentum" appears in the visions of arcadia, number-trek; inferred from shared words, not a link.'
    ]));
    // Garden stands alone: none of its words are drawn into a shared theme.
    expect(JSON.stringify(s.suggested)).not.toContain("garden");
    expect(by("tension").map((x) => x.text)).toEqual(['clinic strain "Protect deep focus" while arcadia advance it.']);
    expect(by("uncertainty").map((x) => x.text)).toEqual(['Sources conflict on whether number-trek advances or strains "Protect deep focus".']);
    expect(by("uncertainty")[0].citations.map((c) => c.evidence)).toEqual(["session-length chart", "kids rushed by timers"]);
    expect(by("opportunity").map((x) => x.text)).toEqual(['No Project contributes to "Keep a healthy pace" yet.']);
    for (const x of s.suggested) {
      expect(x).toMatchObject({ inferred: true, status: "suggested", choice: null });
      expect(x.citations.length).toBeGreaterThan(0);
    }
    expect(by("theme")[0].citations[0]).toMatchObject({ project: "arcadia", revision: "arcadia@1", aspiration: "protect-flow", milestone: "M1", evidence: "F01 verified in use" });
    expect(s.declared).toEqual({ portfolioVision: "Sustainable, calm work across everything I build.", aspirations: [
      { id: "protect-flow", text: "Protect deep focus" }, { id: "earn-a-living", text: "Earn a sustainable living" }, { id: "stay-healthy", text: "Keep a healthy pace" }
    ] });
    expect(s.observed.map((o) => o.requestId)).toContain("link-clinic-flow");
    expect(s.authority).toEqual({ changesGoals: false, changesPermissions: false, changesPriorities: false });
  });

  it("changes a suggestion only by the operator's explicit choice: reject, replay, override, and suppress revoked access", () => {
    const { api, stateDir, ledgerFile, bytes } = portfolioSetUp();
    const governed = () => [path.join(stateDir, "visions", "portfolio.json"), ...["arcadia", "number-trek", "clinic"].flatMap((s) => [path.join(stateDir, "visions", "projects", `${s}.json`), path.join(stateDir, "projects", `${s}.json`)])].map(bytes);
    const before = governed();
    const s0 = api.visionSynthesis();
    const theme = s0.suggested.find((x) => x.text.startsWith("arcadia, number-trek each advance"))!;
    const tension = s0.suggested.find((x) => x.kind === "tension")!;
    const opportunity = s0.suggested.find((x) => x.kind === "opportunity")!;

    // Agents can't choose; an unknown suggestion is refused; nothing is written.
    const ledgerBefore = bytes(ledgerFile);
    expect(refusal(() => rec(api, "choose-agent-1", { kind: "choice", suggestion: theme.id, choice: "adopt" }, rowanAgent)).code).toBe("not-operator");
    expect(refusal(() => rec(api, "choose-ghost-1", { kind: "choice", suggestion: "sug_nope", choice: "adopt" })).code).toBe("invalid");
    expect(bytes(ledgerFile)).toBe(ledgerBefore);
    expect(api.visionSynthesis()).toEqual(s0);

    // A rejected suggestion stays rejected; replaying the same choice writes nothing new.
    const receipt = rec(api, "dismiss-tension-1", { kind: "choice", suggestion: tension.id, choice: "dismiss" });
    expect(receipt.writes).toEqual({ ledger: true, visions: false, plans: false, tasks: false, priorities: false, permissions: false });
    const afterDismiss = bytes(ledgerFile);
    expect(rec(api, "dismiss-tension-1", { kind: "choice", suggestion: tension.id, choice: "dismiss" }).replayed).toBe(true);
    expect(bytes(ledgerFile)).toBe(afterDismiss);
    expect(refusal(() => rec(api, "dismiss-tension-1", { kind: "choice", suggestion: tension.id, choice: "adopt" })).code).toBe("request-reused");
    const s1 = api.visionSynthesis();
    expect(s1.suggested.find((x) => x.id === tension.id)).toMatchObject({ status: "dismissed", text: tension.text });
    expect(api.visionSynthesis()).toEqual(s1);

    // Override: the operator edits, then adopts; the derived text stays separate from their words.
    rec(api, "edit-theme-1", { kind: "choice", suggestion: theme.id, choice: "edit", text: "Focus is the thread through my work." });
    const edited = api.visionSynthesis().suggested.find((x) => x.id === theme.id)!;
    expect(edited).toMatchObject({ status: "edited", text: theme.text, inferred: true, choice: { choice: "edit", text: "Focus is the thread through my work." } });
    rec(api, "adopt-opportunity-1", { kind: "choice", suggestion: opportunity.id, choice: "adopt" });
    expect(api.visionSynthesis().suggested.find((x) => x.id === opportunity.id)?.status).toBe("adopted");
    // No silent goal, permission or priority change.
    expect(governed()).toEqual(before);
    expect(api.visionSynthesis().declared).toEqual(s0.declared);

    // Revoked access: number-trek's consent is turned off. Its links, themes and the edit citing it disappear from every view.
    api.drafts.setConsent("number-trek", "operator", "off", "cli");
    const revoked = api.visionSynthesis();
    const trace = api.portfolioTrace();
    expect(JSON.stringify(revoked)).not.toContain("number-trek");
    expect(JSON.stringify(revoked)).not.toContain("Focus is the thread");
    expect(JSON.stringify(trace.aspirations)).not.toContain("number-trek");
    expect(trace.projects.find((p) => p.project === "number-trek")).toMatchObject({ authorized: false, ownVision: null, aspirations: [] });
    expect(trace.suppressed).toBe(1);
    expect(revoked.suppressed).toBe(2);
    // Arcadia's link survives; the opportunity the operator adopted is still theirs.
    expect(revoked.observed.map((o) => o.project)).toEqual(["arcadia", "clinic", "clinic"]);
    expect(revoked.suggested.find((x) => x.id === opportunity.id)?.status).toBe("adopted");
    // A retry of the edit replays even though the suggestion it chose is no longer current.
    const ledgerAfterRevoke = bytes(ledgerFile);
    expect(rec(api, "edit-theme-1", { kind: "choice", suggestion: theme.id, choice: "edit", text: "Focus is the thread through my work." }).replayed).toBe(true);
    expect(bytes(ledgerFile)).toBe(ledgerAfterRevoke);
  });
});

describe("CLI: loop vision record and synthesis", () => {
  async function cli(args: string[], terminal = false): Promise<{ out: string; err: string; code: number }> {
    let out = "";
    let err = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
    const ewrite = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((err += String(chunk)), true));
    const saved = [Object.getOwnPropertyDescriptor(process.stdin, "isTTY"), Object.getOwnPropertyDescriptor(process.stdout, "isTTY")] as const;
    if (terminal) for (const stream of [process.stdin, process.stdout]) Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
    process.exitCode = 0;
    try {
      const program = new Command().exitOverride();
      registerLoopCommands(program);
      await program.parseAsync(["node", "arcadia", "loop", ...args]);
      return { out, err, code: Number(process.exitCode ?? 0) };
    } finally {
      for (const [stream, d] of [[process.stdin, saved[0]], [process.stdout, saved[1]]] as const) {
        if (d) Object.defineProperty(stream, "isTTY", d);
        else delete (stream as { isTTY?: boolean }).isTTY;
      }
      write.mockRestore();
      ewrite.mockRestore();
      process.exitCode = 0;
    }
  }

  it("names the same unmet proof criterion on the CLI and Operator for every later landmark", async () => {
    const { root, store, stateDir } = setUp();
    plan(store, [proofTask("partly")]);
    const workspace = path.join(root, "workspace");
    initWorkspace(workspace);
    const read = vi.spyOn(visionRecovery, "recoverVision").mockReturnValue(recovery());
    try {
      const result = await cli(["vision", "trace", "--workspace", workspace, "--state", stateDir]);
      expect(result.code, result.err).toBe(0);
      const source = createVisionSource(new LoopApi(stateDir, {}, checkpointTime, recovery));
      const board = await source.vision!();
      expect(board.evidence?.trace.m0.unmet).toContain(criterion);
      for (const id of ["M1", "M2", "M3", "M4", "M5"]) {
        expect(result.out).toContain(`${id} waiting on M0 · M0.6 · ${criterion}`);
        expect(board.evidence?.trace.m0.waiting).toContain(id);
      }
    } finally { read.mockRestore(); }
  });

  it("lets an agent record a review but never an operator-only entry, and shows the synthesis", async () => {
    const { stateDir, ledgerFile, bytes } = setUp();
    const aspiration = JSON.stringify({ kind: "aspiration", aspiration: "protect-flow", text: "Protect deep focus" });
    const noTerminal = await cli(["vision", "record", "--request-id", "cli-asp-1", "--entry", aspiration, "--state", stateDir]);
    expect(noTerminal).toMatchObject({ code: 1 });
    expect(noTerminal.err).toContain("operator's own terminal");
    const asAgent = await cli(["vision", "record", "--agent", "claude", "--request-id", "cli-asp-1", "--entry", aspiration, "--state", stateDir]);
    expect(asAgent.code).toBe(1);
    expect(asAgent.err).toContain("Only the operator records aspiration");
    // --agent names a coding agent only: "operator" or anything else can't forge an operator entry.
    for (const forged of ["operator", "rowan"]) {
      const attempt = await cli(["vision", "record", "--agent", forged, "--request-id", "cli-asp-1", "--entry", aspiration, "--state", stateDir]);
      expect(attempt.code).toBe(1);
      expect(attempt.err).toContain("--agent is claude, codex, opencode");
    }
    expect(bytes(ledgerFile)).toBeNull();

    const review = await cli(["vision", "record", "--agent", "claude", "--name", "Rowan", "--request-id", "cli-review-1", "--entry", JSON.stringify({ kind: "review", intentions: ["F01"] }), "--state", stateDir, "--json"]);
    expect(JSON.parse(review.out)).toMatchObject({ entry: "review", replayed: false, writes: { ledger: true, priorities: false } });
    const declared = await cli(["vision", "record", "--request-id", "cli-asp-1", "--entry", aspiration, "--state", stateDir, "--json"], true);
    expect(JSON.parse(declared.out)).toMatchObject({ entry: "aspiration" });

    const shown = await cli(["vision", "synthesis", "--state", stateDir, "--json"]);
    const { trace, synthesis } = JSON.parse(shown.out);
    expect(trace.aspirations).toEqual([expect.objectContaining({ id: "protect-flow", noContribution: true })]);
    expect(synthesis.suggested).toEqual([expect.objectContaining({ kind: "opportunity", status: "suggested", inferred: true })]);
  });
});
