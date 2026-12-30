/**
 * Choosing the model and effort for a kind of work or one task: Settings'
 * per-agent defaults (new tasks, Rowan), a task's own from the operator's
 * words, the adapters passing it on or refusing it, the attempt showing what it
 * really ran on, and the spend guard and billing scrub holding throughout.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRouter, rowanChoice, taskChoice } from "../src/loop/agents.js";
import { LoopApi } from "../src/loop/api.js";
import { prepareConversationTask } from "../src/loop/conversation.js";
import { claudeHarness, codexHarness } from "../src/loop/harness/index.js";
import { choiceFromWords, choiceWords, cleanChoice, resolveChoice } from "../src/loop/harness/models.js";
import { claudeTranscriptModel, codexRolloutModel } from "../src/loop/harness/usage.js";
import type { SpendCheck } from "../src/loop/rails.js";
import type { LoopPlan, LoopProject, LoopTask, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";
import { BILLING_ENV_NAMES } from "../src/spend/spendCheck.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-models-"));
  temporary.push(dir);
  return dir;
}

const NOW = new Date(2026, 11, 30, 12, 0, 0);
const clear: SpendCheck = () => ({ ok: true });

function host() {
  const dir = tempDir();
  const api = new LoopApi(path.join(dir, "state"), { ARCADIA_LOOP: "1", PATH: "" }, () => NOW);
  return { dir, api };
}

function context(runDir: string, choice?: { model: string | null; effort: string | null }) {
  return { runDir, cwd: runDir, allowTools: [], session: null, autoMode: false, deadline: new Date(Date.now() + 3_600_000), env: { PATH: "" }, nodePath: process.execPath, choice };
}

describe("a model choice in words", () => {
  it("reads plain asks for a size, a model or an effort, and nothing else", () => {
    expect(choiceFromWords("Do this with a smaller model")).toEqual({ model: "light" });
    expect(choiceFromWords("use a bigger model and high effort please")).toEqual({ model: "heavy", effort: "high" });
    expect(choiceFromWords("Fix the footer, use opus")).toEqual({ model: "opus" });
    expect(choiceFromWords("run it on gpt-6-luna with low effort")).toEqual({ model: "gpt-6-luna", effort: "low" });
    expect(choiceFromWords("think harder about the edge cases")).toEqual({ effort: "high" });
    expect(choiceFromWords("Make the model page load faster")).toBeUndefined();
    expect(choiceFromWords("Add an effort estimate to the card")).toBeUndefined();
    expect(choiceFromWords("Fix the footer, do this with a smaller model and low effort.")).toEqual({ model: "light", effort: "low" });
    expect(choiceFromWords("Use gpt-5.4, high effort")).toEqual({ model: "gpt-5.4", effort: "high" });
    expect(choiceFromWords("Run this task with a smaller model")).toEqual({ model: "light" });
    expect(choiceFromWords("High effort.")).toEqual({ effort: "high" });
    expect(choiceFromWords("Fix the footer, use high effort")).toEqual({ effort: "high" });
  });

  it.each([
    "Compare a smaller model with the current one",
    "Show low effort tasks first",
    "Add buttons for low effort, maximum effort",
    "Document how to use opus",
    "Use Opus for the audio codec",
    "Don't use opus, keep the default",
    'Add a button labeled "use opus"',
    'Translate "Fix this, use opus, high effort" into French',
    "Explain how to run it on gpt-6-luna with low effort"
  ])("does not turn task content into a launch choice: %s", (ask) => {
    expect(choiceFromWords(ask)).toBeUndefined();
  });

  it("checks a stored choice's form, never letting a flag or a stray word through", () => {
    expect(cleanChoice({ model: "Smaller", effort: "HIGH" })).toEqual({ model: "light", effort: "high" });
    expect(cleanChoice({ model: "", effort: "" })).toBeUndefined();
    expect(() => cleanChoice({ model: "--dangerously-skip-permissions" })).toThrow(/isn't a model name/);
    expect(() => cleanChoice({ model: "sonnet[1m]" })).toThrow(/isn't a model name/);
    expect(() => cleanChoice({ effort: "ultra" })).toThrow(/isn't an effort level/);
  });

  it("puts the words' choice on a conversation task, and none when they ask for none", () => {
    const project = { slug: "demo", title: "Demo", plans: [] as LoopPlan[], tasks: [] as LoopTask[] } as unknown as LoopProject;
    const add = (title: string, ask: string, modelChoice?: { model?: string; effort?: string }) => {
      const id = prepareConversationTask(project, { title, acceptance: ["It works"], ask, modelChoice }, NOW);
      return project.tasks.find((task) => task.id === id)!;
    };
    expect(add("Tidy the footer", "Tidy the footer, do this with a smaller model").modelChoice).toEqual({ model: "light" });
    expect(add("Tidy the header", "Tidy the header").modelChoice).toBeUndefined();
    // Rowan's own reading of the words (start_task's model and effort) comes first.
    expect(add("Tidy the menu", "Tidy the menu, cheaply", { model: "haiku", effort: "low" }).modelChoice).toEqual({ model: "haiku", effort: "low" });
  });
});

describe("each adapter and the choice", () => {
  it("resolves sizes to each agent's own model and refuses what it doesn't offer, in plain words", () => {
    expect(resolveChoice(claudeHarness, { model: "light" })).toEqual({ ok: true, choice: { model: "haiku", effort: null } });
    expect(resolveChoice(codexHarness, { model: "light" })).toEqual({ ok: true, choice: { model: codexHarness.models!.sizes.light, effort: null } });
    expect(resolveChoice(claudeHarness, { model: "claude-opus-5-5", effort: "max" })).toEqual({ ok: true, choice: { model: "claude-opus-5-5", effort: "max" } });
    expect(resolveChoice(claudeHarness, { model: "gpt-6-luna" })).toEqual({ ok: false, reason: 'Claude Code doesn\'t offer the model "gpt-6-luna". It takes haiku, sonnet, opus, fable or a full claude- model id, or light, standard or heavy.' });
    expect(resolveChoice(codexHarness, { model: "sonnet" })).toMatchObject({ ok: false, reason: expect.stringMatching(/^Codex doesn't offer the model "sonnet"/) });
    expect(resolveChoice(codexHarness, { effort: "max" })).toEqual({ ok: false, reason: "Codex doesn't offer max effort. It takes minimal, low, medium, high, xhigh." });
    expect(resolveChoice(claudeHarness, { effort: "minimal" })).toMatchObject({ ok: false, reason: expect.stringMatching(/^Claude Code doesn't offer minimal effort/) });
    expect(resolveChoice(claudeHarness, undefined)).toEqual({ ok: true, choice: { model: null, effort: null } });
  });

  it("passes Claude Code's choice as --model and --effort, and nothing when unset", () => {
    const set = claudeHarness.launch(context(tempDir(), { model: "haiku", effort: "low" })).argv;
    expect(set[set.indexOf("--model") + 1]).toBe("haiku");
    expect(set[set.indexOf("--effort") + 1]).toBe("low");
    const unset = claudeHarness.launch(context(tempDir())).argv;
    expect(unset).not.toContain("--model");
    expect(unset).not.toContain("--effort");
  });

  it("passes Codex's choice as --model and model_reasoning_effort, and nothing when unset", () => {
    const set = codexHarness.launch(context(tempDir(), { model: "gpt-6-luna", effort: "high" })).argv;
    expect(set[set.indexOf("--model") + 1]).toBe("gpt-6-luna");
    expect(set).toContain('model_reasoning_effort="high"');
    expect(set.at(-1)).toBe("-");
    const unset = codexHarness.launch(context(tempDir())).argv;
    expect(unset).not.toContain("--model");
    expect(unset.some((arg) => arg.startsWith("model_reasoning_effort"))).toBe(false);
  });

  it("reads what each agent really ran on from its own record", () => {
    const claude = [
      JSON.stringify({ type: "user", message: { role: "user", content: "hi" } }),
      JSON.stringify({ type: "assistant", message: { model: "claude-haiku-5-5", content: [] } }),
      JSON.stringify({ type: "assistant", message: { model: "<synthetic>", content: [] } })
    ].join("\n");
    expect(claudeTranscriptModel(claude)).toBe("claude-haiku-5-5");
    const codex = [JSON.stringify({ type: "session_meta", payload: {} }), JSON.stringify({ type: "turn_context", payload: { model: "gpt-6-luna", effort: "low" } })].join("\n");
    expect(codexRolloutModel(codex)).toEqual({ model: "gpt-6-luna", effort: "low" });
    expect(codexRolloutModel("")).toBeNull();
    expect(choiceWords({ model: "gpt-6-luna", effort: "low" })).toBe("gpt-6-luna, low effort");
    expect(choiceWords({ model: null, effort: null })).toBe("its own default model");
  });
});

describe("Settings' defaults", () => {
  const agents = (api: LoopApi, models: unknown) => api.updatePortfolioSettings({ agents: { order: ["claude", "codex"], split: "in-order", models: models as never } }).agents;

  it("keeps a default per agent for new tasks and for Rowan, checked against what each offers", () => {
    const { api } = host();
    expect(api.portfolioSettings().agents.models).toBeUndefined();
    expect(api.portfolioSettings().agents.available.find((a) => a.id === "codex")!.models!.efforts).toContain("xhigh");
    const saved = agents(api, { claude: { tasks: { model: "sonnet", effort: "high" }, rowan: { model: "opus" } }, codex: { tasks: { effort: "low" } } });
    expect(saved.models).toEqual({ claude: { tasks: { model: "sonnet", effort: "high" }, rowan: { model: "opus" } }, codex: { tasks: { effort: "low" } } });
    expect(() => agents(api, { codex: { tasks: { model: "opus" } } })).toThrow(/Codex doesn't offer the model "opus"/);
    expect(() => agents(api, { claude: { rowan: { effort: "minimal" } } })).toThrow(/Claude Code doesn't offer minimal effort/);
    // The agents row's own save (order and split only) keeps them; null clears them.
    expect(api.updatePortfolioSettings({ agents: { order: ["codex"], split: "in-order" } }).agents.models?.claude?.rowan).toEqual({ model: "opus" });
    expect(api.updatePortfolioSettings({ agents: { order: ["codex"], split: "in-order", models: null as never } }).agents.models).toBeUndefined();
  });

  it("gives a task its own choice over the agent's default, field by field, and Rowan his", () => {
    const { api } = host();
    agents(api, { claude: { tasks: { model: "sonnet", effort: "high" }, rowan: { model: "opus", effort: "medium" } } });
    expect(taskChoice(api.store, "claude", undefined)).toEqual({ ok: true, choice: { model: "sonnet", effort: "high" } });
    expect(taskChoice(api.store, "claude", { model: "light" })).toEqual({ ok: true, choice: { model: "haiku", effort: "high" } });
    expect(taskChoice(api.store, "codex", undefined)).toEqual({ ok: true, choice: { model: null, effort: null } });
    expect(rowanChoice(api.store, "claude")).toEqual({ model: "opus", effort: "medium" });
    expect(rowanChoice(api.store, "codex")).toEqual({ model: null, effort: null });
  });

  it("passes over an agent that doesn't offer the task's own model, and says why when none does", () => {
    const { api } = host();
    agents(api, undefined);
    const router = new AgentRouter(api.store, { preflight: () => null, readUsage: () => null });
    expect(router.choose(clear, NOW, undefined, undefined, { model: "gpt-6-luna" })).toEqual({ ok: true, agent: "codex" });
    expect(router.choose(clear, NOW, undefined, undefined, { model: "light" })).toEqual({ ok: true, agent: "claude" });
    expect(router.choose(clear, NOW, "codex", undefined, { model: "opus" })).toEqual({ ok: false, reason: expect.stringMatching(/^Codex doesn't offer the model "opus"/) });
  });
});

describe("nothing picks a paid route", () => {
  it("sends the model it would run on to the spend guard, which still refuses as before", () => {
    const { api } = host();
    api.updatePortfolioSettings({ agents: { order: ["claude", "codex"], split: "in-order", models: { claude: { tasks: { model: "opus" } } } } });
    const asked: [string, string | undefined][] = [];
    const guard: SpendCheck = (provider, model) => {
      asked.push([provider, model]);
      return provider === "claude" ? { ok: false, reason: "Claude Code could bill extra usage." } : { ok: true };
    };
    const router = new AgentRouter(api.store, { preflight: () => null, readUsage: () => null });
    expect(router.choose(guard, NOW)).toEqual({ ok: true, agent: "codex" });
    expect(asked).toEqual([["claude", "opus"], ["codex", undefined]]);
    // Every agent refused: no choice gets past it.
    expect(router.choose(() => ({ ok: false, reason: "Could spend." }), NOW, undefined, undefined, { model: "light" })).toEqual({ ok: false, reason: "Could spend. Could spend." });
  });

  it("starts the worker on the chosen model with every billing variable removed, and records what it ran on", async () => {
    const dir = tempDir();
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    const seen = path.join(dir, "seen");
    // A stand-in claude: records its arguments and environment, writes a transcript, prints an outcome.
    writeFileSync(path.join(bin, "claude"), `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(`${seen}.args`)}\nenv > ${JSON.stringify(`${seen}.env`)}\necho '{"kind":"done","summary":"ok"}'\n`);
    chmodSync(path.join(bin, "claude"), 0o755);
    const state = path.join(dir, "state");
    const config = path.join(dir, "claude-config");
    const env: NodeJS.ProcessEnv = { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, CLAUDE_CONFIG_DIR: config, ANTHROPIC_API_KEY: "sk-test", OPENAI_API_KEY: "sk-test", ARCADIA_WORKER_ASKS: "0", ARCADIA_WORKER_NOTES: "0" };
    const api = new LoopApi(state, { ...env, ARCADIA_LOOP: "1" }, () => NOW);
    api.updatePortfolioSettings({ agents: { order: ["claude"], split: "in-order", models: { claude: { tasks: { effort: "low" } } } } });
    const launcher = new CliWorkerLauncher({ runsDir: path.join(state, "runs"), worktree: false, env, identity: null, agents: new AgentRouter(api.store, { env, preflight: () => null, readUsage: () => null }) });
    const project = { slug: "demo", title: "Demo", repoPath: dir, settings: {} } as unknown as LoopProject;
    const task = { id: "task_1", allowTools: [], modelChoice: { model: "light" } } as unknown as LoopTask;
    const handle = await launcher.start({ agent: "claude", project, plan: {} as LoopPlan, task, attemptId: "att_1", brief: "Do it." });
    // The session's transcript, where Claude Code names the model each reply came from.
    const meta = JSON.parse(readFileSync(path.join(state, "runs", handle.id, "meta.json"), "utf8"));
    const projectDir = path.join(config, "projects", "demo");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(path.join(projectDir, `${meta.sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", message: { model: "claude-haiku-5-5", content: [] } })}\n`);
    let outcome: WorkerOutcome | null = null;
    for (let i = 0; i < 100 && !outcome; i += 1) {
      outcome = await launcher.poll(handle);
      if (!outcome) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const args = readFileSync(`${seen}.args`, "utf8").split("\n");
    expect(args[args.indexOf("--model") + 1]).toBe("haiku");
    expect(args[args.indexOf("--effort") + 1]).toBe("low");
    const childEnv = readFileSync(`${seen}.env`, "utf8");
    for (const name of BILLING_ENV_NAMES) expect(childEnv).not.toMatch(new RegExp(`^${name}=`, "m"));
    expect(meta.asked).toEqual({ model: "haiku", effort: "low" });
    expect(outcome).toMatchObject({ kind: "done", ranOn: { agent: "claude", model: "claude-haiku-5-5", effort: "low", seen: true } });
  });

  it("refuses to start a worker on a choice its agent doesn't offer, before anything runs", async () => {
    const dir = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: path.join(dir, "runs"), worktree: false, env: { PATH: "" }, identity: null });
    const project = { slug: "demo", title: "Demo", repoPath: dir, settings: {} } as unknown as LoopProject;
    const task = { id: "task_1", allowTools: [], modelChoice: { model: "gpt-6-luna" } } as unknown as LoopTask;
    await expect(launcher.start({ project, plan: {} as LoopPlan, task, attemptId: "att_1", brief: "Do it." })).rejects.toThrow(/Claude Code doesn't offer the model "gpt-6-luna"/);
    expect(existsSync(path.join(dir, "runs"))).toBe(false);
  });
});

/** Records what it was asked to start. */
class RecordingLauncher implements WorkerLauncher {
  readonly name = "recording";
  readonly starts: WorkerStartRequest[] = [];
  constructor(readonly agents: AgentRouter) {}
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.starts.push(request);
    return { id: `w${this.starts.length}`, sessionId: null };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return { kind: "done", summary: "ok", ranOn: { agent: "codex", model: "gpt-6-luna", effort: "low", seen: true } };
  }
}

