import { describe, expect, it } from "vitest";
import type { ConversationMessage, DecisionCard, LoopTask } from "./operator.ts";
import { GENERAL_KEY, foldMarks, listThreads, parseThreadKey, taskOfPr, threadKey, threadsOf, type ThreadContext, type ThreadEvent } from "./threads.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { ROUTES } from "./routes.ts";

const at = (min: number) => new Date(Date.UTC(2026, 11, 12, 9, min)).toISOString();
const msg = (id: string, min: number, from: ConversationMessage["from"], extra: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id,
  project: "p",
  at: at(min),
  from,
  parts: [{ kind: "text", text: id }],
  ...extra
});
const OP = { kind: "operator" } as const;
const ROWAN = { kind: "persona", persona: "rowan" } as const;
const SYS = { kind: "system" } as const;

const task = (id: string, extra: Partial<LoopTask> = {}): LoopTask => ({
  id,
  planId: "plan",
  title: `Task ${id}`,
  acceptance: [],
  persona: "ellis",
  status: "running",
  dependsOn: [],
  order: 0,
  attempts: [],
  openCardId: null,
  ...extra
});
const card = (id: string, open: boolean, taskId: string | null = null): DecisionCard => ({
  id,
  project: "p",
  taskId,
  kind: "needs-you",
  questionKey: id,
  title: `Card ${id}`,
  body: "",
  links: [],
  options: [{ id: "a", label: "A", consequence: "a" }],
  recommended: null,
  createdAt: at(0),
  batchId: null,
  answer: open ? null : { optionId: "a", note: null, answeredAt: at(1), by: "operator" }
});

describe("thread keys", () => {
  it("gives card:, task:, step: and topic: keys and reads them back", () => {
    expect(threadKey({ kind: "card", id: "c1" })).toBe("card:c1");
    expect(threadKey({ kind: "task", id: "t1" })).toBe("task:t1");
    expect(threadKey({ kind: "step", code: "ppn-3", at: 2 })).toBe("step:PPN-3");
    expect(threadKey({ kind: "topic", id: "billing" })).toBe("topic:billing");
    expect(parseThreadKey("step:PPN-3")).toEqual({ kind: "step", code: "PPN-3" });
    expect(parseThreadKey("topic:billing")).toEqual({ kind: "topic", id: "billing" });
    expect(parseThreadKey("pr:1")).toBeNull();
    expect(parseThreadKey("task:")).toBeNull();
  });

  it("maps a pull request to the task that opened it", () => {
    const tasks = [task("t1", { pendingMerges: ["https://github.com/acme/app/pull/12"] }), task("t2", { attempts: [{ id: "a", persona: "ellis", startedAt: at(0), endedAt: at(1), outcome: "done", summary: null, links: ["https://github.com/Acme/App/pull/13/"] }] })];
    expect(taskOfPr(tasks, "https://github.com/acme/app/pull/12")).toBe("t1");
    expect(taskOfPr(tasks, "https://github.com/acme/app/pull/13/files")).toBe("t2");
    expect(taskOfPr(tasks, "https://github.com/acme/app/pull/99")).toBeNull();
    const linked = msg("m", 0, SYS, { parts: [{ kind: "link", url: "https://github.com/acme/app/pull/12" }] });
    expect(threadsOf([linked], { tasks }).get("m")).toBe("task:t1");
  });
});

describe("legacy messages, placed at draw time", () => {
  it("puts a reply within five minutes in the thread it answers, and later or unanswered ones in General", () => {
    const messages = [
      msg("ask", 0, OP, { parts: [{ kind: "text", text: "how is it?" }, { kind: "about", about: { kind: "task", id: "t1" } }] }),
      msg("reply", 4, ROWAN),
      msg("late", 10, ROWAN),
      msg("plain", 20, OP),
      msg("answer", 21, ROWAN),
      msg("raised", 22, ROWAN, { parts: [{ kind: "card", cardId: "c1" }] }),
      msg("tagged", 23, SYS, { about: { kind: "step", code: "PPN-1" } })
    ];
    const keys = threadsOf(messages);
    expect(keys.get("ask")).toBe("task:t1");
    expect(keys.get("reply")).toBe("task:t1");
    expect(keys.get("late")).toBe(GENERAL_KEY);
    expect(keys.get("plain")).toBe(GENERAL_KEY);
    expect(keys.get("answer")).toBe(GENERAL_KEY);
    expect(keys.get("raised")).toBe("card:c1");
    expect(keys.get("tagged")).toBe("step:PPN-1");
    // Nothing was written back: the messages are as they were.
    expect(messages[1].about).toBeUndefined();
  });

  it("follows the operator's moves", () => {
    const messages = [msg("a", 0, OP), msg("b", 1, ROWAN)];
    const marks = foldMarks([{ kind: "move", at: at(2), project: "p", messageId: "a", to: "topic:billing" }], "p");
    const keys = threadsOf(messages, { moves: marks.moves });
    expect(keys.get("a")).toBe("topic:billing");
    expect(keys.get("b")).toBe("topic:billing");
  });
});

