import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import {
  ASK_CLIP,
  askPassages,
  chooseScope,
  launchFallback,
  leanBriefOn,
  originalAskFile,
  readOriginalAsk,
  saveOriginalAsk,
  scopeTerms
} from "../src/loop/briefScope.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { claudeHarness } from "../src/loop/harness/index.js";
import type { LoadedPlugin } from "../src/loop/plugins.js";
import { listProjectSkills } from "../src/loop/skills.js";
import { resumeBrief, resumeRefusal } from "../src/loop/tick.js";
import { STARTUP_SAMPLE_CARD, STARTUP_SAMPLE_PLAN } from "../src/loop/startupSample.js";
import type { LoopProject, LoopTask, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-brief-scope-"));
  temporary.push(dir);
  return dir;
}

const SESSION = "0f9e6c1a-3b2d-4c5e-8f70-112233445566";

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  canResume(): string | null {
    return null;
  }
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    const id = `w${this.started.length}`;
    this.results.set(id, null);
    return { id, sessionId: request.resume?.sessionId ?? SESSION };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.results.get(handle.id) ?? null;
  }
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

/** A repository with three skills and a memory index, one of whose notes is missing. */
function repo(): string {
  const dir = tempDir();
  const skill = (name: string, description: string) => {
    mkdirSync(path.join(dir, ".agents/skills", name), { recursive: true });
    writeFileSync(path.join(dir, ".agents/skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\nBody.\n`);
  };
  skill("email-templates", "Change the confirmation and reminder email templates, their sender and the practice name they show.");
  skill("deploy-workers", "Deploy Cloudflare Workers to production.");
  skill("release-manager", "Manage a milestone's acceptance evidence.");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  for (const file of ["notes-to-self.md", "email.md", "billing.md"]) writeFileSync(path.join(dir, "docs", file), "# note\n");
  writeFileSync(path.join(dir, "docs/INDEX.md"), [
    "# PPN: project memory",
    "",
    "This file indexes the project's notes.",
    "",
    "## Start here",
    "",
    "- [notes-to-self.md](notes-to-self.md): verified fixes for recurring failures.",
    "- [billing.md](billing.md): invoices and Stripe payouts.",
    "",
    "## Email",
    "",
    "- [email.md](email.md): how the confirmation email templates render the practice name.",
    "- [gone.md](gone.md): the old confirmation email archive, practice name history."
  ].join("\n"));
  return dir;
}

function setup(env: NodeJS.ProcessEnv = { ARCADIA_LEAN_BRIEF: "1" }) {
  const state = tempDir();
  const api = new LoopApi(state, env, () => new Date("2027-01-01T17:00:00Z"));
  const repoPath = repo();
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
  return { api, launcher, deps, state, repoPath };
}

const ASK = {
  title: "Use the practice's name in the confirmation email",
  acceptance: ["The confirmation email shows the practice's own name", "A test checks the name in the email"],
  persona: "ellis" as const,
  ask: "The confirmation email shows our company name. Can you fix it?"
};

function benchmark(env: NodeJS.ProcessEnv = {}) {
  const api = new LoopApi(tempDir(), env, () => new Date("2027-01-01T17:00:00Z"));
  api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: repo() });
  api.store.updateProject("arcadia", (project) => { project.settings.maxConcurrent = 3; });
  const plan = api.addPlan("arcadia", { title: STARTUP_SAMPLE_PLAN, outcome: "Compare paired startup samples." });
  api.setPlanStatus("arcadia", plan.id, "paused");
  const task = (persona: LoopTask["persona"] = "ellis") => api.addTask("arcadia", { ...ASK, planId: plan.id, persona });
  const launcher = new FakeLauncher();
  const spendCheck = vi.fn<NonNullable<Parameters<LoopApi["launchStartupSample"]>[4]["spendCheck"]>>(() => ({ ok: true }));
  const vote = (optionId: string, by: "operator" | "arcadia" = "operator") => api.store.updateCards((file) => {
    file.cards = [{
      id: STARTUP_SAMPLE_CARD, project: "arcadia", taskId: null, kind: "needs-you",
      questionKey: "lean-brief-live-sampling", title: "Sample?", body: "", links: [], options: [],
      recommended: "a", createdAt: "2027-01-01T16:00:00Z", batchId: null,
      answer: { optionId, by, note: null, answeredAt: "2027-01-01T16:01:00Z" }
    }];
  });
  const launch = (taskId: string, slot: string) => api.launchStartupSample(taskId, slot, claudeHarness,
    { model: "sonnet", effort: "low", request: ASK.ask }, { launcher, spendCheck });
  return { api, task, plan, launcher, spendCheck, vote, launch };
}