describe("the loop and the task's own choice", () => {
  it("starts a task with its own model on the agent that offers it, and keeps what it ran on", async () => {
    const { api, dir } = host();
    api.store.writeConfig({ ...api.store.readConfig(), enabled: true });
    api.updatePortfolioSettings({ agents: { order: ["claude", "codex"], split: "in-order" } });
    api.registerProject({ slug: "demo", title: "Demo", repoPath: dir, settings: { maxStartsPerDay: 10 } });
    const plan = api.addPlan("demo", { title: "Plan", outcome: "Built" });
    const task = api.addTask("demo", { planId: plan.id, title: "Build it", acceptance: ["It's built"] });
    api.store.updateProject("demo", (project) => { project.tasks.find((t) => t.id === task.id)!.modelChoice = { model: "gpt-6-luna" }; }, NOW);
    api.setPlanStatus("demo", plan.id, "approved");
    const launcher = new RecordingLauncher(new AgentRouter(api.store, { preflight: () => null, readUsage: () => null }));
    await api.tick({ launcher, provider: "claude", spendCheck: clear });
    expect(launcher.starts.map((start) => start.agent)).toEqual(["codex"]);
    await api.tick({ launcher, provider: "claude", spendCheck: clear });
    const done = api.getProject("demo").tasks[0];
    expect(done.attempts[0].ranOn).toEqual({ agent: "codex", model: "gpt-6-luna", effort: "low", seen: true });
    expect(api.taskRanOn(done)).toBe("gpt-6-luna, low effort");
  });
});