describe("the thread list", () => {
  const ctx = (events: ThreadEvent[] = []): ThreadContext => ({
    messages: [
      msg("t1-ask", 0, OP, { about: { kind: "task", id: "t1" } }),
      msg("t1-reply", 1, ROWAN, { about: { kind: "task", id: "t1" } }),
      msg("c-open", 2, ROWAN, { parts: [{ kind: "card", cardId: "open" }] }),
      msg("c-done", 3, ROWAN, { parts: [{ kind: "card", cardId: "done" }] }),
      msg("t2-ask", 5, OP, { about: { kind: "task", id: "t2" } }),
      msg("gen", 6, OP)
    ],
    tasks: [task("t1"), task("t2")],
    cards: [card("open", true), card("done", false)],
    marks: foldMarks(events, "p")
  });

  it("lists needs-you first (open cards, unseen replies), then by last activity", () => {
    const page = listThreads(ctx());
    expect(page.threads.map((t) => [t.key, t.needsYou])).toEqual([
      ["card:done", true],
      ["card:open", true],
      ["task:t1", true],
      ["topic:general", false],
      ["task:t2", false]
    ]);
    const open = page.threads.find((t) => t.key === "card:open")!;
    expect(open).toMatchObject({ openCardId: "open", unseen: 1, title: "Card open", messages: 1 });
    expect(page.threads.find((t) => t.key === "task:t1")).toMatchObject({ unseen: 1, title: "Task t1", lastMessageId: "t1-reply", preview: "t1-reply" });
  });

  it("clears unseen once seen, but an open card still needs the operator", () => {
    const seen: ThreadEvent[] = ["card:open", "card:done", "task:t1"].map((key) => ({ kind: "seen", at: at(30), project: "p", key, upTo: at(9) }));
    const page = listThreads(ctx(seen));
    expect(page.threads.map((t) => [t.key, t.needsYou, t.unseen])).toEqual([
      ["card:open", true, 0],
      ["topic:general", false, 0],
      ["task:t2", false, 0],
      ["card:done", false, 0],
      ["task:t1", false, 0]
    ]);
    // Taking the mark back makes it unread again.
    const again = listThreads(ctx([...seen, { kind: "unseen", at: at(31), project: "p", key: "task:t1" }]));
    expect(again.threads.find((t) => t.key === "task:t1")).toMatchObject({ needsYou: true, unseen: 1 });
  });

  it("pages through the list", () => {
    const first = listThreads(ctx(), { limit: 2 });
    expect(first.threads).toHaveLength(2);
    expect(first.total).toBe(5);
    expect(first.next).toBe("2");
    const second = listThreads(ctx(), { limit: 2, cursor: first.next! });
    const third = listThreads(ctx(), { limit: 2, cursor: second.next! });
    expect(third.next).toBeNull();
    expect([...first.threads, ...second.threads, ...third.threads].map((t) => t.key)).toEqual(listThreads(ctx()).threads.map((t) => t.key));
  });

  it("hides a cleared thread until something new happens in it", () => {
    const cleared: ThreadEvent[] = [{ kind: "cleared", at: at(30), project: "p", key: "task:t2", upTo: at(5) }];
    expect(listThreads(ctx(cleared)).threads.map((t) => t.key)).not.toContain("task:t2");
    expect(listThreads(ctx(cleared), { all: true }).threads.find((t) => t.key === "task:t2")?.cleared).toBe(true);
    const later = ctx(cleared);
    later.messages.push(msg("t2-new", 40, ROWAN, { about: { kind: "task", id: "t2" } }));
    expect(listThreads(later).threads.find((t) => t.key === "task:t2")).toMatchObject({ cleared: false, needsYou: true });
  });
});

