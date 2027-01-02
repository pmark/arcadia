import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { AgentRouter } from "../src/loop/agents.js";
import { codexHarness, guardHookPath } from "../src/loop/harness/codex.js";
import { claudeHarness } from "../src/loop/harness/claude.js";
import { notesHookPath } from "../src/loop/notes.js";
import type { SpendCheck } from "../src/loop/rails.js";
import { handoffWords } from "../apps/web/src/design/sessions.ts";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function temporary(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "context-handoff-"));
  dirs.push(dir);
  return dir;
}

function fixture() {
  const dir = temporary();
  let now = Date.parse("2027-01-01T12:00:00Z");
  const clock = () => new Date(now);
  const env = { ARCADIA_LOOP: "1" };
  const api = new LoopApi(dir, env, clock);
  api.store.writeConfig({ ...api.store.readConfig(), enabled: true });
  api.updatePortfolioSettings({ agents: { order: ["claude", "codex"], split: "in-order" } });
  api.registerProject({ slug: "sample", title: "Sample", repoPath: dir, settings: { maxStartsPerDay: 12 } });
  const plan = api.addPlan("sample", { title: "Build a form", outcome: "A working form" });
  api.addTask("sample", { planId: plan.id, title: "Build it", acceptance: ["The form loads"] });
  api.setPlanStatus("sample", plan.id, "approved");
  const outcomes = new Map<string, WorkerOutcome>();
  const requests = new Map<string, { at: string; reason: string }>();
  const alive = new Set<string>();
  const launches = new Map<string, WorkerHandle>();
  const started: WorkerStartRequest[] = [];
  let finished: string[] = [];
  const stop = vi.fn(async ({ id }: WorkerHandle) => { alive.delete(id); return true; });
  const save = vi.fn<NonNullable<WorkerLauncher["saveHandoff"]>>(({ attempt }) => {
    expect(alive.size).toBe(0);
    return { workerId: attempt.workerId!, brief: "A preserved working copy", finished,
      stopped: { saved: ["The working copy, with everything committed"], uncertain: ["Whether this push happened: git push origin form"] } };
  });
  const start = vi.fn(async (input: WorkerStartRequest) => {
    expect(alive.size).toBe(0);
    started.push(input);
    const handle = { id: `w${started.length}`, sessionId: `s${started.length}` };
    alive.add(handle.id);
    launches.set(input.attemptId, handle);
    return handle;
  });
  const launcher: WorkerLauncher = {
    name: "fixture", start, stop, saveHandoff: save,
    agents: new AgentRouter(api.store, { env, preflight: () => null, readUsage: () => null }),
    agentOf: () => "claude", findByAttempt: (id) => launches.get(id) ?? null,
    poll: async ({ id }) => outcomes.get(id) ?? null, contextRequest: ({ id }) => requests.get(id) ?? null
  };
  const spend = vi.fn<SpendCheck>(() => ({ ok: true }));
  const deps = { launcher, provider: "codex", spendCheck: spend };
  const task = () => api.getProject("sample").tasks[0];
  const cards = () => api.store.readCards().cards.filter((item) => item.kind === "failed");
  const tick = () => api.tick(deps);
  const request = (id: string) => requests.set(id, { at: clock().toISOString(), reason: "Reached the context line (200,000 tokens)." });
  const advance = () => { now += 121_000; };
  const cross = async (id: string) => { request(id); await tick(); advance(); await tick(); };
  const stopWith = (id: string, outcome: WorkerOutcome) => { alive.delete(id); outcomes.set(id, outcome); };
  return { api, task, cards, tick, request, advance, cross, start, spend, stop, save, started, stopWith, setFinished: (steps: string[]) => { finished = steps; } };
}

