/**
 * Routing room messages to their threads (threadRoute.ts, coordinator.ts).
 * One block per acceptance criterion of "Route new messages to their thread
 * automatically"; the room's side is in src/views/routedPair.test.ts.
 */
import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { About, ConversationMessage, LoopTask, OperatorSource } from "../src/contract/operator.ts";
import type { ThreadSummary } from "../src/contract/threads.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, createEchoRuntime, type CoordinatorRuntime, type CoordinatorTurnInput } from "./coordinator.ts";
import { createCoordinatorActions, type PullRequests } from "./coordinatorActions.ts";
import type { ReviewGate } from "./reviewGate.ts";
import { LearnedStore } from "./learned.ts";
import { createAgentSdkThreadClassifier } from "./agentSdkRuntime.ts";
import { routeModel, threadRouterFromEnv } from "./host.ts";
import {
  DEFAULT_ROUTE_MODE,
  ROUTE_CANDIDATES,
  ROUTE_CORRECTIONS,
  createThreadRouter,
  parseThreadGuess,
  readThreadPlainly,
  routeCandidates,
  routeModeFromEnv,
  threadClassifierPrompt,
  type RouteContext,
  type ThreadClassifier,
  type ThreadGuess
} from "./threadRoute.ts";

const SLUG = "ppn";
const NOW = Date.parse("2026-12-13T10:30:00.000Z");

const msg = (id: string, at: string, from: ConversationMessage["from"], text: string, about?: About): ConversationMessage => ({ id, project: SLUG, at, from, parts: [{ kind: "text", text }], ...(about ? { about } : {}) });
const summary = (key: string, title: string, extra: Partial<ThreadSummary> = {}): ThreadSummary => ({
  key,
  about: key.startsWith("task:") ? { kind: "task", id: key.slice(5) } : key.startsWith("card:") ? { kind: "card", id: key.slice(5) } : { kind: "topic", id: key.slice(6) },
  title,
  needsYou: false,
  openCardId: null,
  unseen: 0,
  messages: 1,
  lastAt: null,
  lastMessageId: null,
  preview: "",
  cleared: false,
  who: null,
  done: false,
  waiting: false,
  ...extra
});
const task = (id: string, title: string, extra: Partial<LoopTask> = {}): LoopTask => ({ id, planId: "p", title, acceptance: [], persona: "ellis", status: "running", dependsOn: [], order: 0, attempts: [], openCardId: null, ...extra });
const ctx = (extra: Partial<RouteContext> = {}): RouteContext => ({ now: NOW, messages: [], threads: [summary("topic:general", "General")], tasks: [], steps: [], ...extra });

/** A source with just what the router reads. */
function stubSource(c: RouteContext, moves: { at: string; messageId: string; to: string }[] = []): OperatorSource {
  return {
    conversation: async () => c.messages,
    threads: async () => ({ threads: c.threads, next: null, total: c.threads.length }),
    project: async () => ({ tasks: c.tasks }) as never,
    board: async () => ({ steps: c.steps }) as never,
    threadCorrections: async (_slug: string, limit = 10) => moves.slice(-limit)
  } as unknown as OperatorSource;
}

/** The Back-button exchange as it happened in Arcadia's room on 2026-12-13, as the room files it now (#3510 moves a started turn into its task). */
const BACK_TASK = "task_3f9b6e10f2";
const BACK_TITLE = "Add a Back button that returns to the previous view";
const backButton: ConversationMessage[] = [
  msg("coord-mxlp4vgi-1bajh", "2026-12-13T10:23:54.691Z", { kind: "operator" }, "Urgent: We need a Back button to return to the previous view", { kind: "task", id: BACK_TASK }),
  msg("coord-act-mxlp57td-1", "2026-12-13T10:24:10.705Z", { kind: "system" }, `Started “${BACK_TITLE}” with Ellis (Rowan, on your words: “Urgent: We need a Back button to return to the previous view”)`, { kind: "task", id: BACK_TASK }),
  msg("coord-mxlp5aqf-2lj34", "2026-12-13T10:24:14.488Z", { kind: "persona", persona: "rowan" }, "I started Ellis on a Back button. It will come back as one reviewed PR, and I'll tell you when it's ready to merge.", { kind: "task", id: BACK_TASK })
];
const backTask = task(BACK_TASK, BACK_TITLE, { ask: "Urgent: We need a Back button to return to the previous view", createdAt: "2026-12-13T10:24:10.000Z", attempts: [{ id: "att_1", persona: "ellis", startedAt: "2026-12-13T10:24:11.000Z", endedAt: null, outcome: null, summary: null, links: [] }] });