describe("fixture threads, through the routes", () => {
  it("starts a topic, moves a message into it, filters the conversation by it, and marks it seen", async () => {
    const s = createFixtureSource();
    const q = new URLSearchParams();
    const topic = (await ROUTES.addThread.call(s, { slug: "ppn" }, q, { title: "Billing questions" })) as { key: string };
    expect(topic).toMatchObject({ key: "topic:billing-questions", title: "Billing questions", messages: 0 });
    const said = await s.say("ppn", "What about invoices?");
    await ROUTES.addThread.call(s, { slug: "ppn" }, q, { messageId: said.id, to: topic.key });
    const inThread = (await ROUTES.conversation.call(s, { slug: "ppn" }, new URLSearchParams({ about: topic.key })));
    // The fixture's reply came within five minutes of the operator's words, so it joins the thread too.
    expect(inThread.map((m) => m.from.kind)).toEqual(["operator", "persona"]);

    const list = (await ROUTES.threads.call(s, { slug: "ppn" }, new URLSearchParams({ limit: "100" }))) as { threads: { key: string; needsYou: boolean; unseen: number }[] };
    expect(list.threads.find((t) => t.key === topic.key)).toMatchObject({ needsYou: true, unseen: 1 });
    const seen = await ROUTES.markThreadSeen.call(s, { slug: "ppn", key: topic.key }, q, {});
    expect(seen).toMatchObject({ needsYou: false, unseen: 0 });
    expect(await ROUTES.unmarkThreadSeen.call(s, { slug: "ppn", key: topic.key })).toMatchObject({ needsYou: true, unseen: 1 });
  });

  it("refuses bad keys, cursors and inputs", async () => {
    const s = createFixtureSource();
    const q = new URLSearchParams();
    await expect(Promise.resolve().then(() => ROUTES.markThreadSeen.call(s, { slug: "ppn", key: "pr:1" }, q, {}))).rejects.toThrow(/A thread is/);
    await expect(Promise.resolve().then(() => ROUTES.threads.call(s, { slug: "ppn" }, new URLSearchParams({ cursor: "x" })))).rejects.toThrow(/cursor/);
    await expect(Promise.resolve().then(() => ROUTES.addThread.call(s, { slug: "ppn" }, q, { title: " " }))).rejects.toThrow(/title/);
    await expect(Promise.resolve().then(() => ROUTES.addThread.call(s, { slug: "ppn" }, q, { messageId: "nope", to: "topic:x" }))).rejects.toThrow(/No such message/);
    await expect(Promise.resolve().then(() => ROUTES.conversation.call(s, { slug: "ppn" }, new URLSearchParams({ about: "nonsense" })))).rejects.toThrow(/A thread is/);
  });
});

describe("shipped work goes quiet", () => {
  const result = (id: string, taskId: string | null, title: string): DecisionCard => ({ ...card(id, true, taskId), kind: "done", title, options: [], recommended: null });
  const PR = "https://github.com/acme/app/pull/12";
  const ctx = (pendingMerges: string[], asking = true): ThreadContext => ({
    messages: [
      msg("first", 0, SYS, { parts: [{ kind: "card", cardId: "r1" }] }),
      msg("retry", 5, SYS, { parts: [{ kind: "card", cardId: "r2" }] }),
      msg("lone", 6, SYS, { parts: [{ kind: "card", cardId: "r3" }] }),
      msg("ask", 7, ROWAN, { parts: [{ kind: "card", cardId: "q" }] })
    ],
    tasks: [task("t1", { title: "Fix the Back button", status: "done", pendingMerges })],
    cards: [result("r1", "t1", "Ready to merge: Fix the Back button"), result("r2", "t1", "Ready to merge: Fix the Back button"), result("r3", null, "Ready to merge: Old work"), card("q", asking, "t1")],
    marks: foldMarks([], "p")
  });

  it("puts a task's result cards in the task's one thread, titled by the work, while a question keeps its own", () => {
    const keys = threadsOf(ctx([PR]).messages, ctx([PR]));
    expect(keys.get("first")).toBe("task:t1");
    expect(keys.get("retry")).toBe("task:t1");
    expect(keys.get("ask")).toBe("card:q");
    const threads = listThreads(ctx([PR])).threads;
    expect(threads.filter((t) => t.key === "task:t1")).toHaveLength(1);
    expect(threads.find((t) => t.key === "task:t1")!.title).toBe("Fix the Back button");
    expect(threads.find((t) => t.key === "card:r3")!.title).toBe("Old work");
  });

  it("keeps work going while its pull request waits, done once merged, and never counts a result card as unread", () => {
    const waiting = listThreads(ctx([PR])).threads.find((t) => t.key === "task:t1")!;
    expect(waiting.done).toBe(false);
    const merged = listThreads(ctx([], false)).threads.find((t) => t.key === "task:t1")!;
    expect(merged.done).toBe(true);
    expect(merged.unseen).toBe(0);
    const lone = listThreads(ctx([])).threads.find((t) => t.key === "card:r3")!;
    expect([lone.done, lone.unseen]).toEqual([true, 0]);
  });
});
