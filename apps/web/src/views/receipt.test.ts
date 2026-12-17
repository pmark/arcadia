/**
 * Receipts under operator messages (design/receipt.ts, components/Receipt.tsx),
 * task "Add receipts under operator messages":
 * 1. Sent, seen, handed to <worker> and answered show under each operator bubble.
 * 2. Each receipt is spoken once when voice is on (the herald here; the hook in
 *    receiptVoice.test.tsx).
 * 3. Tests cover each state.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SourceProvider } from "../client/data.tsx";
import { TalkProvider } from "../client/talk.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ConversationMessage, LoopTask, OperatorSource, PersonaId } from "../contract/operator.ts";
import { ReceiptHerald, receiptOf, stepWords, type Receipt, type ReceiptStep } from "../design/receipt.ts";
import { receiptsOf } from "../components/Receipt.tsx";
import { HistoryView, Message } from "./Conversation.tsx";
import { ThreadLine } from "./ThreadView.tsx";
import { RoomView } from "./Room.tsx";
import type { FullProject } from "./Project.tsx";

const SLUG = "ppn";
const at = (min: number) => new Date(Date.parse("2026-12-14T10:00:00.000Z") + min * 60_000).toISOString();
const op = (id: string, min: number, text: string, about?: ConversationMessage["about"]): ConversationMessage => ({
  id,
  project: SLUG,
  at: at(min),
  from: { kind: "operator" },
  parts: [{ kind: "text", text }],
  ...(about ? { about } : {})
});
const from = (id: string, min: number, who: PersonaId | "system", text: string, about?: ConversationMessage["about"]): ConversationMessage => ({
  id,
  project: SLUG,
  at: at(min),
  from: who === "system" ? { kind: "system" } : { kind: "persona", persona: who },
  parts: [{ kind: "text", text }],
  ...(about ? { about } : {})
});
const task = (id: string, over: Partial<LoopTask> = {}): LoopTask => ({
  id,
  planId: "talk",
  title: "Fix the email",
  acceptance: [],
  persona: "ellis",
  status: "running",
  dependsOn: [],
  order: 0,
  attempts: [{ id: "a1" } as LoopTask["attempts"][number]],
  openCardId: null,
  createdAt: at(1),
  ...over
});
const steps = (r: Receipt | null) => r?.steps;
const names = (id: PersonaId) => ({ rowan: "Rowan", ellis: "Ellis", quinn: "Quinn" })[id as string] ?? id;
const words = (r: Receipt) => r.steps.map((s) => stepWords(s, r, names, "rowan"));

const asked = op("m1", 0, "Fix the confirmation email", { kind: "topic", id: "general" });

describe("3. each state", () => {
  it("Sent: a stored operator message, nothing else yet", () => {
    expect(steps(receiptOf(asked, { messages: [asked] }))).toEqual(["sent"]);
    expect(words(receiptOf(asked, { messages: [asked] })!)).toEqual(["Sent"]);
  });

  it("Saved only: the host said its coordinator isn't running and nothing has come of the message; unknown claims nothing", () => {
    const off = receiptOf(asked, { messages: [asked], coordinatorOff: true })!;
    expect(off).toMatchObject({ steps: ["sent"], storedOnly: true });
    expect(words(off)).toEqual(["Saved only: Rowan isn't running here"]);
    // Not yet known (or live): plain Sent.
    expect(receiptOf(asked, { messages: [asked] })!.storedOnly).toBeUndefined();
    // Something came of it (an answer from earlier, when Rowan ran): what happened is said, not "Saved only".
    const reply = from("r1", 1, "rowan", "On it.");
    const answered = receiptOf(asked, { messages: [asked, reply], coordinatorOff: true })!;
    expect(answered.storedOnly).toBeUndefined();
    expect(words(answered)).toEqual(["Sent", "Seen by Rowan", "Answered"]);
    expect(receiptsOf([asked], [], null, true).get("m1")!.storedOnly).toBe(true);
  });

  it("only the operator's own messages carry a receipt", () => {
    const reply = from("r1", 1, "rowan", "On it.");
    expect(receiptOf(reply, { messages: [asked, reply] })).toBeNull();
    expect(receiptOf(from("s1", 1, "system", "note"), { messages: [asked] })).toBeNull();
  });

  it("Seen: the coordinator's live turn on it has begun writing or using a tool; thinking alone is not seen", () => {
    const turn = { said: { id: "m1" }, text: "", tool: null, reply: null };
    expect(steps(receiptOf(asked, { messages: [asked], turn }))).toEqual(["sent"]);
    expect(steps(receiptOf(asked, { messages: [asked], turn: { ...turn, text: "On" } }))).toEqual(["sent", "seen"]);
    expect(steps(receiptOf(asked, { messages: [asked], turn: { ...turn, tool: "Read" } }))).toEqual(["sent", "seen"]);
    // Another message's turn says nothing about this one.
    expect(steps(receiptOf(asked, { messages: [asked], turn: { ...turn, said: { id: "other" }, text: "x" } }))).toEqual(["sent"]);
    expect(words(receiptOf(asked, { messages: [asked], turn: { ...turn, text: "On" } })!)).toEqual(["Sent", "Seen by Rowan"]);
  });

  it("Handed to <worker>: a task started from it went to a worker (in its thread, or carrying its words)", () => {
    const moved = op("m1", 0, "Fix the confirmation email", { kind: "task", id: "t1" });
    const r = receiptOf(moved, { messages: [moved], tasks: [task("t1")] })!;
    expect(r.steps).toEqual(["sent", "seen", "handed"]);
    expect(r.worker).toBe("ellis");
    expect(words(r)).toEqual(["Sent", "Seen by Rowan", "Handed to Ellis"]);
    // Its words as the task's ask, wherever the task's thread is.
    const byAsk = receiptOf(asked, { messages: [asked], tasks: [task("t2", { ask: "Fix the confirmation email", persona: "quinn" })] })!;
    expect(words(byAsk)).toEqual(["Sent", "Seen by Rowan", "Handed to Quinn"]);
  });

  it("not handed: a task still waiting for a worker, one that was there before the message, or one withdrawn", () => {
    const moved = op("m1", 0, "How is it going?", { kind: "task", id: "t1" });
    expect(steps(receiptOf(moved, { messages: [moved], tasks: [task("t1", { attempts: [], status: "ready" })] }))).toEqual(["sent"]);
    expect(steps(receiptOf(moved, { messages: [moved], tasks: [task("t1", { createdAt: at(-60) })] }))).toEqual(["sent"]);
    expect(steps(receiptOf(moved, { messages: [moved], tasks: [task("t1", { withdrawn: true })] }))).toEqual(["sent"]);
  });

  it("Answered: a crew member spoke after it in its thread", () => {
    const reply = from("r1", 1, "rowan", "On it.", { kind: "topic", id: "general" });
    expect(steps(receiptOf(asked, { messages: [asked, reply] }))).toEqual(["sent", "seen", "answered"]);
    expect(words(receiptOf(asked, { messages: [asked, reply] })!)).toEqual(["Sent", "Seen by Rowan", "Answered"]);
    // The live turn's reply counts before the refetched log carries it.
    const turn = { said: { id: "m1" }, text: "On it.", tool: null, reply: { from: { kind: "persona" as const, persona: "rowan" as const } } };
    expect(steps(receiptOf(asked, { messages: [asked], turn }))).toEqual(["sent", "seen", "answered"]);
  });

  it("not answered: a system note, a reply in another thread, or one from before it", () => {
    const note = from("s1", 1, "system", "The coordinator couldn't answer.", { kind: "topic", id: "general" });
    const elsewhere = from("r1", 1, "rowan", "Other news.", { kind: "topic", id: "billing" });
    const earlier = from("r0", -1, "rowan", "Hello.", { kind: "topic", id: "general" });
    expect(steps(receiptOf(asked, { messages: [earlier, asked, note, elsewhere] }))).toEqual(["sent"]);
    const failedTurn = { said: { id: "m1" }, text: "", tool: null, reply: { from: { kind: "system" as const } } };
    // A turn that ended in a system note still reached the coordinator: seen, not answered.
    expect(steps(receiptOf(asked, { messages: [asked], turn: failedTurn }))).toEqual(["sent", "seen"]);
  });

  it("not handed by words alone: a task made before it, or one a later message with the same words asked for", () => {
    const short = op("m1", 0, "yes", { kind: "topic", id: "general" });
    const again = op("m2", 2, "yes", { kind: "topic", id: "general" });
    // The task was made before this message was said.
    expect(steps(receiptOf(again, { messages: [short, again], tasks: [task("t3", { ask: "yes", createdAt: at(1) })] }))).toEqual(["sent"]);
    // The same words said again before the task was made: only the later message was handed.
    const made = task("t3", { ask: "yes", createdAt: at(3) });
    expect(steps(receiptOf(short, { messages: [short, again], tasks: [made] }))).toEqual(["sent"]);
    expect(steps(receiptOf(again, { messages: [short, again], tasks: [made] }))).toEqual(["sent", "seen", "handed"]);
  });

  it("not answered by a reply that came after the operator spoke again in the thread", () => {
    const later = op("m2", 2, "And the invoice?", { kind: "topic", id: "general" });
    const reply = from("r1", 3, "rowan", "The invoice is fine.", { kind: "topic", id: "general" });
    expect(steps(receiptOf(asked, { messages: [asked, later, reply] }))).toEqual(["sent"]);
    expect(steps(receiptOf(later, { messages: [asked, later, reply] }))).toEqual(["sent", "seen", "answered"]);
  });

  it("all four, in the order they happen", () => {
    const moved = op("m1", 0, "Fix the confirmation email", { kind: "task", id: "t1" });
    const reply = from("r1", 1, "rowan", "Ellis is on it.", { kind: "task", id: "t1" });
    const r = receiptOf(moved, { messages: [moved, reply], tasks: [task("t1")] })!;
    expect(words(r)).toEqual(["Sent", "Seen by Rowan", "Handed to Ellis", "Answered"]);
  });

  it("the turn's own message gets a receipt before the refetched log carries it", () => {
    const said = op("m9", 5, "New words", { kind: "topic", id: "general" });
    const map = receiptsOf([asked], [], { said, text: "Re", tool: null, reply: null });
    expect(steps(map.get("m9") ?? null)).toEqual(["sent", "seen"]);
    expect(steps(map.get("m1") ?? null)).toEqual(["sent"]);
  });
});

describe("2. each receipt is spoken once (the herald)", () => {
  const sentence = (s: ReceiptStep, r: Receipt) => stepWords(s, r, names, "rowan");
  const rc = (...st: ReceiptStep[]): Receipt => ({ steps: st, worker: st.includes("handed") ? "ellis" : null });

  it("the first look at a Project says nothing: old receipts are not news", () => {
    const h = new ReceiptHerald();
    expect(h.news(SLUG, [{ id: "old", receipt: rc("sent", "seen", "answered") }], sentence)).toEqual([]);
    expect(h.news(SLUG, [{ id: "old", receipt: rc("sent", "seen", "answered") }], sentence)).toEqual([]);
  });

  it("each step is said as it happens, and never again", () => {
    const h = new ReceiptHerald();
    h.news(SLUG, [], sentence);
    expect(h.news(SLUG, [{ id: "m", receipt: rc("sent") }], sentence)).toEqual(["Sent."]);
    expect(h.news(SLUG, [{ id: "m", receipt: rc("sent") }], sentence)).toEqual([]);
    expect(h.news(SLUG, [{ id: "m", receipt: rc("sent", "seen") }], sentence)).toEqual(["Seen by Rowan."]);
    expect(h.news(SLUG, [{ id: "m", receipt: rc("sent", "seen", "answered") }], sentence)).toEqual(["Answered."]);
    // Handed lands after the answer: only it is said, the answer not again.
    expect(h.news(SLUG, [{ id: "m", receipt: rc("sent", "seen", "handed", "answered") }], sentence)).toEqual(["Handed to Ellis."]);
    expect(h.news(SLUG, [{ id: "m", receipt: rc("sent", "seen", "handed", "answered") }], sentence)).toEqual([]);
  });

  it("steps reached together are one sentence; steps another voice already said are skipped", () => {
    const h = new ReceiptHerald();
    h.news(SLUG, [], sentence);
    expect(h.news(SLUG, [{ id: "a", receipt: rc("sent", "seen") }], sentence)).toEqual(["Sent. Seen by Rowan."]);
    h.mark("b", "sent", "seen", "answered");
    expect(h.news(SLUG, [{ id: "b", receipt: rc("sent", "seen", "answered") }], sentence)).toEqual([]);
  });

  it("each Project primes on its own first look", () => {
    const h = new ReceiptHerald();
    h.news("one", [], sentence);
    expect(h.news("two", [{ id: "x", receipt: rc("sent") }], sentence)).toEqual([]);
    expect(h.news("one", [{ id: "y", receipt: rc("sent") }], sentence)).toEqual(["Sent."]);
  });
});

describe("1. receipts show under each operator bubble", () => {
  const wrap = (source: OperatorSource, el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(SourceProvider, { source, children: createElement(TalkProvider, { children: el }) }));
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  async function setting() {
    // One instant for the whole test: the fixture's say() stores the message and its acknowledgement
    // with two clock reads, and a millisecond tick between them would make the acknowledgement answer it.
    const instant = new Date().toISOString();
    const source = createFixtureSource({ now: () => instant });
    const project: FullProject = await source.project(SLUG);
    return { source, project, people: await source.personas(), cards: await source.cards({ project: SLUG }) };
  }

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("History: every operator bubble has its receipt under it; other speakers have none", async () => {
    // A card in History asks whether the screen is a phone.
    (globalThis as { window?: unknown }).window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { hash: "", search: "" } };
    const s = await setting();
    const messages = await s.source.conversation(SLUG);
    const threads = (await s.source.threads!(SLUG, { all: true, limit: 100 })).threads;
    const html = wrap(s.source, createElement(HistoryView, { project: s.project, people: s.people, messages, cards: s.cards, threads }));
    const items = html.split(/<li class="msg"/).slice(1);
    const operator = items.filter((li) => li.includes('data-from="operator"'));
    expect(operator.length).toBeGreaterThan(0);
    for (const li of operator) expect(li).toMatch(/<p class="receipt t-label on-sky"[^>]*>.*Sent/s);
    for (const li of items.filter((x) => !x.includes('data-from="operator"'))) expect(li).not.toContain('class="receipt');
    // The fixture's email request started Ellis's task and Rowan answered: all four steps, in order, after the bubble.
    const email = operator.find((li) => li.includes("confirmation email shows our company name"))!;
    expect(text(email.slice(email.indexOf('class="receipt')))).toMatch(/Sent Seen by Rowan Handed to Ellis Answered/);
    expect(email.indexOf('class="bubble"')).toBeLessThan(email.indexOf('class="receipt'));
  });

  it("the room's just-said pair shows Sent the moment it is stored", async () => {
    const s = await setting();
    const before = (await s.source.conversation(SLUG)).map((m) => m.id);
    await s.source.say(SLUG, "Hello there");
    const messages = await s.source.conversation(SLUG);
    const threads = (await s.source.threads!(SLUG, { all: true, limit: 100 })).threads;
    const room = wrap(s.source, createElement(RoomView, { project: s.project, people: s.people, threads, messages, cards: s.cards, before }));
    const pair = room.slice(room.indexOf('aria-label="Just said"'));
    expect(pair).toMatch(/Hello there.*<p class="receipt t-label on-sky" data-receipt="sent">.*Sent/s);
  });

  it("Message and the thread view's line draw a given receipt under the bubble, each step with a tick", async () => {
    const s = await setting();
    const r: Receipt = { steps: ["sent", "seen", "handed", "answered"], worker: "ellis" };
    const cards = new Map(s.cards.map((c) => [c.id, c]));
    const message = wrap(s.source, createElement("ol", null, createElement(Message, { message: asked, project: s.project, people: s.people, cards, receipt: r })));
    expect(text(message)).toMatch(/Fix the confirmation email .* Sent Seen by Rowan Handed to Ellis Answered/);
    expect(message.match(/class="receipt-step"/g)).toHaveLength(4);
    expect(message.match(/<svg class="glyph sz-sm"[^>]*aria-hidden="true"/g)).toHaveLength(4);
    const line = wrap(s.source, createElement("ol", null, createElement(ThreadLine, { message: asked, coordinator: "rowan", project: s.project, people: s.people, cards, receipt: r })));
    expect(line).toMatch(/<p class="receipt t-label tmsg-receipt" data-receipt="answered">/);
    expect(line.indexOf("tmsg-bubble")).toBeLessThan(line.indexOf('class="receipt'));
  });
});