describe("1. order: explicit about, then plain reading, then the classifier over 12 or fewer threads and the last 10 corrections", () => {
  const steps = [{ code: "PPN-2", project: SLUG, title: "Wire up email", kind: "agent" }] as never[];
  const prTask = task("t-pr", "Fix the typo", { pendingMerges: ["https://github.com/pmark/arcadia/pull/3399"] });
  const plain = ctx({ steps, tasks: [prTask], threads: [summary("topic:general", "General"), summary("task:t-pr", "Fix the typo"), summary("card:c1", "Pick the reminder icon")] });

  it("reads a step code, 'PR n', a thread's title and 'new thread' plainly, with no model", () => {
    expect(readThreadPlainly("how is PPN-2 coming along", plain)).toMatchObject({ about: { kind: "step", code: "PPN-2" }, route: { sure: true, by: "plain" } });
    expect(readThreadPlainly("is PR 3399 green yet", plain)).toMatchObject({ about: { kind: "task", id: "t-pr" }, route: { sure: true, by: "plain" } });
    expect(readThreadPlainly("about pick the reminder icon: go with the bell", plain)).toMatchObject({ about: { kind: "card", id: "c1" }, route: { sure: true } });
    const fresh = readThreadPlainly("new thread: holiday hours for the clinic website", plain)!;
    expect(fresh.route).toEqual({ sure: true, by: "new" });
    expect(fresh.newTopic!.split(" ").length).toBeLessThanOrEqual(5);
    expect(readThreadPlainly("what should we do next", plain)).toBeNull();
  });

  it("asks the classifier only when plain reading finds nothing, with 12 or fewer candidates and the last 10 corrections", async () => {
    const many = ctx({
      threads: [summary("topic:general", "General"), ...Array.from({ length: 20 }, (_, i) => summary(`topic:t${i}`, `Topic number ${i}`))],
      messages: Array.from({ length: 15 }, (_, i) => msg(`m${i}`, `2026-12-13T09:${String(i).padStart(2, "0")}:00.000Z`, { kind: "operator" }, `moved words ${i}`))
    });
    const moves = Array.from({ length: 15 }, (_, i) => ({ at: `2026-12-13T09:${String(i).padStart(2, "0")}:30.000Z`, messageId: `m${i}`, to: `topic:t${i % 3}` }));
    const seen: Parameters<ThreadClassifier>[0][] = [];
    const classify: ThreadClassifier = async (input) => (seen.push(input), { key: "topic:t4", sure: true });
    const router = createThreadRouter({ source: stubSource(many, moves), classify, mode: "auto", now: () => new Date(NOW) });

    const r = await router.route(SLUG, "what should we do next");
    expect(seen).toHaveLength(1);
    expect(seen[0].candidates.length).toBeLessThanOrEqual(ROUTE_CANDIDATES);
    expect(seen[0].candidates.some((c) => c.key === "topic:general")).toBe(true);
    expect(seen[0].corrections).toHaveLength(ROUTE_CORRECTIONS);
    expect(seen[0].corrections.at(-1)).toEqual({ words: "moved words 14", to: "Topic number 2" });
    expect(r).toEqual({ about: { kind: "topic", id: "t4" }, route: { sure: true, by: "model" } });

    // Plain reading settles it before the classifier is asked.
    seen.length = 0;
    await createThreadRouter({ source: stubSource(plain), classify, mode: "auto" }).route(SLUG, "how is PPN-2");
    expect(seen).toHaveLength(0);
  });

  it("never routes a message that names its thread: the explicit about wins", async () => {
    let routed = 0;
    const s = await turnOnFixture(createEchoRuntime({ delayMs: 0 }), { text: "How is PPN-2?", about: { kind: "card", id: "card-ppn-email" } }, { route: async () => (routed++, { about: { kind: "topic", id: "general" }, route: { sure: true, by: "plain" } }), proposal: async () => null });
    expect(routed).toBe(0);
    expect(s.said.about).toEqual({ kind: "card", id: "card-ppn-email" });
    expect(s.said.route).toBeUndefined();
  });

  it("runs the classifier on ARCADIA_ROUTE_MODEL, default haiku, with no tools", async () => {
    expect(routeModel({})).toBe("haiku");
    expect(routeModel({ ARCADIA_ROUTE_MODEL: "sonnet" })).toBe("sonnet");
    const asked: Record<string, unknown>[] = [];
    const costs: number[] = [];
    const query = ((args: { prompt: string; options: Record<string, unknown> }) => {
      asked.push(args.options);
      return (async function* () {
        yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.001, result: '{"key": "topic:general", "sure": true}' };
      })();
    }) as never;
    const guess = await createAgentSdkThreadClassifier({ model: routeModel({}), query, onCost: (usd) => costs.push(usd) })({ text: "hi", candidates: [{ key: "topic:general", title: "General", preview: "" }], corrections: [] });
    expect(guess).toEqual({ key: "topic:general", sure: true });
    expect(asked[0]).toMatchObject({ model: "haiku", tools: [], maxTurns: 1, persistSession: false });
    expect(costs).toEqual([0.001]);
    expect(threadRouterFromEnv({ source: createFixtureSource(), env: {}, echo: true })).toBeDefined();
  });
});

