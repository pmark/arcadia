/**
 * One coordinator session per topic, not per Project (coordinator.ts): a new
 * concern starts fresh, a follow-up returns to the session that knows the work
 * (after a restart too), a session that is gone, full or on an agent out of
 * usage is replaced by a fresh one started from the topic's own record, and
 * two messages at once to a topic are answered in order by one session.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConversationHandoffs } from "../../../src/loop/sessionHandoffs.ts";
import type { About, ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorTurnInput, type RuntimeEvent } from "./coordinator.ts";
import type { CoordinatorAgent } from "./coordinatorAgents.ts";

const SLUG = "ppn";
const PHOTOS: About = { kind: "topic", id: "reader-photos" };
const INVOICES: About = { kind: "topic", id: "invoice-emails" };

type Step = (input: CoordinatorTurnInput, n: number) => RuntimeEvent[] | Promise<RuntimeEvent[]>;

/** A scripted runtime: a fresh turn gets the next session id, a resumed one keeps its own. */
function scripted(id: string, steps: Step[] = []) {
  const turns: CoordinatorTurnInput[] = [];
  let made = 0;
  const runtime = {
    async *turn(input: CoordinatorTurnInput): AsyncIterable<RuntimeEvent> {
      turns.push(input);
      const step = steps[turns.length - 1];
      if (step) {
        for (const ev of await step(input, turns.length)) yield ev;
        return;
      }
      const session = input.resume ?? `${id}-${(made += 1)}`;
      yield { kind: "session", id: session };
      yield { kind: "delta", text: `Reply ${turns.length}.` };
      yield { kind: "done", text: `Reply ${turns.length}.` };
    }
  };
  return { turns, agent: { id, label: id === "claude" ? "Claude Code" : "Codex", runtime, sessionName: id } satisfies CoordinatorAgent };
}

/** A stand-in response that keeps the events. */
function sink() {
  const listeners: (() => void)[] = [];
  const events: string[] = [];
  const res = {
    statusCode: 0,
    writableEnded: false,
    writableFinished: false,
    setHeader() {},
    flushHeaders() {},
    write(chunk: string) {
      events.push(chunk);
      return true;
    },
    end() {
      res.writableEnded = true;
      res.writableFinished = true;
      for (const fn of listeners) fn();
    },
    on(event: string, fn: () => void) {
      if (event === "close") listeners.push(fn);
      return res;
    },
    off() {
      return res;
    }
  };
  return { res: res as unknown as ServerResponse, events };
}

function host(stateDir = mkdtempSync(join(tmpdir(), "topic-sessions-"))) {
  const written: ConversationMessage[] = [];
  let appendTo: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (appendTo = fn) });
  const chat = (agents: CoordinatorAgent[], extra: { fullAtTokens?: number; order?: () => string[]; rest?: { until: (id: string) => Date | null; set: () => void } } = {}) =>
    createCoordinatorChat({ source, log: { append: (m) => (written.push(m), appendTo(m)) }, agents, stateDir, ...extra });
  const say = async (c: ReturnType<typeof chat>, text: string, about?: About) => {
    const { res } = sink();
    await c.stream(SLUG, { text, ...(about ? { about } : {}) }, {} as never, res);
  };
  const sessions = (name: string) => JSON.parse(readFileSync(join(stateDir, `coordinator-sessions.${name}.json`), "utf8")) as Record<string, { session: string; tokens?: number }>;
  const append = (m: ConversationMessage) => (written.push(m), appendTo(m));
  return { source, chat, say, sessions, stateDir, written, append };
}

const joined = (input: CoordinatorTurnInput) => input.context.join("\n");