describe("bounded startup benchmark launches", () => {
  it("requires the operator's exact answer and a clear spend check for the pinned provider and model", async () => {
    const { task, launch, vote, launcher, spendCheck } = benchmark();
    const { id } = task();
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("option a");
    vote("b");
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("option a");
    vote("a", "arcadia");
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("option a");
    expect(spendCheck).not.toHaveBeenCalled();
    vote("a");
    spendCheck.mockReturnValueOnce({ ok: false, reason: "Spend check refused" });
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("Spend check refused");
    expect(spendCheck).toHaveBeenCalledExactlyOnceWith("claude", "sonnet");
    expect(launcher.started).toEqual([]);
  });

  it.each([{}, { ARCADIA_LEAN_BRIEF: "1" }])("scopes the variant to one claim with host environment %j", async (env) => {
    const { task, launch, vote, launcher, api } = benchmark(env);
    vote("a");
    const current = task();
    const lean = task();
    await expect(api.launchTask("arcadia", current.id, { launcher, provider: "claude", spendCheck: () => ({ ok: true }) })).rejects.toThrow("explicit benchmark slot");
    await launch(current.id, "multi-1-current-1");
    await launch(lean.id, "multi-1-lean-1");
    expect(launcher.started.map((run) => run.startup?.briefVariant)).toEqual(["current", "lean"]);
    expect(launcher.started[0].startup?.request).toBeTruthy();
    expect(launcher.started[1].startup?.request).toBe(launcher.started[0].startup?.request);
    for (const run of launcher.started) {
      expect(run.task.modelChoice).toEqual({ model: "sonnet", effort: "low" });
      expect(run.resume).toBeUndefined();
      expect(run.brief).toContain("Do not push, open a pull request");
    }
    expect(api.getProject("arcadia").tasks[0].modelChoice).toBeUndefined();
    expect(leanBriefOn(env)).toBe(env.ARCADIA_LEAN_BRIEF === "1");
  });

  it("retains failed claims, refuses duplicate or out-of-range slots, and prevents restarts", async () => {
    const { task, launch, vote, launcher, api } = benchmark();
    vote("a");
    const { id } = task();
    vi.spyOn(launcher, "start").mockRejectedValueOnce(new Error("Preflight refused"));
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("Preflight refused");
    const failed = api.getProject("arcadia").tasks.find((item) => item.id === id)!;
    expect(failed.attempts[0]).toMatchObject({ requestKey: "startup-sample-build-1-current-1", outcome: "failed" });
    expect(resumeRefusal(failed)).toMatch(/cannot be resumed/);
    await expect(launch(id, "build-1-lean-1")).rejects.toThrow("fresh isolated task");
    await expect(launch(task().id, "build-1-current-1")).rejects.toThrow("claimed attempt");
    await expect(launch(task().id, "build-4-current-1")).rejects.toThrow("startup sample slot");
    await expect(launch(task().id, "build-1-current-2")).rejects.toThrow("startup sample slot");
    await expect(launch(task().id, "multi-1-current-2")).rejects.toThrow("requires mira");
  });

  it("refuses a task outside the paused sample plan and refuses an exhausted attempt allowance", async () => {
    const { task, launch, vote, launcher, api, plan } = benchmark();
    vote("a");
    const { id } = task();
    api.setPlanStatus("arcadia", plan.id, "approved");
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("paused benchmark plan");
    api.setPlanStatus("arcadia", plan.id, "paused");
    api.store.updateProject("arcadia", (project) => { project.settings.maxAttempts = 0; });
    await expect(launch(id, "build-1-current-1")).rejects.toThrow("attempt cap");
    expect(launcher.started).toEqual([]);
  });

  it("uses the daily cap, counts both parallel members, and refuses a nineteenth claim", async () => {
    const { task, launch, vote, launcher, api } = benchmark();
    vote("a");
    const build = task();
    const investigation = task("mira");
    api.store.updateProject("arcadia", (project) => { project.settings.maxStartsPerDay = 2; });
    await Promise.all([launch(build.id, "multi-1-current-1"), launch(investigation.id, "multi-1-current-2")]);
    expect(launcher.started).toHaveLength(2);
    await expect(launch(task().id, "multi-1-lean-1")).rejects.toThrow("daily cap reached");
    api.store.updateProject("arcadia", (project) => {
      const first = project.tasks[0].attempts[0];
      for (let pair = 1; pair <= 3; pair += 1) {
        for (const variant of ["current", "lean"]) {
          for (const sample of ["investigate", "build"]) {
            project.tasks[0].attempts.push({ ...first, requestKey: `startup-sample-${sample}-${pair}-${variant}-1` });
          }
        }
      }
      for (const pair of [2, 3]) {
        for (const member of [1, 2]) {
          project.tasks[0].attempts.push({ ...first, requestKey: `startup-sample-multi-${pair}-current-${member}` });
        }
      }
    });
    await expect(launch(task().id, "multi-1-lean-1")).rejects.toThrow("cap of 18 starts");
    expect(launcher.started).toHaveLength(2);
  });
});