describe("5. unsure asks once (3 choices plus New); nothing fits starts a topic titled in 5 words or fewer; echo never blocks; the reply inherits the thread", () => {
  const four = ctx({ threads: ["General", "Billing", "Reminder emails", "Clinic hours", "Logo"].map((t, i) => summary(i === 0 ? "topic:general" : `topic:x${i}`, t)) });

  it("an unsure guess files the message where it fits best and offers up to three threads", async () => {
    const classify: ThreadClassifier = async () => ({ key: "topic:x2", sure: false, maybe: ["topic:x1", "topic:x3", "topic:x4"] });
    const r = await createThreadRouter({ source: stubSource(four), classify, mode: "auto" }).route(SLUG, "the wording feels off");
    expect(r.about).toEqual({ kind: "topic", id: "x2" });
    expect(r.route.sure).toBe(false);
    expect(r.route.choices!.map((c) => c.title)).toEqual(["Reminder emails", "Billing", "Clinic hours"]);
  });

  it("ask mode never files on the classifier's word alone", async () => {
    const classify: ThreadClassifier = async () => ({ key: "topic:x2", sure: true });
    const r = await createThreadRouter({ source: stubSource(four), classify, mode: "ask" }).route(SLUG, "the wording feels off");
    expect(r.route).toMatchObject({ sure: false, by: "model" });
    expect(r.route.choices![0].key).toBe("topic:x2");
  });

  it("nothing fits: a new topic thread, titled in five words or fewer", async () => {
    const classify: ThreadClassifier = async () => ({ key: "new", sure: true, title: "Holiday opening hours for every clinic location" });
    const r = await createThreadRouter({ source: stubSource(four), classify, mode: "auto" }).route(SLUG, "we close on the 24th");
    expect(r.newTopic).toBe("Holiday opening hours every clinic");
    expect(r.newTopic!.split(" ").length).toBeLessThanOrEqual(5);
    // The coordinator starts it and files the message there.
    const s = await turnOnFixture(createEchoRuntime({ delayMs: 0 }), { text: "we close on the 24th" }, { route: async () => r, proposal: async () => null });
    expect(s.said.about).toMatchObject({ kind: "topic" });
    expect(s.said.thread?.title).toBe("Holiday opening hours every clinic");
  });

  it("echo mode (no classifier) never blocks: General, a question, and Rowan still answers in the same thread", async () => {
    const s = await turnOnFixture(createEchoRuntime({ delayMs: 0 }), { text: "what should we do about the wording" }, "echo");
    expect(s.said.about).toEqual({ kind: "topic", id: "general" });
    expect(s.said.route).toMatchObject({ sure: false, by: "none" });
    expect(s.said.route!.choices!.length).toBeLessThanOrEqual(3);
    expect(s.reply.from).toEqual({ kind: "persona", persona: "rowan" });
    expect(s.reply.about).toEqual(s.said.about);
    expect(s.reply.route).toBeUndefined();
  });

  it("the answer to Rowan's question inherits its thread", () => {
    const asked = ctx({ messages: [msg("q", new Date(NOW - 60_000).toISOString(), { kind: "persona", persona: "rowan" }, "Should the reminder go a day before, or two?", { kind: "task", id: "t-rem" })] });
    expect(readThreadPlainly("a day before", asked)).toMatchObject({ about: { kind: "task", id: "t-rem" }, route: { sure: true, by: "reply" } });
  });

  it("a router that fails leaves the message in General and the turn goes on", async () => {
    const s = await turnOnFixture(createEchoRuntime({ delayMs: 0 }), { text: "hello" }, { route: async () => Promise.reject(new Error("down")), proposal: async () => null });
    expect(s.said.about).toEqual({ kind: "topic", id: "general" });
    expect(s.reply.from.kind).toBe("persona");
  });
});

