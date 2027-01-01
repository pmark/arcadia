import { describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { About, ConversationMessage } from "../src/contract/operator.ts";
import { readCoordinatorEvents } from "../src/contract/coordinator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, createEchoRuntime, type CoordinatorRuntime } from "./coordinator.ts";
import { createCoordinatorActions, type PullRequests } from "./coordinatorActions.ts";
import type { ReviewGate } from "./reviewGate.ts";
import { operatorAppHandler } from "./host.ts";

const SLUG = "ppn";
const GENERAL: About = { kind: "topic", id: "general" };

function chat(runtime: CoordinatorRuntime) {
  const log: ConversationMessage[] = [];
  const source = createFixtureSource();
  const coordinator = createCoordinatorChat({ source, log: { append: (m) => void log.push(m) }, runtime });
  return { source, coordinator, log };
}

async function turn(runtime: CoordinatorRuntime, body: { text: string; about?: About }) {
  const s = chat(runtime);
  const server = createServer(operatorAppHandler({ source: s.source, coordinator: s.coordinator, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/projects/${SLUG}/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.body) for await (const _ of readCoordinatorEvents(res.body)) void _;
    return s.log;
  } finally {
    server.close();
  }
}

const failing: CoordinatorRuntime = {
  async *turn() {
    yield { kind: "error", message: "model unavailable" };
  }
};

describe("the host writes about on what Rowan says", () => {
  it("puts the operator's words and Rowan's reply in the thread asked about", async () => {
    const taskId = (await createFixtureSource().project(SLUG)).tasks[0].id;
    const log = await turn(createEchoRuntime({ delayMs: 0 }), { text: "How is this going?", about: { kind: "task", id: taskId } });
    expect(log.map((m) => [m.from.kind, m.about])).toEqual([
      ["operator", { kind: "task", id: taskId }],
      ["persona", { kind: "task", id: taskId }]
    ]);
  });

  it("puts a turn that names nothing in General", async () => {
    const log = await turn(createEchoRuntime({ delayMs: 0 }), { text: "Anything new?" });
    expect(log.map((m) => m.about)).toEqual([GENERAL, GENERAL]);
  });

  it("puts a failed turn's note in the thread too", async () => {
    const log = await turn(failing, { text: "And this card?", about: { kind: "card", id: "card-ppn-email" } });
    expect(log.at(-1)).toMatchObject({ from: { kind: "system" }, about: { kind: "card", id: "card-ppn-email" } });
    expect(JSON.stringify(log.at(-1)!.parts)).toContain("couldn't answer");
  });

  it("puts a report on a task in that task's thread, its fallback note included", async () => {
    const s = chat(failing);
    expect(await s.coordinator.report(SLUG, { text: "Tell them", fallback: "It ended.", about: { kind: "task", id: "t-x" } })).toBe("fallback");
    expect(s.log.at(-1)).toMatchObject({ from: { kind: "system" }, about: { kind: "task", id: "t-x" } });
    const echo = chat(createEchoRuntime({ delayMs: 0 }));
    await echo.coordinator.report(SLUG, { text: "Tell them", fallback: "It ended.", about: { kind: "task", id: "t-y" } });
    expect(echo.log.at(-1)).toMatchObject({ from: { kind: "persona" }, about: { kind: "task", id: "t-y" } });
  });

  it("waits for any worker instruction receipt before accepting Move over HTTP", async () => {
    let finish = () => {};
    const paused = new Promise<void>((resolve) => { finish = resolve; });
    const s = chat({ async *turn() {
      await paused;
      yield { kind: "done", text: "Done." };
    } });
    const said = await s.source.say(SLUG, "Make that simpler.");
    const target = await s.source.addThread!(SLUG, { title: "Billing" });
    const server = createServer(operatorAppHandler({ source: s.source, coordinator: s.coordinator, distDir: "/nonexistent-dist" }));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const project = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/projects/${SLUG}`;
    const post = (path: string, body: object) => fetch(`${project}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const move = () => post("/threads", { messageId: said.id, to: target.key });
    try {
      const reply = await post("/conversation/stream", { text: "Make it smaller." });
      expect(s.coordinator.answering?.(SLUG)).toBe(true);
      const blocked = await move();
      expect(blocked.status).toBe(409);
      expect((await blocked.json()).message).toMatch(/Wait for the coordinator’s reply/);
      finish();
      await reply.text();
      expect((await move()).status).toBe(200);
    } finally {
      finish();
      server.close();
    }
  });
});

describe("action notes know their thread", () => {
  const pulls: PullRequests = {
    read: async () => ({ state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "abc123", title: "Fix the typo" }),
    markReady: async () => {},
    merge: async () => {}
  };
  const passed = { state: "done" as const, receipt: { repo: "pmark/example", number: 3399, headSha: "abc123", verdict: "pass" as const, findings: [], skill: "code-review", setting: "auto", model: "sonnet", sessionId: "r", startedAt: "t0", endedAt: "t1" } };
  const reviews: ReviewGate = { status: () => passed, start: () => ({ state: "running", startedAt: "t0" }), republish: async () => true };

  function verbs(words: string, about?: About) {
    const notes: ConversationMessage[] = [];
    const source = createFixtureSource();
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
    const factory = createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls, reviews, allowedRepos: async () => ["pmark/example"], logFile, settleMs: 0 });
    const list = factory({ slug: SLUG, operatorWords: words, about });
    return { notes, source, run: (name: string, args: Record<string, unknown>) => list.find((v) => v.name === name)!.run(args) };
  }

  it("a merge note goes to the task that opened the pull request", async () => {
    const v = verbs("merge the typo fix please", GENERAL);
    expect(await v.run("merge_pull_request", { url: "https://github.com/pmark/example/pull/3399", quote: "merge the typo fix please" })).toMatch(/^Merged/);
    const owner = (await v.source.project(SLUG)).tasks.find((t) => t.pendingMerges?.includes("https://github.com/pmark/example/pull/3399"))!;
    expect(v.notes.at(-1)!.about).toEqual({ kind: "task", id: owner.id });
  });

  it("an answer goes to its card, a launch to the task it started", async () => {
    const v = verbs("short and warm, then launch PPN-1");
    await v.run("answer_card", { cardId: "card-ppn-email", optionId: "short", quote: "short and warm" });
    expect(v.notes.at(-1)!.about).toEqual({ kind: "card", id: "card-ppn-email" });
    await v.run("launch_step", { code: "PPN-1", quote: "launch PPN-1" });
    const step = (await v.source.board()).steps.find((s) => s.code === "PPN-1")!;
    expect(step.taskId).toMatch(/^task_/);
    expect(v.notes.at(-1)!.about).toEqual({ kind: "task", id: step.taskId });
  });

  it("a note that names nothing joins the turn's thread", async () => {
    const v = verbs("turn auto mode on", { kind: "topic", id: "billing" });
    await v.run("set_auto_mode", { on: true, quote: "turn auto mode on" });
    expect(v.notes.at(-1)!.about).toEqual({ kind: "topic", id: "billing" });
  });
});