const FILLER = Array.from({ length: 45 }, (_, i) => `Background story paragraph ${i + 1} about the garden and the weather in spring, with flowers blooming everywhere.`);
const RESTRICTION = "Never change the sender address; both fixes must keep it as it is today.";
const LONG = [
  "Two fixes for the emails: use the practice's name in the confirmation email, and fix the reminder email's date format.",
  ...FILLER,
  RESTRICTION
].join("\n\n");

const REQUIRED = [
  "## You are a loop worker",
  "Everything else in those files still binds you: coding, testing, safety and secrecy rules.",
  "Never merge or message anyone.",
  "an existing project helper or pattern, a standard-library or platform feature, an installed dependency, then new code",
  "add one focused regression test or self-check that would catch a specific failure",
  "Acceptance criteria (prove each one):",
  "## How to finish",
  "Attempt id: "
];

describe("the task-scoped brief (criterion 1: deterministic selection downstream of dispatch)", () => {
  it("is off by default and on only by its switch; unset is the rollback", () => {
    expect(leanBriefOn({})).toBe(false);
    expect(leanBriefOn({ ARCADIA_LEAN_BRIEF: "0" })).toBe(false);
    expect(leanBriefOn({ ARCADIA_LEAN_BRIEF: "1" })).toBe(true);
    expect(leanBriefOn({ ARCADIA_LEAN_BRIEF: "on" })).toBe(true);
  });

  it("a direct start lists the matching skills and notes, keeps every required part, and carries the current brief as its fallback", async () => {
    const { api, launcher, deps } = setup();
    const { task } = await api.startConversationTask("ppn", {
      ...ASK, conversationIdea: { messageId: "idea-1", context: "Use this layout.\n\nasset:ppn/chat/layout.png" }
    }, deps);
    const request = launcher.started[0];
    const lean = request.brief;
    for (const part of REQUIRED) expect(lean).toContain(part);
    expect(lean).toContain("1. The confirmation email shows the practice's own name");
    expect(lean).toContain("2. A test checks the name in the email");
    // A short request is quoted whole, as the current brief quotes it.
    expect(lean).toContain("## What the operator asked, in their words\n> The confirmation email shows our company name. Can you fix it?");
    expect(api.originalRequest("ppn", task.id)).toBe(ASK.ask);
    const savedContext = "## Saved conversation and pictures\n> Use this layout.\n> \n> asset:ppn/chat/layout.png";
    expect(lean).toContain(savedContext);
    expect(request.fallback?.brief).toContain(savedContext);
    // Skills: the matching one, the others counted.
    expect(lean).toContain("- email-templates: Change the confirmation");
    expect(lean).not.toContain("- deploy-workers:");
    expect(lean).toContain("2 other skills in .agents/skills/ don't match this task's words");
    // Memory: notes-to-self always, the matching note, not the billing one nor the missing one.
    expect(lean).toContain("- [notes-to-self.md](notes-to-self.md)");
    expect(lean).toContain("- [email.md](email.md)");
    expect(lean).not.toContain("billing.md");
    expect(lean).not.toContain("gone.md");
    expect(lean).toContain("2 other notes in docs/INDEX.md don't match");
    // The fallback is the current brief, whole.
    expect(request.fallback?.brief).toContain("- deploy-workers: Deploy Cloudflare Workers");
    expect(request.fallback?.brief).toContain("billing.md");
    for (const part of REQUIRED) expect(request.fallback?.brief).toContain(part);
    expect(request.fallback?.references).toEqual([".agents/skills/email-templates/SKILL.md", "docs/INDEX.md", "docs/notes-to-self.md", "docs/email.md"]);
    expect(request.startup).toMatchObject({ briefVariant: "lean" });
    expect(Buffer.byteLength(lean)).toBeLessThan(Buffer.byteLength(request.fallback!.brief));
    expect(task.status).toBe("running");
  });

  it("is deterministic: the same task and repository give the same selection", () => {
    const { repoPath } = setup();
    const project = { slug: "ppn", repoPath, memoryIndex: "docs/INDEX.md", tasks: [] } as unknown as LoopProject;
    const task = { id: "task_1", title: ASK.title, acceptance: ASK.acceptance, dependsOn: [], attempts: [], planId: "p" } as unknown as LoopTask;
    const input = { project, task, stateDir: tempDir(), env: { ARCADIA_LEAN_BRIEF: "1" }, skills: listProjectSkills(repoPath), memoryIndex: readFileSync(path.join(repoPath, "docs/INDEX.md"), "utf8"), planWords: ["Emails", "Right names"] };
    expect(chooseScope(input)).toEqual(chooseScope(input));
  });

  it("keeps a skill the operator names, however little else matches, and the plugin-selected skill", async () => {
    const { api, launcher, deps, repoPath } = setup();
    await api.startConversationTask("ppn", { ...ASK, ask: "Fix the confirmation email's name. Follow the deploy-workers skill when you ship it." }, deps);
    expect(launcher.started[0].brief).toContain("- deploy-workers: Deploy Cloudflare Workers");
    expect(launcher.started[0].brief).toContain("- email-templates:");
    expect(launcher.started[0].brief).not.toContain("- release-manager:");
    // A plugin's skills and its chosen one stay whole in the lean brief.
    const project = api.getProject("ppn");
    const task = { ...project.tasks[0], plugin: { id: "mail", skill: "send-test" } };
    const plugin = { id: "mail", title: "Mail", rules: null, connections: [], skills: [{ name: "send-test", description: "Send a test email.", file: "/plugins/mail/skills/send-test/SKILL.md", text: "" }] } as unknown as LoadedPlugin;
    const choice = chooseScope({ project, task, stateDir: api.store.stateDir, env: { ARCADIA_LEAN_BRIEF: "1" }, skills: listProjectSkills(repoPath), memoryIndex: readFileSync(path.join(repoPath, "docs/INDEX.md"), "utf8"), planWords: [] });
    if (choice.variant !== "lean") throw new Error("expected lean");
    const brief = buildPersonaBrief({ project, plan: project.plans[0], task, attemptId: "att_1", plugins: [plugin], scope: choice.scope });
    expect(brief).toContain("The operator started this task from a plugin. Read /plugins/mail/skills/send-test/SKILL.md first and follow it.");
  });
});