describe("6. repeated corrections may only propose a Learned note", () => {
  it("three moves to one thread among the last ten propose a preference; it is never in force", async () => {
    const c = ctx({ threads: [summary("topic:general", "General"), summary("topic:billing", "Billing")] });
    const moves = [1, 2, 3].map((i) => ({ at: `2026-12-13T09:0${i}:00.000Z`, messageId: `m${i}`, to: "topic:billing" }));
    const router = createThreadRouter({ source: stubSource(c, moves) });
    expect(await createThreadRouter({ source: stubSource(c, moves.slice(0, 2)) }).proposal(SLUG)).toBeNull();
    const text = (await router.proposal(SLUG))!;
    expect(text).toMatch(/Billing/);

    const learned = new LearnedStore(join(mkdtempSync(join(tmpdir(), "route-learned-")), "learned.json"));
    const s = await turnOnFixture(createEchoRuntime({ delayMs: 0 }), { text: "invoice totals look wrong" }, router, learned);
    const mark = s.reply.parts.find((p) => p.kind === "learned");
    expect(mark).toMatchObject({ marks: [{ change: "proposed" }] });
    expect(learned.all().map((l) => l.state)).toEqual(["proposed"]);
    // Asked again: no second proposal, still not in force.
    await turnOnFixture(createEchoRuntime({ delayMs: 0 }), { text: "and the tax line" }, router, learned);
    expect(learned.all().map((l) => l.state)).toEqual(["proposed"]);
  });
});

describe("7. the replay sets the mode", () => {
  it("ships ask mode until the recorded replay passes, even with an auto override", () => {
    expect(DEFAULT_ROUTE_MODE).toBe("ask");
    expect(routeModeFromEnv({})).toBe("ask");
    expect(routeModeFromEnv({ ARCADIA_ROUTE_MODE: "auto" })).toBe("ask");
  });

  it("parses the classifier's answer and keeps the prompt to the candidates", () => {
    expect(parseThreadGuess('Sure: {"key": "new", "title": "Clinic hours", "sure": false, "maybe": ["topic:a"]}')).toEqual({ key: "new", title: "Clinic hours", sure: false, maybe: ["topic:a"] } satisfies ThreadGuess);
    expect(parseThreadGuess("no json")).toBeNull();
    const prompt = threadClassifierPrompt("make it bigger", routeCandidates(ctx()), [{ words: "the logo", to: "Logo" }]);
    expect(prompt).toContain("- topic:general: General");
    expect(prompt).toContain("“the logo” → Logo");
  });
});

