import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRouter } from "../src/loop/agents.js";
import { LoopApi } from "../src/loop/api.js";
import { claudeHarness, codexHarness } from "../src/loop/harness/index.js";
import { saysUsageLimit, usageResetAt } from "../src/loop/harness/limits.js";
import type { SpendCheck } from "../src/loop/rails.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-agents-"));
  temporary.push(dir);
  return dir;
}

const NOW = new Date(2026, 11, 16, 12, 0, 0);
const clear: SpendCheck = () => ({ ok: true });

describe("reading a usage limit message", () => {
  it("knows both CLIs' messages and nothing softer", () => {
    for (const text of ["You've hit your session limit · resets 3pm (America/Los_Angeles)", "You've hit your weekly limit · resets Dec 17 at 8pm", "You're out of extra usage · resets 6:40pm", "You've hit your usage limit. Try again at 3:45 PM."]) expect(saysUsageLimit(text), text).toBe(true);
    for (const text of ["Approaching your usage limit", "Added a limit to the upload form"]) expect(saysUsageLimit(text), text).toBe(false);
  });

  it("reads when usage comes back, in the host's time", () => {
    const at = (text: string, now = NOW) => usageResetAt(text, now);
    expect(at("resets 3pm (America/Los_Angeles)")).toEqual(new Date(2026, 11, 16, 15));
    expect(at("resets Dec 17 at 8pm")).toEqual(new Date(2026, 11, 17, 20));
    expect(at("resets Dec 17, 8:30pm")).toEqual(new Date(2026, 11, 17, 20, 30));
    expect(at("try again at Dec 19th, 2026 11:21 AM.")).toEqual(new Date(2026, 11, 19, 11, 21));
    expect(at("resets 9am")).toEqual(new Date(2026, 11, 17, 9));
    expect(at("resets 12am")).toEqual(new Date(2026, 11, 17, 0));
    expect(at("resets Jan 2 at 5am", new Date(2026, 11, 30))).toEqual(new Date(2027, 0, 2, 5));
    // Just past: a few minutes' rest, not a whole day. Unreadable: an hour.
    expect(at("resets 12pm", new Date(2026, 11, 16, 12, 1))).toEqual(new Date(2026, 11, 16, 12, 6));
    expect(at("You've hit your limit")).toEqual(new Date(2026, 11, 16, 13));
  });

  it("takes Claude Code's from its output and Codex's only from its own error events", () => {
    const dir = tempDir();
    const log = (text: string) => writeFileSync(path.join(dir, "out.log"), text);
    const exit = (code: number) => writeFileSync(path.join(dir, "exit"), `${code}\n`);
    exit(1);
    log("You've hit your weekly limit · resets Dec 17 at 8pm\n");
    expect(claudeHarness.usageLimitMessage!(dir)).toContain("weekly limit");
    // An earlier turn's long answer doesn't hide it; a worker that finished and only wrote about limits isn't one.
    log(`${"Earlier turn. ".repeat(80)}\nYou've hit your session limit · resets 3pm\n`);
    expect(claudeHarness.usageLimitMessage!(dir)).toBe("You've hit your session limit · resets 3pm");
    exit(0);
    expect(claudeHarness.usageLimitMessage!(dir)).toBeNull();
    log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "\"error\": You've hit your usage limit" } }));
    expect(codexHarness.usageLimitMessage!(dir)).toBeNull();
    log([{ type: "thread.started" }, { type: "turn.failed", error: { message: "You've hit your usage limit. Try again at 3:45 PM." } }].map((event) => JSON.stringify(event)).join("\n"));
    expect(codexHarness.usageLimitMessage!(dir)).toContain("3:45 PM");
  });
});

function host() {
  const dir = tempDir();
  let now = NOW;
  const api = new LoopApi(path.join(dir, "state"), { ARCADIA_LOOP: "1", PATH: "" }, () => now);
  return { dir, api, at: () => now, later: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); } };
}