describe("the operator's whole request (criterion 2)", () => {
  it("keeps the original beyond the 4,000-character clip, readable by its owner only", async () => {
    const { api, deps, state } = setup();
    const { task } = await api.startConversationTask("ppn", { ...ASK, ask: LONG }, deps);
    expect(LONG.length).toBeGreaterThan(ASK_CLIP);
    expect(LONG.indexOf(RESTRICTION)).toBeGreaterThan(ASK_CLIP);
    expect(task.ask).toHaveLength(ASK_CLIP);
    expect(task.ask).not.toContain(RESTRICTION);
    expect(task.askOriginal).toMatchObject({ chars: LONG.length });
    const file = originalAskFile(state, "ppn", task.id);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(api.originalRequest("ppn", task.id, {})).toBe(LONG);
  });

  it("parallel tasks from one request each get their passages and the shared restriction after character 4,000", async () => {
    const { api, launcher, deps } = setup();
    api.updateSettings("ppn", { maxConcurrent: 2 });
    const first = await api.startConversationTask("ppn", { ...ASK, ask: LONG }, deps);
    const second = await api.startConversationTask("ppn", { title: "Fix the reminder email's date format", acceptance: ["The reminder email shows the date as 1 January 2027", "A test checks the reminder date format"], persona: "ellis", ask: LONG }, deps);
    const [a, b] = launcher.started.map((request) => request.brief);
    for (const brief of [a, b]) {
      expect(brief).toContain(`> ${RESTRICTION}`);
      expect(brief).toContain("> Two fixes for the emails: use the practice's name in the confirmation email, and fix the reminder email's date format.");
      expect(brief).not.toContain("garden");
      expect(brief).toContain(`the whole request (${LONG.length} characters)`);
    }
    expect(a).toContain(`\`arcadia loop request ppn ${first.task.id}\``);
    expect(b).toContain(`\`arcadia loop request ppn ${second.task.id}\``);
    // The second knows the first is another worker's.
    expect(b).toContain("## Other tasks from the same request");
    expect(b).toContain(`- "${ASK.title}" (running), another worker's`);
    // The current brief, as the fallback, still has only the clipped words and no restriction.
    expect(launcher.started[0].fallback?.brief).not.toContain(RESTRICTION);
  });

  it("selects verbatim paragraphs: restrictions first, then task matches, in their order", () => {
    const passages = askPassages(LONG, scopeTerms(ASK.title, ...ASK.acceptance));
    expect(passages.complete).toBe(false);
    expect(passages.passages.at(-1)).toBe(RESTRICTION);
    for (const passage of passages.passages) expect(LONG).toContain(passage);
    expect(askPassages("Short and whole.", new Set()).passages).toEqual(["Short and whole."]);
  });

  it("refuses another project's worker, an unknown run and a copy that doesn't match; the operator and the project's own worker may read", async () => {
    const { api, deps, state } = setup();
    const { task } = await api.startConversationTask("ppn", { ...ASK, ask: LONG }, deps);
    const run = (id: string, project: string) => {
      mkdirSync(path.join(state, "runs", id), { recursive: true });
      writeFileSync(path.join(state, "runs", id, "meta.json"), JSON.stringify({ project }));
    };
    run("wrk_own", "ppn");
    run("wrk_other", "shop");
    expect(api.originalRequest("ppn", task.id, { ARCADIA_LOOP_WORKER: "wrk_own" })).toBe(LONG);
    expect(() => api.originalRequest("ppn", task.id, { ARCADIA_LOOP_WORKER: "wrk_other" })).toThrow(/another project/);
    expect(() => api.originalRequest("ppn", task.id, { ARCADIA_LOOP_WORKER: "wrk_gone" })).toThrow(/can't be read/);
    expect(() => api.originalRequest("ppn", task.id, { ARCADIA_LOOP_WORKER: "../wrk_own" })).toThrow(/run id/);
    writeFileSync(originalAskFile(state, "ppn", task.id), `${LONG} tampered`);
    expect(() => api.originalRequest("ppn", task.id, {})).toThrow(/doesn't match/);
  });

  it("a worker may retrieve it without a card", async () => {
    const { DEFAULT_WORKER_ALLOW } = await import("../src/loop/harness/policy.js");
    expect(DEFAULT_WORKER_ALLOW).toContain("Bash(arcadia loop request:*)");
  });
});

describe("the current brief as the fallback (criterion 3)", () => {
  function scopeFor(task: Partial<LoopTask>, { env = { ARCADIA_LEAN_BRIEF: "1" }, stateDir = tempDir(), others = [] as Partial<LoopTask>[] } = {}) {
    const repoPath = repo();
    const full = { id: "task_1", title: ASK.title, acceptance: ASK.acceptance, dependsOn: [], attempts: [], planId: "p", status: "ready", ...task } as LoopTask;
    const project = { slug: "ppn", repoPath, memoryIndex: "docs/INDEX.md", tasks: [full, ...others] } as unknown as LoopProject;
    return chooseScope({ project, task: full, stateDir, env, skills: listProjectSkills(repoPath), memoryIndex: readFileSync(path.join(repoPath, "docs/INDEX.md"), "utf8"), planWords: [] });
  }

  it("falls back when off, when the scope is ambiguous and when a source is missing", () => {
    expect(scopeFor({}, { env: {} })).toEqual({ variant: "current", fallback: "off" });
    expect(scopeFor({}, { env: { ARCADIA_LEAN_BRIEF: "0" } })).toEqual({ variant: "current", fallback: "off" });
    expect(scopeFor({ title: "Fix it", acceptance: ["Done"] })).toEqual({ variant: "current", fallback: "ambiguous-scope" });
    expect(scopeFor({ acceptance: [] })).toEqual({ variant: "current", fallback: "ambiguous-scope" });
    // A clipped request with no stored original, a stored original that is gone, and a dependency that isn't in the project.
    expect(scopeFor({ ask: "x".repeat(ASK_CLIP) })).toEqual({ variant: "current", fallback: "missing-source" });
    expect(scopeFor({ ask: "x", askOriginal: { chars: 5000, sha: "0".repeat(64) } })).toEqual({ variant: "current", fallback: "missing-source" });
    expect(scopeFor({ dependsOn: ["task_gone"] })).toEqual({ variant: "current", fallback: "missing-source" });
    expect(scopeFor({}).variant).toBe("lean");
  });

  it("falls back at launch for an unsupported harness or a reference missing at the launched revision", () => {
    const cwd = repo();
    const request = { fallback: { references: [".agents/skills/email-templates/SKILL.md", "docs/email.md"] } };
    expect(launchFallback(request, "claude", false, cwd)).toBeNull();
    expect(launchFallback(request, "codex", false, cwd)).toBeNull();
    expect(launchFallback(request, "opencode", false, cwd)).toBe("unsupported-harness");
    expect(launchFallback(request, "claude", true, cwd)).toBe("unsupported-harness");
    rmSync(path.join(cwd, "docs/email.md"));
    expect(launchFallback(request, "claude", false, cwd)).toBe("missing-reference");
    expect(launchFallback({}, "claude", false, cwd)).toBeNull();
    expect(launchFallback({ ...request, resume: {} }, "opencode", false, cwd)).toBeNull();
  });

  it("the launcher sends the current brief and records why", async () => {
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null, worktree: false, command: ["true"] });
    const stamp = { dispatchedAt: new Date().toISOString(), contextMs: 1, queuedSince: null, launchedBy: "operator" as const, persona: "ellis", request: null, briefVariant: "lean" as const };
    const { id } = await launcher.start({ project: { slug: "ppn", repoPath: repo() } as never, plan: {} as never, task: { id: "task_1" } as never, attemptId: "att_1", brief: "LEAN", fallback: { brief: "CURRENT", references: [] }, startup: stamp });
    // start returns while the detached shell is still writing into the temporary run directory.
    const exit = path.join(runs, id, "exit");
    await expect.poll(() => existsSync(exit) ? readFileSync(exit, "utf8").trim() : null).toBe("0");
    expect(readFileSync(path.join(runs, id, "brief.md"), "utf8")).toBe("CURRENT");
    const meta = JSON.parse(readFileSync(path.join(runs, id, "meta.json"), "utf8"));
    expect(meta.startup).toMatchObject({ briefVariant: "current", briefFallback: "unsupported-harness", briefBytes: 7 });
    // Its last write: the folder can go once the worker is done with it.
    await vi.waitFor(() => expect(existsSync(path.join(runs, id, "exit"))).toBe(true), { timeout: 20_000 });
  });

  it("with the switch off, nothing changes: the current brief, no fallback, and the stamp says why", async () => {
    const { api, launcher, deps } = setup({});
    await api.startConversationTask("ppn", ASK, deps);
    const request = launcher.started[0];
    expect(request.fallback).toBeUndefined();
    expect(request.startup).toMatchObject({ briefVariant: "current", briefFallback: "off" });
    expect(request.brief).toContain("- deploy-workers: Deploy Cloudflare Workers");
    expect(request.brief).toContain("billing.md");
  });
});