describe("one session per topic", () => {
  it("starts a new concern fresh and returns a follow-up to the session that knows it, after a restart too", async () => {
    const h = host();
    const claude = scripted("claude");
    const chat = h.chat([claude.agent]);
    await h.say(chat, "The reader photos look blurry.", PHOTOS);
    await h.say(chat, "Invoice emails bounce.", INVOICES);
    await h.say(chat, "Make the photos bigger too.", PHOTOS);
    expect(claude.turns.map((t) => t.resume)).toEqual([undefined, undefined, "claude-1"]);
    // Each topic's session is its own, kept by topic.
    expect(h.sessions("claude")).toMatchObject({ [`${SLUG}|topic:reader-photos`]: { session: "claude-1" }, [`${SLUG}|topic:invoice-emails`]: { session: "claude-2" } });

    // Operator restarts: a new chat reads the same file and each topic goes back to its own session.
    const again = scripted("claude");
    const restarted = h.chat([again.agent]);
    await h.say(restarted, "Any news on the bounces?", INVOICES);
    await h.say(restarted, "And the photos?", PHOTOS);
    expect(again.turns.map((t) => t.resume)).toEqual(["claude-2", "claude-1"]);
    // A resumed session is told only what it hasn't seen, and nothing from the other topic.
    expect(again.turns[0].context).toEqual([]);
    expect(again.turns[1].context).toEqual([]);
  });

  it("moves the session into the task a turn started, so a follow-up there reaches the session that knows the work", async () => {
    const h = host();
    const task = (await h.source.project(SLUG)).tasks[0];
    let started: ((taskId: string) => void) | undefined;
    const claude = scripted("claude", [
      () => {
        started?.(task.id);
        return [{ kind: "session", id: "claude-1" }, { kind: "delta", text: "Started." }, { kind: "done", text: "Started." }];
      }
    ]);
    const chat = createCoordinatorChat({
      source: h.source, log: { append: (m) => h.append(m) }, agents: [claude.agent], stateDir: h.stateDir,
      actions: (turn) => ((started = turn.onStarted), [{ name: "start_task", description: "", params: {}, run: async () => "ok" }])
    });
    await h.say(chat, "Please fix the photo crop.", PHOTOS);
    expect(h.sessions("claude")).toEqual({ [`${SLUG}|task:${task.id}`]: expect.objectContaining({ session: "claude-1", thread: `task:${task.id}` }) });
    await h.say(chat, "How is it going?", { kind: "task", id: task.id });
    expect(claude.turns[1].resume).toBe("claude-1");
    // A new message in the old topic is a new concern: a fresh session from that topic's record.
    await h.say(chat, "Another photo thing.", PHOTOS);
    expect(claude.turns[2].resume).toBeUndefined();
  });

  it("reads a file from before topics had sessions as each Project's General topic", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "topic-sessions-"));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(stateDir, "coordinator-sessions.claude.json"), JSON.stringify({ [SLUG]: { session: "old-1" } }));
    const h = host(stateDir);
    const claude = scripted("claude");
    const chat = h.chat([claude.agent]);
    await h.say(chat, "Hello again.");
    await h.say(chat, "New thing.", PHOTOS);
    expect(claude.turns.map((t) => t.resume)).toEqual(["old-1", undefined]);
  });

  it("gives a fresh session its topic's messages, decisions and open work, not the rest of the Project", async () => {
    const h = host();
    const claude = scripted("claude");
    const chat = h.chat([claude.agent]);
    await h.say(chat, "Photos: crop to square.", PHOTOS);
    await h.say(chat, "Invoices: resend March.", INVOICES);
    const card = (await h.source.cards({ project: SLUG, open: true }))[0];
    const task = (await h.source.project(SLUG)).tasks.find((t) => t.id === card.taskId) ?? (await h.source.project(SLUG)).tasks[0];
    const taskTopic: About = { kind: "task", id: task.id };
    // The photos session is gone from the file: its next turn starts fresh from the topic's record.
    const fresh = scripted("codex");
    const other = h.chat([fresh.agent]);
    await h.say(other, "Where were we on photos?", PHOTOS);
    const context = joined(fresh.turns[0]);
    expect(fresh.turns[0].resume).toBeUndefined();
    expect(context).toContain("Operator: Photos: crop to square.");
    expect(context).toContain("This session holds one topic");
    expect(context).not.toContain("resend March");
    // A task's topic names its work and the decisions raised for it.
    await h.say(other, "How is it going?", taskTopic);
    const work = joined(fresh.turns[1]);
    expect(work).toContain(`Work in this topic: “${task.title}” (task ${task.id})`);
    if (card.taskId === task.id) expect(work).toContain(`"${card.title}" (card id ${card.id})`);
    expect(work).not.toContain("crop to square");
  });
});