describe("choosing the agent", () => {
  const save = (api: LoopApi, order: string[], split: "in-order" | "take-turns" = "in-order") => api.updatePortfolioSettings({ agents: { order, split } });

  it("keeps today's agent until the setting is saved, and checks a save", () => {
    const { api } = host();
    expect(api.portfolioSettings().agents).toMatchObject({ order: ["claude"], split: "in-order" });
    expect(new LoopApi(tempDir(), { ARCADIA_WORKER_HARNESS: "codex", PATH: "" }).portfolioSettings().agents.order).toEqual(["codex"]);
    expect(save(api, ["codex", "claude"]).agents).toMatchObject({ order: ["codex", "claude"], split: "in-order" });
    expect(() => save(api, [])).toThrow(/at least one/);
    expect(() => save(api, ["codex", "codex"])).toThrow(/once/);
    expect(() => save(api, ["codex", " Codex "])).toThrow(/once/);
    expect(save(api, [" Codex", "claude"]).agents.order).toEqual(["codex", "claude"]);
    expect(() => save(api, ["robot"])).toThrow(/Unknown worker harness/);
    expect(() => save(api, ["codex"], "random" as never)).toThrow(/split/);
    // Another row's save leaves it alone.
    expect(api.updatePortfolioSettings({ digestEveryMinutes: 15 }).agents.order).toEqual(["codex", "claude"]);
  });

  it("shows a bad ARCADIA_WORKER_HARNESS on its own row, and keeps the other settings working", () => {
    const api = new LoopApi(tempDir(), { ARCADIA_WORKER_HARNESS: "robot", PATH: "" }, () => NOW);
    expect(api.updatePortfolioSettings({ digestEveryMinutes: 15 }).agents.available[0]).toMatchObject({ id: "claude", problem: expect.stringMatching(/Unknown worker harness "robot"/) });
    const router = new AgentRouter(api.store, { env: { ARCADIA_WORKER_HARNESS: "robot" }, preflight: () => null, readUsage: () => null });
    expect(router.choose(clear, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/robot/) });
  });

  it("goes in order, passing over an agent that can't run, is out of usage or is refused by the spend guard", () => {
    const { api } = host();
    save(api, ["codex", "claude"]);
    const problems: Record<string, string | null> = {};
    const router = new AgentRouter(api.store, { preflight: (id) => problems[id] ?? null, readUsage: () => null });
    expect(router.choose(clear, NOW)).toEqual({ ok: true, agent: "codex" });
    problems.codex = "Codex is too old.";
    expect(router.choose(clear, NOW)).toEqual({ ok: true, agent: "claude" });
    expect(router.choose(clear, NOW, "codex")).toEqual({ ok: false, reason: "Codex is too old." });
    problems.codex = null;
    expect(router.choose((provider) => (provider === "codex" ? { ok: false, reason: "could spend" } : { ok: true }), NOW)).toEqual({ ok: true, agent: "claude" });
    router.limited("codex", new Date(NOW.getTime() + 3_600_000));
    expect(router.choose(clear, NOW)).toEqual({ ok: true, agent: "claude" });
    router.limited("claude", new Date(NOW.getTime() + 7_200_000));
    expect(router.choose(clear, NOW)).toEqual({ ok: false, reason: "Codex is out of usage until 1:00 PM. Claude Code is out of usage until 2:00 PM." });
    expect(router.choose(clear, new Date(NOW.getTime() + 3_600_000))).toEqual({ ok: true, agent: "codex" });
    // Saving again tries every agent afresh.
    expect(save(api, ["codex"]).agents.available.map((agent) => agent.limitedUntil)).toEqual([null, null]);
  });

  it("takes turns, and sets aside an agent whose account already reports a used-up window", () => {
    const { api } = host();
    save(api, ["claude", "codex"], "take-turns");
    let used = 10;
    const router = new AgentRouter(api.store, { preflight: () => null, readUsage: (id) => (id === "codex" ? { availability: "available", rateLimits: [{ label: "7d", usedPercentage: used, resetsAt: new Date(NOW.getTime() + 86_400_000).toISOString() }] } : null) });
    const picks: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const pick = router.choose(clear, NOW);
      if (!pick.ok) throw new Error(pick.reason);
      picks.push(pick.agent);
      router.started(pick.agent);
    }
    expect(picks).toEqual(["claude", "codex", "claude", "codex"]);
    router.started("claude");
    used = 100;
    expect(router.choose(clear, new Date(NOW.getTime() + 11 * 60_000))).toEqual({ ok: true, agent: "claude" });
    expect(api.portfolioSettings().agents.available.find((agent) => agent.id === "codex")!.limitedUntil).not.toBeNull();
  });
});

/** Records what it was asked to start; each worker's end is set by the test. */
class AgentLauncher implements WorkerLauncher {
  readonly name = "agents";
  readonly starts: WorkerStartRequest[] = [];
  readonly outcomes = new Map<string, WorkerOutcome>();
  constructor(readonly agents: AgentRouter) {}
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.starts.push(request);
    return { id: `w${this.starts.length}`, sessionId: `s${this.starts.length}` };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.outcomes.get(handle.id) ?? null;
  }
  agentOf(handle: WorkerHandle): string | null {
    return this.starts[Number(handle.id.slice(1)) - 1]?.agent ?? null;
  }
  canResume(): string | null {
    return null;
  }
}