describe("starts, resumes and routing (criterion 4)", () => {
  it("a queued start and a dependent assignment: the dependent names what it waits on", async () => {
    const { api, launcher, deps } = setup({ ARCADIA_LOOP: "1", ARCADIA_LEAN_BRIEF: "1" });
    api.setEnabled(true);
    const plan = api.addPlan("ppn", { title: "Emails that say who sent them", outcome: "Every email names the practice." });
    const first = api.addTask("ppn", { planId: plan.id, title: "Add the practice name to the email template data", acceptance: ["The email template data carries the practice name"], persona: "ellis" });
    const then = api.addTask("ppn", { planId: plan.id, title: "Show the practice name in the confirmation email", acceptance: ["The confirmation email shows the practice name from the template data"], persona: "ellis", dependsOn: [first.id] });
    api.setPlanStatus("ppn", plan.id, "approved");
    await api.tick(deps);
    expect(launcher.started.map((request) => request.task.id)).toEqual([first.id]);
    expect(launcher.started[0].startup).toMatchObject({ briefVariant: "lean", launchedBy: "loop" });
    expect(launcher.started[0].brief).toContain("- email-templates:");
    launcher.finish(1, { kind: "done", summary: "Added", links: ["https://example.com/report/1"] });
    await api.tick(deps);
    await api.tick(deps);
    const dependent = launcher.started.find((request) => request.task.id === then.id);
    expect(dependent?.brief).toContain("## What this task waits on");
    expect(dependent?.brief).toContain(`- "${first.title}" (done): https://example.com/report/1`);
    expect(dependent?.startup?.briefVariant).toBe("lean");
  });

  it("a native resume gets only the operator's message, never a scoped brief", async () => {
    const { api, launcher, deps } = setup();
    const { task } = await api.startConversationTask("ppn", ASK, deps);
    launcher.finish(1, { kind: "done", summary: "Built", links: [] });
    await api.pollWorkers(deps);
    const resumed = await api.resumeTask("ppn", task.id, "Also check the reminder email.", deps);
    const request = launcher.started[1];
    expect(request.resume).toEqual({ sessionId: SESSION, workerId: "w1" });
    expect(request.fallback).toBeUndefined();
    expect(request.brief).toBe(resumeBrief("Also check the reminder email.", resumed.attemptId));
    expect(request.startup?.briefVariant).toBe("current");
    expect(request.startup?.briefFallback).toBeUndefined();
  });

  it("routing and dispatch are the same with the switch on or off", async () => {
    async function scenario(env: NodeJS.ProcessEnv) {
      const { api, launcher, deps } = setup({ ARCADIA_LOOP: "1", ...env });
      api.setEnabled(true);
      api.updateSettings("ppn", { maxConcurrent: 3 });
      // The coordinator leaves the persona to the loop's routing here.
      await api.startConversationTask("ppn", { ...ASK, persona: undefined }, deps);
      await api.startConversationTask("ppn", { title: "Investigate why reminder emails arrive late", acceptance: ["The cause of the late reminder emails is named with evidence"], ask: "Why are reminders late?" }, deps);
      const investigation = launcher.started[1].brief;
      expect(investigation).toContain("Do not change code or push.");
      expect(investigation).not.toContain("When changing code, read the affected code and its callers first.");
      expect(investigation).not.toContain("add one focused regression test or self-check");
      const plan = api.addPlan("ppn", { title: "Queue", outcome: "Queued work." });
      api.addTask("ppn", { planId: plan.id, title: "Tidy the email template folder", acceptance: ["The email template folder has one file per template"], persona: "ellis" });
      api.setPlanStatus("ppn", plan.id, "approved");
      await api.tick(deps);
      return {
        starts: launcher.started.map((request) => ({ title: request.task.title, persona: request.task.persona, agent: request.agent ?? null, prior: request.prior ?? null, resume: request.resume ?? null, launchedBy: request.startup?.launchedBy, queued: request.startup?.queuedSince ?? null, request: request.startup?.request ?? null })),
        tasks: api.getProject("ppn").tasks.map((task) => ({ title: task.title, persona: task.persona, status: task.status, attempts: task.attempts.length, launchedBy: task.attempts[0]?.launchedBy ?? null }))
      };
    }
    const off = await scenario({});
    const on = await scenario({ ARCADIA_LEAN_BRIEF: "1" });
    expect(on).toEqual(off);
    expect(off.starts).toHaveLength(3);
    expect(off.tasks.find((task) => task.title.startsWith("Investigate"))?.persona).toBe("mira");
  });

  it("stores nothing for a task with no request, and reads a short unclipped request as it is", () => {
    const stateDir = tempDir();
    const project = { slug: "ppn", tasks: [{ id: "t1", ask: "Short." }, { id: "t2" }] } as unknown as LoopProject;
    expect(readOriginalAsk(stateDir, project, "t1", null)).toBe("Short.");
    expect(() => readOriginalAsk(stateDir, project, "t2", null)).toThrow(/keeps no stored request/);
    expect(existsSync(path.join(stateDir, "requests"))).toBe(false);
    const ref = saveOriginalAsk(stateDir, "ppn", "t3", "Whole.");
    expect(ref).toMatchObject({ chars: 6 });
  });
});