describe("a fresh session takes over from the topic's record", () => {
  it("when the held session is gone: same thread, no question, one reply", async () => {
    const h = host();
    const claude = scripted("claude", [
      undefined as never,
      (input) => (input.resume ? [{ kind: "error", message: "No conversation found with session ID: claude-1" }] : []),
      () => [{ kind: "session", id: "claude-9" }, { kind: "delta", text: "Back on it." }, { kind: "done", text: "Back on it." }]
    ]);
    const chat = h.chat([claude.agent]);
    await h.say(chat, "Crop the photos.", PHOTOS);
    await h.say(chat, "And sharpen them.", PHOTOS);
    expect(claude.turns.map((t) => t.resume)).toEqual([undefined, "claude-1", undefined]);
    expect(joined(claude.turns[2])).toContain("Operator: Crop the photos.");
    expect(claude.turns[2].text).toBe("And sharpen them.");
    const thread = (await h.source.conversation(SLUG)).filter((m) => m.thread?.key === "topic:reader-photos");
    expect(thread.map((m) => [m.from.kind, m.parts.find((p) => p.kind === "text")?.text])).toEqual([
      ["operator", "Crop the photos."], ["persona", "Reply 1."], ["operator", "And sharpen them."], ["persona", "Back on it."]
    ]);
    expect(h.sessions("claude")[`${SLUG}|topic:reader-photos`].session).toBe("claude-9");
    expect(readConversationHandoffs(h.stateDir)).toMatchObject([{ project: SLUG, thread: "topic:reader-photos", from: { session: "claude-1" }, to: { session: "claude-9" }, why: "failed" }]);
  });

  it("when the held session is full: by its own count before the turn, or by the agent's words", async () => {
    const h = host();
    const claude = scripted("claude", [
      () => [{ kind: "session", id: "claude-1" }, { kind: "delta", text: "Sure." }, { kind: "usage", inputTokens: 160_000 }, { kind: "done", text: "Sure." }],
      () => [{ kind: "session", id: "claude-2" }, { kind: "delta", text: "Fresh." }, { kind: "usage", inputTokens: 9_000 }, { kind: "done", text: "Fresh." }],
      () => [{ kind: "error", message: "prompt is too long: 212000 tokens > 200000 maximum" }],
      () => [{ kind: "session", id: "claude-3" }, { kind: "delta", text: "Again." }, { kind: "done", text: "Again." }]
    ]);
    const chat = h.chat([claude.agent], { fullAtTokens: 150_000 });
    await h.say(chat, "Crop the photos.", PHOTOS);
    expect(h.sessions("claude")[`${SLUG}|topic:reader-photos`].tokens).toBe(160_000);
    await h.say(chat, "And sharpen them.", PHOTOS);
    // Full before the turn: never resumed, started from the topic's record.
    expect(claude.turns[1].resume).toBeUndefined();
    expect(joined(claude.turns[1])).toContain("Operator: Crop the photos.");
    await h.say(chat, "One more pass.", PHOTOS);
    expect(claude.turns.map((t) => t.resume)).toEqual([undefined, undefined, "claude-2", undefined]);
    expect(readConversationHandoffs(h.stateDir).map((x) => [x.from.session, x.to.session, x.why, x.tokens])).toEqual([
      ["claude-1", "claude-2", "context", 160_000],
      ["claude-2", "claude-3", "context", undefined]
    ]);
    const replies = (await h.source.conversation(SLUG)).filter((m) => m.thread?.key === "topic:reader-photos" && m.from.kind !== "operator");
    expect(replies.map((m) => m.parts.find((p) => p.kind === "text")?.text)).toEqual(["Sure.", "Fresh.", "Again."]);
  });

  it("when the agent holding it is out of usage: the next allowed agent starts fresh from the topic's record", async () => {
    const h = host();
    const claude = scripted("claude", [undefined as never, undefined as never, () => [{ kind: "error", message: "You've hit your usage limit.", unavailable: "usage" }]]);
    const codex = scripted("codex");
    const chat = h.chat([claude.agent, codex.agent], { order: () => ["claude", "codex"] });
    await h.say(chat, "Crop the photos.", PHOTOS);
    await h.say(chat, "Other topic.", INVOICES);
    expect(codex.turns).toHaveLength(0);
    await h.say(chat, "And sharpen them.", PHOTOS);
    expect(codex.turns[0].resume).toBeUndefined();
    expect(joined(codex.turns[0])).toContain("Operator: Crop the photos.");
    expect(joined(codex.turns[0])).not.toContain("Other topic.");
    const last = (await h.source.conversation(SLUG)).at(-1)!;
    expect(last.thread?.key).toBe("topic:reader-photos");
    expect(last.from).toEqual({ kind: "persona", persona: "rowan" });
    // The invoices topic still belongs to Claude Code's session; only the photos topic moved.
    expect(h.sessions("claude")).toHaveProperty([`${SLUG}|topic:invoice-emails`]);
    expect(h.sessions("codex")).toHaveProperty([`${SLUG}|topic:reader-photos`]);
  });
});