describe("work Rowan starts takes the turn into its thread", () => {
  const pulls: PullRequests = { read: async () => ({ state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "a", title: "x" }), markReady: async () => {}, merge: async () => {} };
  const reviews: ReviewGate = { status: () => ({ state: "none" }) as never, start: () => ({ state: "running", startedAt: "t0" }), republish: async () => true };
  const TITLE = "Name the practice in the confirmation email";
  const WORDS = "New clients see our company name in the confirmation email. Please fix it.";

  /** Rowan as a script: start the work, then reply naming the task by its id, as a model might. */
  const rowanStarts: CoordinatorRuntime = {
    async *turn(input) {
      yield { kind: "session", id: "s1" };
      const done = await input.actions!.find((a) => a.name === "start_task")!.run({ title: TITLE, acceptance: "The email shows the practice's name", persona: "ellis", quote: "Please fix it" });
      const id = /\(task (task_[0-9a-f]+)\)/.exec(done)?.[1];
      yield { kind: "done", text: `Ellis is on it as task ${id}; \`${id}\` is done when the email shows the practice's name.` };
    }
  };

  /** A host whose log is the source's own conversation, with Rowan's verbs on. */
  async function post(body: { text: string; about?: About }, runtime: CoordinatorRuntime = rowanStarts, fallback = false) {
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const log = { append: (m: ConversationMessage) => append(m) };
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
    const actions = createCoordinatorActions({ source, log, pulls, reviews, allowedRepos: async () => [], logFile, settleMs: 0 });
    const coordinator = createCoordinatorChat({ source, log, runtime, actions, ...(fallback ? {
      agents: [
        { id: "codex", label: "Codex Astra", sessionName: "codex", runtime: { async *turn() { yield { kind: "error" as const, message: "Unavailable", unavailable: "cannot-run" as const }; } } },
        { id: "claude", label: "Claude Code", sessionName: "claude", runtime }
      ],
      order: () => ["codex", "claude"]
    } : {}) });
    const before = new Set((await source.conversation(SLUG)).map((m) => m.id));
    // The turn's response in memory: no port to listen on.
    const res = Object.assign(new EventEmitter(), {
      statusCode: 0,
      writableEnded: false,
      writableFinished: false,
      setHeader: () => undefined,
      flushHeaders: () => undefined,
      write: () => true,
      end() {
        res.writableEnded = res.writableFinished = true;
      }
    });
    await coordinator.stream(SLUG, body, {} as IncomingMessage, res as unknown as ServerResponse);
    expect(res.writableEnded).toBe(true);
    const task = (await source.project(SLUG)).tasks.find((t) => t.title === TITLE)!;
    const all = await source.conversation(SLUG);
    return { source, task, key: `task:${task.id}`, all, said: all.filter((m) => !before.has(m.id)) };
  }

  it("a room message that makes Rowan start a task yields one new thread holding that message, the reply and the note; none stays in the room", async () => {
    const { source, task, key, said } = await post({ text: WORDS });
    expect(task.id).toMatch(/^task_/);
    // One copy of the operator's words, and every message of the turn in the new task's thread.
    expect(said.filter((m) => m.from.kind === "operator")).toHaveLength(1);
    expect(said.map((m) => m.from.kind).sort()).toEqual(["operator", "persona", "system"]);
    for (const m of said) {
      expect(m.about, m.id).toEqual({ kind: "task", id: task.id });
      expect(m.thread, m.id).toEqual({ key, title: TITLE });
    }
    const general = await source.conversation(SLUG, { about: "topic:general" });
    expect(general.some((m) => said.some((s) => s.id === m.id))).toBe(false);

    // Rowan's reply names the task as a link to its thread; no raw id shows.
    const reply = said.find((m) => m.from.kind === "persona")!;
    expect(reply.parts).toContainEqual({ kind: "started", tasks: [task.id], assignments: [{ id: task.id, title: TITLE, persona: "ellis", status: "working" }] });
    const text = reply.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ");
    const link = `[${TITLE}](#/p/${SLUG}/thread/task%3A${task.id})`;
    expect(text).toBe(`Ellis is on it as ${link}; ${link} is done when the email shows the practice's name.`);
    expect(text.replace(/\]\([^)]*\)/g, "]")).not.toMatch(/task_|card_/);

    // The new thread heads the room at once: unseen, with Ellis's insignia and its live state.
    const [first] = (await source.threads!(SLUG)).threads;
    expect(first).toMatchObject({ key, title: TITLE, needsYou: true, who: "ellis", done: false, waiting: false, openCardId: null });
    expect(first.unseen).toBeGreaterThanOrEqual(2);
  });

  it("a turn asked in a card's thread moves to the new thread, with a line back and a line forward", async () => {
    const card = (await createFixtureSource().cards({ project: SLUG })).find((c) => c.id === "card-ppn-email")!;
    const { task, key, all, said } = await post({ text: WORDS, about: { kind: "card", id: card.id } });
    const operator = said.find((m) => m.from.kind === "operator")!;
    expect(operator.thread?.key).toBe(key);

    // The new thread's first line links back to the card's thread.
    const opened = all.filter((m) => m.thread?.key === key);
    expect(opened[0]).toMatchObject({ from: { kind: "system" }, parts: [{ kind: "text", text: `Started from [${card.title}](#/p/${SLUG}/thread/card%3A${card.id})` }] });
    expect(opened[1].id).toBe(operator.id);

    // The card's thread keeps one line forward, and the operator's words are no longer in it.
    const left = all.filter((m) => m.thread?.key === `card:${card.id}` && said.some((s) => s.id === m.id));
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ from: { kind: "system" }, parts: [{ kind: "text", text: `Carried on in [${TITLE}](#/p/${SLUG}/thread/task%3A${task.id})` }] });
  });

  it("a message that starts several tasks keeps its words and the reply in the room, lists each new thread under the reply, and opens each with a line back", async () => {
    const OTHERS = ["Finish homepage demo sequences", "Build site replacement copy import"];
    /** Rowan as a script: three separate pieces of work from one message (Claude Projects' fan-out). */
    const rowanFansOut: CoordinatorRuntime = {
      async *turn(input) {
        yield { kind: "session", id: "s1" };
        const start = input.actions!.find((a) => a.name === "start_task")!;
        for (const title of [TITLE, ...OTHERS]) await start.run({ title, acceptance: "It is done", persona: "ellis", quote: "Please fix it" });
        yield { kind: "done", text: "I'm starting all three now; each has its own thread." };
      }
    };
    const { source, said, all } = await post({ text: WORDS }, rowanFansOut, true);
    const tasks = (await source.project(SLUG)).tasks;
    const ids = [TITLE, ...OTHERS].map((title) => tasks.find((t) => t.title === title)!.id);

    // The words and the reply stay in General, once each; the reply lists the three threads in order.
    const operator = said.filter((m) => m.from.kind === "operator");
    expect(operator).toHaveLength(1);
    expect(operator[0].thread?.key).toBe("topic:general");
    const reply = said.find((m) => m.from.kind === "persona")!;
    expect(reply.thread?.key).toBe("topic:general");
    expect(reply.parts).toContainEqual({ kind: "text", text: expect.stringMatching(/Answered on Claude Code: Codex Astra/) });
    expect(reply.parts.find((p) => p.kind === "started")).toEqual({ kind: "started", tasks: ids, assignments: ids.map((id, i) => ({ id, title: [TITLE, ...OTHERS][i], persona: "ellis", status: "working" })) });

    // Each new thread opens with where it came from, then its start note; none holds the words.
    for (const id of ids) {
      const opened = all.filter((m) => m.thread?.key === `task:${id}`);
      expect(opened[0]).toMatchObject({ from: { kind: "system" }, parts: [{ kind: "text", text: `Started from [General](#/p/${SLUG}/thread/topic%3Ageneral)` }] });
      expect(opened.some((m) => m.from.kind === "operator")).toBe(false);
      expect(opened.some((m) => m.parts.some((p) => p.kind === "text" && /^Started “/.test(p.text)))).toBe(true);
    }

    // The room lists all three threads, and General with the words and the reply.
    const keys = (await source.threads!(SLUG)).threads.map((t) => t.key);
    for (const id of ids) expect(keys).toContain(`task:${id}`);
  });
});
