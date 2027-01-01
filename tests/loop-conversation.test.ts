import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-convo-"));
  temporary.push(dir);
  return dir;
}

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  fail = false;
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    if (this.fail) throw new Error("claude isn't installed");
    this.started.push(request);
    return { id: `w${this.started.length}` };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return null;
  }
}

function setup() {
  const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-11T17:00:00Z"));
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir() });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
  return { api, launcher, deps };
}

const ASK = {
  title: "Use the practice's name in the confirmation email",
  acceptance: ["The email shows the practice's own name", "A test checks the name"],
  persona: "ellis" as const,
  ask: "The confirmation email shows our company name. Can you fix it?"
};

describe("work from the Project conversation", () => {
  it("replays the same idea across concurrent callers and after the worker has finished", async () => {
    const { api, launcher, deps } = setup();
    const input = { ...ASK, conversationIdea: { messageId: "idea-1", context: "Use the teal layout.\n\nasset:ppn/chat/layout.png" } };
    const [first, second] = await Promise.all([api.startConversationTask("ppn", input, deps), api.startConversationTask("ppn", input, deps)]);
    expect(first.task.id).toBe(second.task.id);
    expect(launcher.started).toHaveLength(1);
    expect(launcher.started[0].brief).toContain("> Use the teal layout.\n> \n> asset:ppn/chat/layout.png");
    const terminal = { ...deps, launcher: { ...launcher, name: launcher.name, start: launcher.start.bind(launcher), poll: async () => ({ kind: "done" as const, summary: "Completed." }) } };
    await api.pollWorkers(terminal);
    expect(api.getProject("ppn").tasks[0].status).toBe("done");
    api.turnOff("bed");
    expect((await api.startConversationTask("ppn", input, deps)).task.id).toBe(first.task.id);
    expect(api.getProject("ppn").tasks).toHaveLength(1);
    expect(launcher.started).toHaveLength(1);
  });

  it("starts one worker at once, in a paused plan the ticks never start", async () => {
    const { api, launcher, deps } = setup();
    const { task, launch } = await api.startConversationTask("ppn", ASK, deps);
    expect(launcher.started).toHaveLength(1);
    expect(launch.persona).toBe("ellis");
    expect(task).toMatchObject({ title: ASK.title, status: "running", acceptance: ASK.acceptance, ask: ASK.ask });
    expect(task.attempts[0].launchedBy).toBe("operator");
    const plan = api.getProject("ppn").plans.find((p) => p.id === task.planId)!;
    expect(plan).toMatchObject({ title: "From the conversation", status: "paused", source: { kind: "conversation" } });
    // The worker reads the operator's words, quoted, beside its criteria.
    expect(launcher.started[0].brief).toContain("## What the operator asked, in their words\n> The confirmation email shows our company name. Can you fix it?");
    expect(launcher.started[0].brief).toContain("1. The email shows the practice's own name");
    // A second ask lands in the same plan (the one-worker cap is the operator's to raise).
    await expect(api.startConversationTask("ppn", ASK, deps)).rejects.toThrow(/1 of 1 workers running/);
    api.updateSettings("ppn", { maxConcurrent: 2 });
    const second = await api.startConversationTask("ppn", { ...ASK, title: "Check the reminder email too", persona: null }, deps);
    expect(second.task.planId).toBe(task.planId);
  });

  it("keeps every hand-launch rail and leaves nothing behind on a refusal", async () => {
    const { api, deps, launcher } = setup();
    await expect(api.startConversationTask("ppn", { ...ASK, acceptance: [" "] }, deps)).rejects.toThrow(/acceptance criterion/);
    await expect(api.startConversationTask("ppn", { ...ASK, ask: "" }, deps)).rejects.toThrow(/operator's words/);
    await expect(api.startConversationTask("ppn", { ...ASK, persona: "hal" as never }, deps)).rejects.toThrow(/Unknown persona/);
    await expect(api.startConversationTask("ppn", ASK, { ...deps, spendCheck: () => ({ ok: false as const, reason: "Spend guard: risk." }) })).rejects.toThrow(/risk/);
    api.turnOff("bed");
    await expect(api.startConversationTask("ppn", ASK, deps)).rejects.toThrow(/OFF switch/);
    api.turnOn();
    api.updateSettings("ppn", { paused: true });
    await expect(api.startConversationTask("ppn", ASK, deps)).rejects.toThrow(/paused/);
    api.updateSettings("ppn", { paused: false });
    expect(api.getProject("ppn").tasks).toHaveLength(0);

    launcher.fail = true;
    const failed = await api.startConversationTask("ppn", ASK, deps);
    // A worker that failed to start is a card in front of the operator, like any hand launch, and the result says so.
    expect(failed).toMatchObject({ launch: null, failure: expect.stringContaining("claude isn't installed"), task: { status: "needs-you" } });
    expect(api.getProject("ppn").tasks.map((t) => t.status)).toEqual(["needs-you"]);
  });

  it("starts a task again after its card, and never starts the same ask twice", async () => {
    const { api, launcher, deps } = setup();
    launcher.fail = true;
    const { task } = await api.startConversationTask("ppn", ASK, deps);
    // Asked again while it waits on its card: no second task.
    launcher.fail = false;
    await expect(api.startConversationTask("ppn", { ...ASK, title: ASK.title.toUpperCase() }, deps)).rejects.toThrow(/already waiting/);
    await expect(api.restartConversationTask("ppn", task.id, deps)).rejects.toThrow(/answer the card first/);
    api.answerCard(api.getProject("ppn").tasks[0].openCardId!, { optionId: "retry" });
    const again = await api.restartConversationTask("ppn", task.id, deps);
    expect(again).toMatchObject({ failure: null, task: { id: task.id, status: "running" } });
    expect(launcher.started).toHaveLength(1);
    expect(api.getProject("ppn").tasks).toHaveLength(1);
  });

  it("stops only conversation tasks, and never while the worker is starting", async () => {
    const { api, deps } = setup();
    const { task } = await api.startConversationTask("ppn", ASK, deps);
    const stopper = { ...deps, launcher: Object.assign(deps.launcher, { stop: async () => true }) };
    // A task from another plan isn't the conversation's to stop.
    const other = api.addPlan("ppn", { title: "Governed", outcome: "x" });
    const governed = api.addTask("ppn", { planId: other.id, title: "Governed work", acceptance: ["x"] });
    await expect(api.stopConversationTask("ppn", governed.id, stopper)).rejects.toThrow(/wasn't started from the conversation/);
    // Mid-start (claimed, no worker yet) the stop waits for the worker instead of orphaning it.
    const store = (api as unknown as { store: { updateProject: (s: string, f: (p: { tasks: { id: string; attempts: { workerId: string | null }[] }[] }) => void, at: Date) => void } }).store;
    store.updateProject("ppn", (p) => (p.tasks.find((t) => t.id === task.id)!.attempts.at(-1)!.workerId = null), new Date());
    await expect(api.stopConversationTask("ppn", task.id, stopper)).rejects.toThrow(/still starting/);
    store.updateProject("ppn", (p) => (p.tasks.find((t) => t.id === task.id)!.attempts.at(-1)!.workerId = "w1"), new Date());
    const stopped = await api.stopConversationTask("ppn", task.id, stopper);
    expect(stopped.status).toBe("skipped");
    await expect(api.stopConversationTask("ppn", task.id, stopper)).rejects.toThrow(/already set aside/);
  });

  it("lets the coordinator ask a question as a card, once", () => {
    const { api } = setup();
    const input = {
      question: "Which email should change first?",
      body: "Both emails show the company name.",
      options: [
        { label: "Confirmation", consequence: "Ellis fixes the confirmation email first." },
        { label: "Reminder", consequence: "Ellis fixes the reminder email first." }
      ],
      recommended: 0
    };
    const first = api.raiseCoordinatorCard("ppn", input);
    expect(first).toMatchObject({ kind: "raised", card: { kind: "needs-you", taskId: null, title: input.question, recommended: "o1", options: [{ id: "o1", label: "Confirmation" }, { id: "o2" }] } });
    expect(api.raiseCoordinatorCard("ppn", { ...input, question: "Which  email should change FIRST?" })).toMatchObject({ kind: "reused-open", card: { id: first.card.id } });
    api.answerCard(first.card.id, { optionId: "o2" });
    expect(api.raiseCoordinatorCard("ppn", input)).toMatchObject({ kind: "already-answered", answer: { optionId: "o2" } });
    expect(() => api.raiseCoordinatorCard("ppn", { ...input, options: input.options.slice(0, 1) })).toThrow(/two to four/);
    expect(() => api.raiseCoordinatorCard("ppn", { ...input, question: "Another?", recommended: 5 })).toThrow(/recommended/);
    expect(() => api.raiseCoordinatorCard("nope", input)).toThrow();
  });
});