describe("context transfer in the loop", () => {
  it("persists intent, waits for stop, saves, and replaces the same approved task without an extra card", async () => {
    const f = fixture();
    await f.tick();
    f.request("w1");
    await f.tick();
    expect(f.task().attempts[0].handoffRequired).toBe(true);
    expect(f.stop).not.toHaveBeenCalled();
    f.advance();
    f.stop.mockResolvedValueOnce(false);
    await f.tick();
    expect(f.started).toHaveLength(1);
    expect(f.save).not.toHaveBeenCalled();
    await f.tick();
    expect(f.started[1]).toMatchObject({ agent: "claude", project: { slug: "sample" }, plan: { outcome: "A working form" },
      task: { id: f.task().id, acceptance: ["The form loads"] }, handoff: { workerId: "w1", context: true } });
    expect(f.started[1].attemptId).not.toBe(f.started[0].attemptId);
    expect(f.spend.mock.calls).toEqual([["claude"], ["claude"]]);
    f.stopWith("w2", { kind: "done", summary: "The form loads" });
    await f.tick();
    expect(f.task().status).toBe("done");
    expect(f.cards()).toEqual([]);
    expect(handoffWords({ fresh: true, why: "context", agents: ["Claude Code", "Claude Code"] })).toMatch(/fresh session.*running out of room/);
  });

  it("replays a stop after lost host state and retries a failed save once", async () => {
    const f = fixture();
    await f.tick();
    f.request("w1");
    await f.tick();
    f.stopWith("w1", { kind: "failed", summary: "Host died", handoffStopped: true });
    f.save.mockImplementationOnce(() => { throw new Error("Interrupted while saving"); });
    await f.tick();
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.cards()).toEqual([]);
    await f.tick();
    expect(f.save).toHaveBeenCalledTimes(2);
    expect(f.started[1].handoff?.workerId).toBe("w1");
  });

  it("adopts the replacement after a lost launch response and refuses to start it twice", async () => {
    const f = fixture();
    await f.tick();
    const launch = f.start.getMockImplementation()!;
    f.start.mockImplementationOnce(async (request) => { await launch(request); throw new Error("Lost response after spawn"); });
    await f.cross("w1");
    expect(f.task().attempts.at(-1)?.workerId).toBeNull();
    await f.tick();
    await f.tick();
    expect(f.task().attempts.at(-1)?.workerId).toBe("w2");
    expect(f.started).toHaveLength(2);
    expect(f.cards()).toEqual([]);
  });

  it("retries from the original snapshot after a crash before spawn or a missing receipt, then raises one card", async () => {
    const f = fixture();
    await f.tick();
    f.start.mockRejectedValueOnce(new Error("Host died before spawn"));
    await f.cross("w1");
    expect(f.task().attempts.at(-1)?.workerId).toBeNull();
    await f.tick();
    expect(f.started[1].handoff?.workerId).toBe("w1");
    const unconfirmed = { kind: "failed" as const, summary: "Receipt missing", handoffUnconfirmed: true as const };
    f.stopWith("w2", unconfirmed);
    await f.tick();
    await f.tick();
    expect(f.cards()).toHaveLength(1);
    expect(f.cards()[0].body).toMatch(/Receipt missing\n\n\*\*Saved\*\*\n- The working copy.*\n\n\*\*Uncertain\*\*\n- Whether this push happened: git push origin form$/);
    expect(f.cards()[0].options.map((item) => item.label)).toEqual(["Check and continue", "Leave it for now"]);
    expect(f.task().attempts.at(-1)?.handoffFailed?.uncertain).toHaveLength(1);
    expect(f.started).toHaveLength(2);
  });

  it.each(["retry", "later"])("does what the operator chose after a stopped handoff: %s", async (choice) => {
    const f = fixture();
    await f.tick();
    await f.cross("w1");
    for (const id of ["w2", "w3"]) {
      f.stopWith(id, { kind: "failed", summary: "Receipt missing", handoffUnconfirmed: true });
      await f.tick();
    }
    expect(f.cards()).toHaveLength(1);
    f.api.answerCard(f.cards()[0].id, { optionId: choice });
    await f.tick();
    await f.tick();
    expect(f.started).toHaveLength(choice === "retry" ? 4 : 3);
    if (choice === "retry") expect(f.started[3].handoff?.brief).toBe("A preserved working copy");
    else expect(f.task()).toMatchObject({ status: "ready", onHold: { choice: "Leave it for now" } });
    expect(f.cards()).toHaveLength(1);
  });

  it("leaves a handoff whose replacement never started to the operator, with no third try of its own", async () => {
    const f = fixture();
    await f.tick();
    f.start.mockRejectedValue(new Error("No room to start"));
    await f.cross("w1");
    for (let i = 0; i < 4; i += 1) { await f.tick(); f.advance(); }
    expect(f.start).toHaveBeenCalledTimes(3);
    expect(f.task().status).toBe("needs-you");
    expect(f.cards().filter((card) => !card.answer)).toHaveLength(1);
  });

  it("recovers a missing receipt with one fresh retry and keeps the operator's room quiet", async () => {
    const f = fixture();
    await f.tick();
    await f.cross("w1");
    f.stopWith("w2", { kind: "failed", summary: "Receipt missing", handoffUnconfirmed: true });
    await f.tick();
    expect(f.started[2].handoff?.workerId).toBe("w1");
    f.stopWith("w3", { kind: "done", summary: "Finished after confirming receipt" });
    await f.tick();
    expect(f.task().status).toBe("done");
    expect(f.cards()).toEqual([]);
  });

  it.each(["OFF", "pause", "daily limit", "run deadline", "spend"])("holds the %s rail through both tries", async (rail) => {
    const f = fixture();
    if (rail === "run deadline") f.api.store.updateProject("sample", (project) => { project.settings.maxRunMinutes = 1; });
    await f.tick();
    if (rail === "OFF") f.api.store.kill("fixture hold");
    if (rail === "pause" || rail === "daily limit") f.api.store.updateProject("sample", (project) => {
      if (rail === "pause") project.settings.paused = true;
      else project.settings.maxStartsPerDay = 1;
    });
    if (rail === "spend") f.spend.mockReturnValue({ ok: false, reason: "The plan may charge extra" });
    await f.cross("w1");
    expect(f.cards()).toEqual([]);
    await f.tick();
    await f.tick();
    expect(f.started).toHaveLength(1);
    expect(f.cards()).toHaveLength(1);
    expect(f.spend.mock.calls).toEqual(rail === "spend" ? [["claude"], ["claude"], ["claude"]] : [["claude"]]);
  });

  it.each([false, true])("stops the third transfer with no new finished steps (new progress: %s)", async (progress) => {
    const f = fixture();
    await f.tick();
    f.setFinished(["Read the form fixture"]);
    await f.cross("w1");
    if (progress) f.setFinished(["Read the form fixture", "Validated the schema"]);
    await f.cross("w2");
    await f.cross("w3");
    expect(f.started).toHaveLength(progress ? 4 : 3);
    expect(f.cards()).toHaveLength(progress ? 0 : 1);
    if (!progress) expect(f.cards()[0].body).toContain("three times without a finished step");
  });
});