describe("8. follow-ups use the latest exchange", () => {
  it.each([
    "send me a summary of this week",
    "please send the summary we wrote for that meeting"
  ])("passes the full request %s to Rowan", async (text) => {
    const inputs: CoordinatorTurnInput[] = [];
    const runtime: CoordinatorRuntime = {
      async *turn(input) {
        inputs.push(input);
        yield { kind: "done", text: "Here's the summary." };
      }
    };
    const router = createThreadRouter({ source: stubSource(ctx({ messages: backButton, tasks: [backTask] })) });
    const { reply } = await turnOnFixture(runtime, { text }, router);
    expect(inputs).toHaveLength(1);
    expect(inputs[0].text).toBe(text);
    expect(reply.parts).toContainEqual({ kind: "text", text: "Here's the summary." });
  });

  it.each(["What does this week look like", "Is it ready?", "Did that merge?"])("lets the classifier place the question %s", async (text) => {
    const classify = async (): Promise<ThreadGuess> => ({ key: "topic:billing", sure: true });
    const source = stubSource(ctx({ messages: backButton, tasks: [backTask], threads: [summary("topic:billing", "Billing")] }));
    const router = createThreadRouter({ source, classify, mode: "auto" });
    expect(await router.route(SLUG, text)).toEqual({ about: { kind: "topic", id: "billing" }, route: { sure: true, by: "model" } });
  });

  it("files a subjectless follow-up in the latest exchange after a topic switch", () => {
    const about = { kind: "topic", id: "billing" } as const;
    const c = ctx({ tasks: [backTask], messages: [
      ...backButton,
      msg("switch", "2026-12-13T10:28:00Z", { kind: "operator" }, "Let's look at billing", about),
      msg("billing-reply", "2026-12-13T10:29:00Z", { kind: "persona", persona: "rowan" }, "Here's the billing copy.", about),
      msg("progress", "2026-12-13T10:29:30Z", { kind: "system" }, "The worker is still going.", { kind: "task", id: BACK_TASK })
    ] });
    expect(readThreadPlainly("make that simpler", c)).toEqual({ about, route: { sure: true, by: "follow-up" } });
  });

  it("replays the Back-button exchange plus 'make it bigger': filed in the Back button's thread", () => {
    const at = Date.parse("2026-12-13T10:27:00.000Z");
    const c = ctx({ now: at, messages: backButton, tasks: [backTask], threads: [summary("topic:general", "General"), summary(`task:${BACK_TASK}`, BACK_TITLE)] });
    const r = readThreadPlainly("make it bigger", c)!;
    expect(r).toEqual({ about: { kind: "task", id: BACK_TASK }, route: { sure: true, by: "follow-up" }, relay: { taskId: BACK_TASK, title: BACK_TITLE } });
    expect(readThreadPlainly("do that", c)).toEqual(r);
    expect(readThreadPlainly("make it bigger", { ...c, now: NOW + 60 * 60_000 })).toEqual(r);
    expect(readThreadPlainly("make it bigger", { ...c, tasks: [{ ...backTask, status: "done" }] })).toEqual({ about: r.about, route: r.route });
    expect(readThreadPlainly("what's on the roadmap", c)).toBeNull();
  });

  it("ignores a background card attributed to the coordinator", () => {
    const card: ConversationMessage = {
      ...msg("card-event", "2026-12-13T10:29:59Z", { kind: "persona", persona: "rowan" }, "", { kind: "card", id: "unrelated" }),
      parts: [{ kind: "card", cardId: "unrelated" }]
    };
    const c = ctx({ messages: [...backButton, card], tasks: [backTask] });
    expect(readThreadPlainly("make that simpler", c)).toMatchObject({ about: { kind: "task", id: BACK_TASK }, route: { sure: true }, relay: { taskId: BACK_TASK } });
  });

  it("isn't sure which task 'make it bigger' means when one turn started several", () => {
    const at = Date.parse("2026-12-13T10:27:00.000Z");
    const twin = { ...backTask, id: "task_twin", title: "Fix the copy" };
    const reply: ConversationMessage = { ...backButton[2], parts: [...backButton[2].parts, { kind: "started", tasks: [BACK_TASK, twin.id] }] };
    const c = ctx({ now: at, messages: [...backButton.slice(0, 2), reply], tasks: [backTask, twin] });
    expect(readThreadPlainly("make it bigger", c)).toMatchObject({ route: { sure: false, question: "Which thread do you mean?", choices: [{ key: `task:${BACK_TASK}` }, { key: `task:${twin.id}` }] } });
  });

  it.each([
    ["delete that", false, "Which thread should this affect?"],
    ["please just delete that", false, "Which thread should this affect?"],
    ["could you also delete that", false, "Which thread should this affect?"],
    ["yes, delete it", false, "Which thread should this affect?"],
    ["ok, delete it", false, "Which thread should this affect?"],
    ["ok, publish that", false, "Which thread should this affect?"],
    ["send me that", false, "Which thread should this affect?"],
    ["make it public", false, "Which thread should this affect?"],
    ["get rid of all of those", false, "Which thread should this affect?"],
    ["send me a summary of this week, then delete it", false, "Which thread should this affect?"],
    ["sure, do that, then merge it", false, "Which thread should this affect?"],
    ["ok so publish that", false, "Which thread should this affect?"],
    ["yeah sure, delete it", false, "Which thread should this affect?"],
    ["ok so please go ahead and deploy that", false, "Which thread should this affect?"],
    ["alright then, yes, remove those", false, "Which thread should this affect?"],
    ["looks good to me now, so delete it", false, "Which thread should this affect?"],
    ["make that simpler", true, "Which thread do you mean?"]
  ])("asks once and runs no coordinator tools for %s when clarification is needed", async (text, fanOut, question) => {
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const log = { append: (m: ConversationMessage) => append(m) };
    const tasks = (await source.project(SLUG)).tasks.slice(0, 2);
    const latest = msg("last", "2026-12-31T10:00:00Z", { kind: "persona", persona: "rowan" }, "Here's what I found.", { kind: "task", id: tasks[0].id });
    if (fanOut) latest.parts.push({ kind: "started", tasks: tasks.map((t) => t.id) });
    append(latest);
    let turns = 0;
    const runtime: CoordinatorRuntime = { async *turn() { turns += 1; yield { kind: "done", text: "Unexpected runtime reply" }; } };
    const coordinator = createCoordinatorChat({ source, log, runtime, router: createThreadRouter({ source }) });
    await stream(coordinator, { text });
    const all = await source.conversation(SLUG);
    expect(turns).toBe(0);
    expect(all.filter((m) => m.from.kind === "persona" && m.parts.some((p) => p.kind === "text" && p.text === question))).toHaveLength(1);
    expect(all.at(-1)?.route?.question).toBe(question);
  });

  it.each([
    { text: "make it bigger", reply: "I started Ellis on a Back button.", by: "follow-up" },
    { text: "Bigger, please", reply: "I started Ellis on a Back button.", by: "follow-up" },
    { text: "The settings page", reply: "Which page should the button go on?", by: "reply" },
    { text: "The settings page", reply: "I started Ellis on a Back button.", by: null },
    { text: "Don't move it to Settings.", reply: "I started Ellis on a Back button.", by: "follow-up", noteOnly: true },
    { text: `Don't move the ${BACK_TITLE} to Settings.`, reply: "I started Ellis on a Back button.", by: "plain", noteOnly: true },
    { text: "Could we keep the previous label?", reply: "I started Ellis on a Back button.", by: null, noteOnly: true }
  ])("passes '$text' to the running worker in its thread", async ({ text, reply, by, noteOnly }) => {
    const pulls: PullRequests = { read: async () => ({ state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "a", title: "x" }), markReady: async () => {}, merge: async () => {} };
    const reviews: ReviewGate = { status: () => ({ state: "none" }) as never, start: () => ({ state: "running", startedAt: "t0" }), republish: async () => true };
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const log = { append: (m: ConversationMessage) => append(m) };
    const actions = createCoordinatorActions({ source, log, pulls, reviews, allowedRepos: async () => [], logFile: join(mkdtempSync(join(tmpdir(), "acts-")), "a.jsonl"), settleMs: 0 });
    const inputs: CoordinatorTurnInput[] = [];
    const told: string[] = [];
    const rowan: CoordinatorRuntime = {
      async *turn(input) {
        inputs.push(input);
        yield { kind: "session", id: "s1" };
        if (inputs.length === 1) {
          await input.actions!.find((a) => a.name === "start_task")!.run({ title: BACK_TITLE, acceptance: "A Back button on every view", persona: "ellis", quote: "Build a Back button" });
          yield { kind: "done", text: reply };
        } else {
          const taskId = input.about!.join(" ").match(/task (task_[0-9a-f]+)/)![1];
          expect(input.actions!.map((a) => a.name)).toEqual(noteOnly ? ["tell_worker"] : expect.arrayContaining(["tell_worker", "start_task", "stop_task", "raise_card"]));
          const tell = input.actions!.find((a) => a.name === "tell_worker")!;
          expect(await tell.run({ taskId: "older-task", message: text, quote: text })).toMatch(/belongs to another thread/);
          told.push(await tell.run({ taskId, message: text, quote: text }));
          yield { kind: "done", text: "I passed that to Ellis." };
        }
      }
    };
    const coordinator = createCoordinatorChat({ source, log, runtime: rowan, actions, router: createThreadRouter({ source }) });
    await stream(coordinator, { text: "Urgent: Build a Back button to return to the previous view" });
    const started = (await source.project(SLUG)).tasks.find((t) => t.title === BACK_TITLE)!;
    expect(started.status).toBe("running");

    const about = { kind: "task", id: started.id } as const;
    await stream(coordinator, by ? { text } : { text, about });
    const all = await source.conversation(SLUG);
    const follow = all.filter((m) => m.from.kind === "operator").at(-1)!;
    expect(follow.about).toEqual(about);
    expect(follow.thread?.title).toBe(BACK_TITLE);
    expect(follow.route).toEqual(by ? { sure: true, by } : undefined);
    expect(inputs[1].about!.join(" ")).toMatch(/tell_worker/);
    expect(told[0]).toMatch(/Told Ellis/);
    expect(all.at(-1)).toMatchObject({ from: { kind: "persona" }, about });
    expect(all.at(-1)?.parts.some((part) => part.kind === "start-idea")).toBe(false);
  });

  it.each<About>([{ kind: "card", id: "card-ppn-email" }, { kind: "step", code: "PPN-2" }])("keeps replies and Start offers in a selected $kind thread", async (about) => {
    let append: (message: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const turns: CoordinatorTurnInput[] = [];
    const coordinator = createCoordinatorChat({
      source, log: { append: (message) => append(message) },
      actions: () => [{ name: "start_task", description: "Start work", params: {}, run: async () => "Started" }],
      runtime: { async *turn(input) { turns.push(input); yield { kind: "done", text: "Here's my reply." }; } }
    });
    await stream(coordinator, { text: "The settings page", about });
    const answer = (await source.conversation(SLUG)).at(-1)!;
    expect(answer.about).toEqual(about);
    expect(turns[0].actions?.map((action) => action.name)).toEqual(["start_task"]);
    expect(answer.parts.some((part) => part.kind === "start-idea")).toBe(false);

    const before = (await source.project(SLUG)).tasks.length;
    await stream(coordinator, { text: "Maybe add a link to settings", about });
    expect(turns[1].actions).toBeUndefined();
    const idea = (await source.conversation(SLUG)).at(-1)!;
    expect(idea.about).toEqual(about);
    const offer = idea.parts.find((part) => part.kind === "start-idea");
    expect(offer).toBeDefined();
    expect((await source.project(SLUG)).tasks).toHaveLength(before);
    await coordinator.startIdea!(SLUG, offer!.messageId);
    expect((await source.project(SLUG)).tasks).toHaveLength(before + 1);
  });

  it.each([
    { text: "Maybe add exports to Billing copy", by: "plain", saved: true },
    { text: "Maybe make it bigger", by: "follow-up", saved: true },
    { text: "How is Billing copy doing?", by: "plain", saved: false }
  ])("keeps '$text' in its topic with read-only tools", async ({ text, by, saved }) => {
    let append: (message: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const topic = await source.addThread!(SLUG, { title: "Billing copy" });
    append(msg("last", new Date().toISOString(), { kind: "persona", persona: "rowan" }, "Here's the latest billing copy.", topic.about));
    const turns: CoordinatorTurnInput[] = [];
    const coordinator = createCoordinatorChat({
      source, log: { append: (message) => append(message) }, router: createThreadRouter({ source }),
      actions: () => [{ name: "start_task", description: "Start work", params: {}, run: async () => "Started" }],
      runtime: { async *turn(input) { turns.push(input); yield { kind: "done", text: "Here's my reply." }; } }
    });
    await stream(coordinator, { text });
    const [said, reply] = (await source.conversation(SLUG)).slice(-2);
    expect(said).toMatchObject({ about: topic.about, route: { by } });
    expect(reply.about).toEqual(topic.about);
    expect(turns).toHaveLength(1);
    expect(turns[0].actions).toBeUndefined();
    expect(reply.parts.some((part) => part.kind === "start-idea")).toBe(saved);
  });

  it.each(["yes, do that", "yes", "yep", "sure", "yes please", "sounds good"])("starts work after the operator answers %s to an explicit offer", async (answer) => {
    const pulls: PullRequests = { read: async () => ({ state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "a", title: "x" }), markReady: async () => {}, merge: async () => {} };
    const reviews: ReviewGate = { status: () => ({ state: "none" }) as never, start: () => ({ state: "running", startedAt: "t0" }), republish: async () => true };
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const log = { append: (m: ConversationMessage) => append(m) };
    const actions = createCoordinatorActions({ source, log, pulls, reviews, allowedRepos: async () => [], logFile: join(mkdtempSync(join(tmpdir(), "acts-")), "a.jsonl"), settleMs: 0 });
    append(msg("q", new Date().toISOString(), { kind: "persona", persona: "rowan" }, "Should I start Ellis on a Back button?", { kind: "topic", id: "general" }));
    const inputs: CoordinatorTurnInput[] = [];
    const rowan: CoordinatorRuntime = {
      async *turn(input) {
        inputs.push(input);
        yield { kind: "session", id: "s1" };
        const start = input.actions?.find((a) => a.name === "start_task");
        expect(start).toBeDefined();
        await start!.run({ title: BACK_TITLE, acceptance: "A Back button on every view", persona: "ellis", quote: answer });
        yield { kind: "done", text: "I started Ellis on a Back button." };
      }
    };
    const coordinator = createCoordinatorChat({ source, log, runtime: rowan, actions, router: createThreadRouter({ source }) });
    await stream(coordinator, { text: answer });
    expect(inputs).toHaveLength(1);
    const names = inputs[0].actions!.map((a) => a.name);
    expect(names).toEqual(answer === "yes, do that" ? expect.arrayContaining(["start_task", "stop_task", "raise_card", "tell_worker"]) : ["start_task"]);
    const all = await source.conversation(SLUG);
    expect(all.filter((m) => m.from.kind === "operator").at(-1)!.route).toMatchObject({ by: answer === "yes, do that" ? "follow-up" : "reply" });
    expect((await source.project(SLUG)).tasks.some((t) => t.title === BACK_TITLE)).toBe(true);
  });

  it("accepts a fresh work offer in a thread whose saved idea already started", async () => {
    let append: (message: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const { about } = await source.addThread!(SLUG, { title: "Billing copy" });
    let accepted = 0;
    const coordinator = createCoordinatorChat({
      source, log: { append: (message) => append(message) },
      actions: () => [{ name: "start_task", description: "Start work", params: {}, run: async () => { accepted += 1; return "Started"; } }],
      runtime: { async *turn(input) {
        if (input.text === "go ahead") {
          await input.actions!.find((action) => action.name === "start_task")!.run({});
          yield { kind: "done", text: "Started." };
        } else if (input.text === "What else should we do?") {
          yield { kind: "done", text: "Should I review the billing summary?" };
        } else {
          yield { kind: "done", text: "That could help." };
        }
      } }
    });
    await stream(coordinator, { text: "Maybe add a sample invoice", about });
    const saved = (await source.conversation(SLUG)).at(-1)?.parts.find((part) => part.kind === "start-idea");
    expect(saved).toBeDefined();
    await coordinator.startIdea!(SLUG, saved!.messageId);
    await stream(coordinator, { text: "What else should we do?", about });
    await stream(coordinator, { text: "go ahead", about });
    expect(accepted).toBe(1);
  });
});

/* ---------- helpers ---------- */

function fakeRes() {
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
  return res;
}

async function stream(coordinator: ReturnType<typeof createCoordinatorChat>, body: { text: string; about?: About }) {
  const res = fakeRes();
  await coordinator.stream(SLUG, body, {} as IncomingMessage, res as unknown as ServerResponse);
  expect(res.writableEnded).toBe(true);
}

/** One turn on the fixture host, its log the source's own conversation. "echo": the router the host builds in echo mode. */
async function turnOnFixture(runtime: CoordinatorRuntime, body: { text: string; about?: About }, router: Parameters<typeof createCoordinatorChat>[0]["router"] | "echo", learned?: LearnedStore) {
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
  const coordinator = createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime, router: router === "echo" ? threadRouterFromEnv({ source, env: {}, echo: true }) : router, learned });
  const before = new Set((await source.conversation(SLUG)).map((m) => m.id));
  await stream(coordinator, body);
  const fresh = (await source.conversation(SLUG)).filter((m) => !before.has(m.id));
  return { said: fresh.find((m) => m.from.kind === "operator")!, reply: fresh.at(-1)!, all: fresh };
}