describe("messages at once, and a restart mid-reply", () => {
  it("answers two messages sent at once to one topic in order, by one session", async () => {
    const h = host();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const claude = scripted("claude", [
      async () => {
        await gate;
        return [{ kind: "session", id: "claude-1" }, { kind: "delta", text: "First." }, { kind: "done", text: "First." }];
      },
      () => [{ kind: "session", id: "claude-1" }, { kind: "delta", text: "Second." }, { kind: "done", text: "Second." }]
    ]);
    const chat = h.chat([claude.agent]);
    const one = h.say(chat, "Crop the photos.", PHOTOS);
    const two = h.say(chat, "And sharpen them.", PHOTOS);
    await new Promise((r) => setTimeout(r, 20));
    expect(claude.turns).toHaveLength(1);
    expect(chat.turns?.()).toBe(2);
    release();
    await Promise.all([one, two]);
    expect(claude.turns.map((t) => [t.text, t.resume])).toEqual([["Crop the photos.", undefined], ["And sharpen them.", "claude-1"]]);
    const thread = (await h.source.conversation(SLUG)).filter((m) => m.thread?.key === "topic:reader-photos");
    expect(thread.map((m) => m.parts.find((p) => p.kind === "text")?.text)).toEqual(["Crop the photos.", "First.", "And sharpen them.", "Second."]);
  });

  it("after a restart in the middle of a reply, the next message goes to the same session, which is told what it missed", async () => {
    const h = host();
    const hung = scripted("claude", [
      () => [{ kind: "session", id: "claude-1" }, { kind: "delta", text: "Done." }, { kind: "done", text: "Done." }],
      async (input) => {
        // The reply had begun when Operator went down: the session exists, no reply was written.
        await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve()));
        return [{ kind: "session", id: "claude-1" }, { kind: "delta", text: "half a rep" }];
      }
    ]);
    const before = h.chat([hung.agent]);
    await h.say(before, "Crop the photos.", PHOTOS);
    const { res } = sink();
    void before.stream(SLUG, { text: "Also rename them.", about: PHOTOS }, {} as never, res);
    await new Promise((r) => setTimeout(r, 20));
    expect(hung.turns).toHaveLength(2);

    // A new Operator process on the same state: the hung turn never comes back.
    const after = scripted("claude");
    const restarted = h.chat([after.agent]);
    await h.say(restarted, "Did that work?", PHOTOS);
    expect(after.turns[0].resume).toBe("claude-1");
    expect(after.turns[0].context).toEqual(["Operator: Also rename them.", "Operator was asking about topic reader-photos."]);
    const thread = (await h.source.conversation(SLUG)).filter((m) => m.thread?.key === "topic:reader-photos");
    expect(thread.map((m) => m.parts.find((p) => p.kind === "text")?.text)).toEqual(["Crop the photos.", "Done.", "Also rename them.", "Did that work?", "Reply 1."]);
  });
});