describe("a worker whose agent runs out of usage", () => {
  function working(order: string[]) {
    const h = host();
    h.api.store.writeConfig({ ...h.api.store.readConfig(), enabled: true });
    h.api.updatePortfolioSettings({ agents: { order, split: "in-order" } });
    h.api.registerProject({ slug: "demo", title: "Demo", repoPath: h.dir, settings: { maxStartsPerDay: 10 } });
    const plan = h.api.addPlan("demo", { title: "Plan", outcome: "Built" });
    h.api.addTask("demo", { planId: plan.id, title: "Build it", acceptance: ["It's built"] });
    h.api.setPlanStatus("demo", plan.id, "approved");
    const launcher = new AgentLauncher(new AgentRouter(h.api.store, { preflight: () => null, readUsage: () => null }));
    const deps = { launcher, provider: "claude", spendCheck: clear };
    const task = () => h.api.getProject("demo").tasks[0];
    const spent = (agent: string, minutes: number): WorkerOutcome => ({ kind: "failed", summary: `${agent} ran out of usage`, retryable: true, usageLimited: { agent, until: new Date(h.at().getTime() + minutes * 60_000).toISOString() } });
    return { ...h, launcher, deps, task, spent };
  }

  it("carries on at once with the next agent, from the same work, and counts no failure", async () => {
    const w = working(["claude", "codex"]);
    await w.api.tick(w.deps);
    expect(w.launcher.starts.map((start) => start.agent)).toEqual(["claude"]);
    w.launcher.outcomes.set("w1", w.spent("claude", 120));
    await w.api.tick(w.deps);
    expect(w.launcher.starts.map((start) => start.agent)).toEqual(["claude", "codex"]);
    expect(w.launcher.starts[1].resume).toBeUndefined();
    expect(w.launcher.starts[1].prior).toMatchObject({ workerId: "w1" });
    expect(w.task()).toMatchObject({ status: "running", openCardId: null });
    expect(w.task().attempts[0]).toMatchObject({ outcome: "failed", usageLimited: true });
    expect(w.task().attempts[0].stalled).toBeUndefined();
    expect(w.task().attempts[1].afterStall).toBeUndefined();
  });

  it("waits for the reset when no agent is left, without a card, then starts again", async () => {
    const w = working(["claude"]);
    await w.api.tick(w.deps);
    for (let round = 1; round <= 3; round += 1) {
      w.launcher.outcomes.set(`w${round}`, w.spent("claude", 60));
      const report = await w.api.tick(w.deps);
      expect(report.projects[0].skipped).toMatch(/Claude Code is out of usage until/);
      expect(w.launcher.starts).toHaveLength(round);
      expect(w.task()).toMatchObject({ status: "ready", openCardId: null });
      w.later(61);
      await w.api.tick(w.deps);
      expect(w.launcher.starts).toHaveLength(round + 1);
    }
  });

  it("still waits for the reset after an earlier stall used the last attempt", async () => {
    const w = working(["claude"]);
    w.api.updateSettings("demo", { maxAttempts: 1 });
    await w.api.tick(w.deps);
    w.api.store.updateProject("demo", (fresh) => {
      const first = fresh.tasks[0].attempts[0];
      fresh.tasks[0].attempts = [{ ...first, id: "att_stalled", outcome: "failed", summary: "Went quiet", endedAt: NOW.toISOString(), stalled: true }, { ...first, afterStall: true }];
    }, NOW);
    w.launcher.outcomes.set("w1", w.spent("claude", 60));
    await w.api.tick(w.deps);
    expect(w.task()).toMatchObject({ status: "ready", openCardId: null });
  });

  it("resumes a session only on the agent that ran it", async () => {
    const w = working(["claude", "codex"]);
    await w.api.tick(w.deps);
    w.launcher.outcomes.set("w1", { kind: "failed", summary: "Broke", retryable: false });
    await w.api.tick(w.deps);
    w.api.updatePortfolioSettings({ agents: { order: ["codex"], split: "in-order" } });
    await w.api.resumeTask("demo", w.task().id, "Carry on", w.deps);
    expect(w.launcher.starts[1]).toMatchObject({ agent: "claude", resume: { sessionId: "s1", workerId: "w1" } });
  });
});

describe("the launcher", () => {
  it("reports a finished run that ended on a usage limit, only when the setting picks agents", async () => {
    const { api, dir } = host();
    const runsDir = path.join(dir, "runs");
    const run = path.join(runsDir, "wrk_1");
    mkdirSync(run, { recursive: true });
    writeFileSync(path.join(run, "meta.json"), JSON.stringify({ harness: "claude" }));
    writeFileSync(path.join(run, "out.log"), "You've hit your weekly limit · resets 3pm\n");
    writeFileSync(path.join(run, "exit"), "1\n");
    const picked = await new CliWorkerLauncher({ runsDir, agents: new AgentRouter(api.store) }).poll({ id: "wrk_1" });
    expect(picked).toMatchObject({ kind: "failed", retryable: true, usageLimited: { agent: "claude" }, summary: expect.stringMatching(/^Claude Code ran out of usage/) });
    expect(await new CliWorkerLauncher({ runsDir }).poll({ id: "wrk_1" })).not.toHaveProperty("usageLimited");
  });
});