describe.each([claudeHarness, codexHarness])("$label replacement receipt", (harness) => {
  it("blocks premature tools, accepts only the matching receipt, and continues under the same guard", () => {
    const dir = temporary();
    const receipt = { command: "echo ARCADIA_RECEIVED_fixture", by: Date.now() + 30_000, file: path.join(dir, "received") };
    harness.launch({ runDir: dir, cwd: dir, allowTools: [], session: null, autoMode: false, deadline: new Date(receipt.by), env: {}, nodePath: process.execPath, receipt });
    const codex = harness.id === "codex";
    const script = codex ? guardHookPath() : notesHookPath();
    const rules = path.join(dir, codex ? "guard.json" : "handoff-receipt.json");
    function hook(name: string, input: object): string {
      const result = spawnSync(process.execPath, [script!, ...(codex ? [] : ["--handoff"]), rules], {
        input: JSON.stringify({ tool_name: name, tool_input: input, cwd: dir }), encoding: "utf8"
      });
      expect(result.status).toBe(0);
      return result.stdout;
    }
    const edit = { file_path: path.join(dir, "work.txt") };
    expect(hook("Write", edit)).toContain('"permissionDecision":"deny"');
    expect(hook("Bash", { command: `${receipt.command} && touch work.txt` })).toContain('"permissionDecision":"deny"');
    expect(existsSync(receipt.file)).toBe(false);
    const policy = JSON.parse(readFileSync(rules, "utf8"));
    writeFileSync(rules, JSON.stringify(codex ? { ...policy, receipt: { ...receipt, by: 1 } } : { ...policy, by: 1 }));
    expect(hook("Bash", { command: receipt.command })).toContain("receipt expired");
    expect(existsSync(receipt.file)).toBe(false);
    writeFileSync(rules, JSON.stringify(policy));
    expect(hook("Bash", { command: receipt.command })).toContain("saved your receipt");
    expect(hook("Bash", { command: receipt.command })).toContain("already saved your receipt");
    expect(hook("Write", edit)).toBe("");
    if (codex) expect(hook("Bash", { command: "gh pr merge 1" })).toContain('"permissionDecision":"deny"');
  });
});
