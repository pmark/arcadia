/**
 * The thread view and the thread mark (views/ThreadView.tsx,
 * components/ThreadMark.tsx, design/thread.ts). One describe per acceptance
 * criterion of "Build the thread view and the thread mark".
 */
import { afterEach, describe, expect, it } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SourceProvider } from "../client/data.tsx";
import { TalkProvider } from "../client/talk.tsx";
import { href, isThreadSheet, parse } from "../client/router.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ConversationMessage, OperatorSource, PersonaId } from "../contract/operator.ts";
import type { ThreadSummary } from "../contract/threads.ts";
import { VoiceProvider } from "../voice/VoiceProvider.tsx";
import { parse as hear } from "../voice/grammar.ts";
import { earlierSentence, lineSentence, threadSentence } from "../voice/sentences.ts";
import { contrast, hexToRgb } from "../design/brand.ts";
import { markedMessages, matchThread, speakerOf, threadFold, threadOfCard, THREAD_NEWEST } from "../design/thread.ts";
import { ThreadMark } from "../components/ThreadMark.tsx";
import { ThreadView, forwardedIn, turnIn } from "./ThreadView.tsx";
import { HistoryView } from "./Conversation.tsx";
import { RoomView } from "./Room.tsx";
import { NARROW, threadShowsRoom, type FullProject } from "./Project.tsx";
import { appCss } from "../../scripts/css-sources.mjs";

const SLUG = "ppn";
const css = appCss();
const tokens = readFileSync(fileURLToPath(new URL("../styles/tokens.css", import.meta.url)), "utf8");

const wrap = (source: OperatorSource, el: ReactElement) => renderToStaticMarkup(createElement(SourceProvider, { source, children: createElement(TalkProvider, { children: el }) }));
const entities = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const visible = (html: string) =>
  entities(
    html
      .replace(/<title>.*?<\/title>/gs, " ")
      .replace(/<(\w+)[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>.*?<\/\1>/gs, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string, within = css): string {
  const at = within.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return within.slice(at, within.indexOf("}", at));
}

let n = 0;
const msg = (from: ConversationMessage["from"], text: string, over: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id: `m${++n}`,
  project: SLUG,
  at: new Date(Date.UTC(2026, 11, 10, 5, n)).toISOString(),
  from,
  parts: [{ kind: "text", text }],
  thread: { key: "task:t1", title: "Check the email" },
  ...over
});
const op = (text: string) => msg({ kind: "operator" }, text);
const by = (persona: PersonaId, text: string) => msg({ kind: "persona", persona }, text);

const summary = (over: Partial<ThreadSummary> = {}): ThreadSummary => ({
  key: "task:t1",
  about: { kind: "task", id: "t1" },
  title: "Check the email",
  needsYou: false,
  openCardId: null,
  unseen: 0,
  messages: 1,
  lastAt: "2026-12-10T05:00:00.000Z",
  lastMessageId: "m1",
  preview: "",
  cleared: false,
  who: "ellis",
  done: false,
  waiting: false,
  ...over
});

async function setting(source: OperatorSource = createFixtureSource()) {
  const project: FullProject = await source.project(SLUG);
  return { source, project, people: await source.personas(), cards: await source.cards({ project: SLUG }) };
}

async function view(messages: ConversationMessage[], over: Partial<ThreadSummary> = {}, source?: OperatorSource) {
  const s = await setting(source);
  const t = summary({ messages: messages.length, ...over });
  const html = wrap(
    s.source,
    createElement(ThreadView, { project: s.project, people: s.people, thread: t, messages, cards: new Map(s.cards.map((c) => [c.id, c])), coordinator: "rowan", onClose: () => {}, now: Date.parse("2026-12-10T08:00:00.000Z") })
  );
  return { html, ...s, t };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("1. phone: full sheet; desk: right pane with ✕ and no title bar", () => {
  it("opens as a dialog sheet whose first line is the summary, with no title bar", async () => {
    const { html } = await view([op("Hello")]);
    expect(html).toMatch(/<div class="sheet thread-sheet" role="dialog" aria-modal="true" aria-label="Task: Check the email"/);
    // The first thing in the sheet is the summary line: no label row, no "thread details" bar.
    expect(html).toMatch(/<div class="sheet thread-sheet"[^>]*><div class="thread-head">/);
    expect(html).not.toContain("t-label\">thread");
    expect(html).toMatch(/<button[^>]*class="btn btn-quiet thread-close"[^>]*aria-label="Back to the room"/);
  });

  it("a desk shows the right-edge pane with ✕; a phone the whole screen, ✕ swapped for ⌄", () => {
    // Desk: the shared sheet is the right-edge pane; ⌄ is hidden there.
    expect(rule(".sheet")).toMatch(/right: var\(--space-gap-related\)/);
    expect(rule(".thread-down")).toMatch(/display: none/);
    const phone = css.slice(css.indexOf("/* Phone: the full sheet, edge to edge"));
    const block = phone.slice(0, phone.indexOf("\n}\n"));
    expect(block).toMatch(/@media \(max-width: 700px\)/);
    expect(block).toMatch(/\.thread-sheet \{[^}]*top: 0;[^}]*border-radius: 0;/);
    expect(block).toMatch(/\.thread-down \{\s*display: inline-flex;/);
    expect(block).toMatch(/\.thread-close \{\s*display: none;/);
    // The shared phone sheet already runs edge to edge (left 0, right 0, bottom 0).
    expect(css).toMatch(/\.sheet,\s*\.sheet-wide \{\s*top: var\(--space-gap-related\);\s*right: 0;\s*bottom: 0;\s*left: 0;/);
  });
});

describe("2. summary line, then the open card, the first message, '⌃ N', and the newest 5", () => {
  it("draws glyph, title, owner insignia, age and ⌄ in that order", async () => {
    const { html } = await view([op("Hello")], { openCardId: null, waiting: true });
    const head = /<div class="thread-head">(.*?)<\/div><div class="thread-scroll/s.exec(html)![1];
    const at = (needle: string) => {
      const i = head.indexOf(needle);
      expect(i, needle).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(at('data-status="waiting"')).toBeLessThan(at('class="thread-head-title">Check the email<'));
    expect(at('class="thread-head-title"')).toBeLessThan(at('class="insignia-plate sz-xs"'));
    expect(head).toContain('aria-label="Ellis, ');
    expect(at('class="insignia-plate sz-xs"')).toBeLessThan(at('class="thread-age t-small"'));
    expect(head).toMatch(/<span class="thread-age t-small" aria-label="3h ago">3h<\/span>/);
    expect(at('class="thread-age')).toBeLessThan(at("thread-down"));
  });

  it("puts the open card first, then the first message, '⌃ N', and the newest five", async () => {
    const s = await setting();
    const card = s.cards.find((c) => c.answer === null && c.options.length > 0)!;
    const list = Array.from({ length: 9 }, (_, i) => (i % 2 ? by("rowan", `reply ${i}`) : op(`said ${i}`)));
    const { html } = await view(list, { openCardId: card.id }, s.source);
    const cardAt = html.indexOf('<article class="thread-card');
    const firstAt = html.indexOf("said 0");
    const foldAt = html.indexOf('class="btn btn-quiet thread-earlier"');
    expect(cardAt).toBeGreaterThan(0);
    expect(cardAt).toBeLessThan(firstAt);
    expect(firstAt).toBeLessThan(foldAt);
    expect(html).toMatch(/aria-label="Show 3 earlier messages"><svg[^>]*>.*?<\/svg><span>3<\/span>/s);
    for (const hidden of ["reply 1", "said 2", "reply 3"]) expect(html).not.toContain(hidden);
    for (const shown of ["said 4", "reply 5", "said 6", "reply 7", "said 8"]) expect(html.indexOf(shown)).toBeGreaterThan(foldAt);
    expect(html.match(/class="tmsg"/g)).toHaveLength(1 + THREAD_NEWEST);
  });

  it("folds only when there is something to fold, and unfolds everything", () => {
    const six = [1, 2, 3, 4, 5, 6];
    expect(threadFold(six, false)).toEqual({ first: 1, folded: 0, rest: [2, 3, 4, 5, 6] });
    expect(threadFold([...six, 7, 8], false)).toEqual({ first: 1, folded: 2, rest: [4, 5, 6, 7, 8] });
    expect(threadFold([...six, 7, 8], true)).toEqual({ first: 1, folded: 0, rest: [2, 3, 4, 5, 6, 7, 8] });
    expect(threadFold([], false)).toEqual({ first: null, folded: 0, rest: [] });
  });
});

describe("3. speakers, with token contrast checks", () => {
  it("draws the operator solid, Rowan on a plate with no name line, workers dashed under their name, Arcadia as a notice", async () => {
    const { html } = await view([op("Ship it"), by("rowan", "On it"), by("ellis", "PR is green"), msg({ kind: "system" }, "Task started")]);
    const line = (speaker: string) => new RegExp(`<li class="tmsg" data-speaker="${speaker}" data-id="[^"]*">(.*?)</li>`, "s").exec(html)![1];
    expect(line("operator")).toMatch(/class="tmsg-bubble"/);
    expect(line("operator")).not.toContain("insignia");
    expect(line("coordinator")).toMatch(/^<span class="insignia-plate sz-lg">/);
    expect(line("coordinator")).not.toContain("tmsg-name");
    expect(visible(line("coordinator"))).not.toMatch(/Rowan/);
    expect(line("worker")).toMatch(/<span class="tmsg-name t-small">Ellis<\/span>/);
    expect(line("worker")).not.toContain("insignia-plate");
    expect(html).not.toMatch(/\bworker\b(?!")/i);
    expect(line("arcadia")).toMatch(/<p class="tmsg-pill t-small"><span class="sr-only">Arcadia: <\/span>Task started<\/p>/);
    expect(speakerOf({ from: { kind: "persona", persona: "mira" } }, "mira")).toEqual({ kind: "coordinator", persona: "mira" });
  });

  it("styles each speaker from tokens: a solid fill, a tail, a dashed edge, a notice", () => {
    expect(rule('.tmsg[data-speaker="operator"] .tmsg-bubble')).toMatch(/background: var\(--color-line-focus\);[^}]*color: var\(--color-ink-inverse\)/s);
    expect(rule('.tmsg[data-speaker="coordinator"] .tmsg-bubble')).toMatch(/border-top-left-radius: var\(--radius-bubble-tail\)/);
    expect(rule('.tmsg[data-speaker="worker"] .tmsg-bubble')).toMatch(/border: 1px dashed var\(--color-line-strong\)/);
    expect(rule(".tmsg-pill")).toMatch(/padding: var\(--space-gap-related\) var\(--space-inset-control\);[^}]*border-radius: var\(--radius-control\);[^}]*background: var\(--color-surface-sunken\);[^}]*color: var\(--color-ink-secondary\)/s);
    expect(rule(".tmsg-name")).toMatch(/color: var\(--color-ink-secondary\)/);
    expect(rule(".tmsg-time")).toMatch(/color: var\(--color-ink-muted\)/);
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`meets WCAG contrast in the ${scheme} tokens`, () => {
      const t = tokenColours(scheme);
      const canvas = t("--color-surface-canvas");
      const raised = over(t("--color-surface-raised"), canvas);
      const bubble = over(t("--color-surface-panel"), raised);
      const pill = over(t("--color-surface-sunken"), raised);
      const pairs: [string, RGBA, RGBA, number][] = [
        ["operator words on its solid bubble", t("--color-ink-inverse"), t("--color-line-focus"), 4.5],
        ["Rowan's and workers' words", t("--color-ink-primary"), bubble, 4.5],
        ["a worker's name", t("--color-ink-secondary"), raised, 4.5],
        ["a worker's dashed edge", t("--color-line-strong"), raised, 3],
        ["Arcadia's pill", t("--color-ink-secondary"), pill, 4.5],
        ["the time", t("--color-ink-muted"), raised, 4.5],
        ["the thread mark in a panel", t("--color-ink-secondary"), over(t("--color-surface-panel"), canvas), 4.5]
      ];
      for (const [what, fg, bg, min] of pairs) expect(contrast(rgb(over(fg, bg)), rgb(bg)), what).toBeGreaterThanOrEqual(min);
    });
  }
});

describe("4. the composer answers in the thread; the card sheet route", () => {
  it("shows Rowan's insignia, the field with no placeholder, and the mic", async () => {
    (globalThis as { window?: unknown }).window = { location: { hash: "#/p/ppn/thread/task%3At1", search: "" }, addEventListener() {}, removeEventListener() {} };
    const s = await setting();
    const html = wrap(
      s.source,
      createElement(VoiceProvider, {
        enabled: true,
        children: createElement(ThreadView, { project: s.project, people: s.people, thread: summary(), messages: [op("Hi")], cards: new Map(), coordinator: "rowan", onClose: () => {} })
      })
    );
    const composer = /<div class="thread-composer"[^>]*>.*$/s.exec(html)![0];
    expect(composer).toMatch(/^<div class="thread-composer" data-composer="thread" data-slug="[^"]+"><span class="insignia-plate sz-md"><svg[^>]*aria-label="Rowan, /);
    expect(composer).toMatch(/<textarea(?![^>]*placeholder)[^>]*>/);
    expect(composer).toMatch(/<label class="sr-only"[^>]*>Reply to Rowan in Check the email<\/label>/);
    expect(composer).toMatch(/class="btn mic"/);
  });

  it("routes #/p/:slug/card/:id to the card's thread, and #/p/:slug/thread/:key both ways", async () => {
    expect(parse("#/p/ppn/card/card-ppn-permit")).toEqual({ name: "project", slug: "ppn", tab: "map", sheet: { kind: "card", id: "card-ppn-permit" } });
    expect(href({ name: "project", slug: "ppn", tab: "map", sheet: { kind: "card", id: "card-ppn-permit" } })).toBe("#/p/ppn/card/card-ppn-permit");
    const key = href({ name: "project", slug: "ppn", tab: "map", sheet: { kind: "thread", id: "task:talk-email" } });
    expect(key).toBe("#/p/ppn/thread/task%3Atalk-email");
    expect(parse(key)).toEqual({ name: "project", slug: "ppn", tab: "map", sheet: { kind: "thread", id: "task:talk-email" } });
    expect(isThreadSheet({ kind: "card", id: "x" })).toBe(true);
    expect(isThreadSheet({ kind: "task", id: "x" })).toBe(false);
    // A card waiting in its task's thread opens that thread; one with its own thread opens its own.
    const t = [summary({ key: "task:t1", openCardId: "c1" }), summary({ key: "card:c2", about: { kind: "card", id: "c2" } })];
    expect(threadOfCard("c1", t)).toBe("task:t1");
    expect(threadOfCard("c2", t)).toBe("card:c2");
    expect(threadOfCard("c3", t, "t1")).toBe("task:t1");
    expect(threadOfCard("c4", t)).toBe("card:c4");
  });

  it("the room draws the card's thread over itself when the card sheet is open", async () => {
    const s = await setting();
    const threads = (await s.source.threads!(SLUG, { all: true, limit: 100 })).threads;
    const asking = threads.find((t) => t.openCardId)!;
    const html = wrap(
      s.source,
      createElement(RoomView, { project: s.project, people: s.people, threads, messages: await s.source.conversation(SLUG), cards: s.cards, openKey: threadOfCard(asking.openCardId!, threads), onOpen: () => {} })
    );
    expect(html).toContain('class="sheet thread-sheet"');
    expect(html).toContain(`class="thread-head-title">${entitiesOut(asking.title)}<`);
  });
});

describe("5. ThreadMark: 13 units of ink.secondary, a 1.5-unit arc, ▲ only when it needs you, inverse on the sky", () => {
  it("draws the name and the arc: radius 13.5, meeting the bubble 16 in, 1.5 wide", () => {
    const html = renderToStaticMarkup(createElement(ThreadMark, { name: "Check the email", to: "#/p/ppn/thread/task%3At1" }));
    expect(html).toMatch(/<svg class="thread-mark-arc" viewBox="0 0 32 16" aria-hidden="true"><path d="M16.75 16 A13.5 13.5 0 0 1 30.25 2.5 H32" fill="none" stroke="currentColor" stroke-width="1.5"/);
    expect(visible(html)).toBe("Check the email");
    // The arc's box is drawn at one unit per CSS pixel, so its stroke is 1.5 and it starts 16.75 - 0.75 = 16 in.
    expect(rule(".thread-mark-arc")).toMatch(/width: 32px;\s*height: 16px;/);
    const mark = rule(".thread-mark");
    expect(mark).toMatch(/font-size: 13px;/);
    expect(mark).toMatch(/color: var\(--color-ink-secondary\);/);
    // The stack's gap less 3: the arc ends 3 above the bubble.
    expect(mark).toMatch(/margin-bottom: calc\(3px - var\(--space-gap-related\)\);/);
  });

  it("shows ▲ only when a question waits", () => {
    const quiet = renderToStaticMarkup(createElement(ThreadMark, { name: "A", to: "#" }));
    const asks = renderToStaticMarkup(createElement(ThreadMark, { name: "A", to: "#", needsYou: true }));
    expect(quiet).not.toContain("▲");
    expect(asks).toMatch(/<span class="thread-mark-ask" aria-hidden="true">▲<\/span>/);
  });

  it("takes ink.inverse on the day sky and ink.secondary on the night sky", () => {
    const sky = renderToStaticMarkup(createElement(ThreadMark, { name: "A", to: "#", sky: true }));
    expect(sky).toContain('data-sky=""');
    expect(rule(".thread-mark[data-sky]")).toMatch(/color: var\(--color-ink-inverse\)/);
    expect(rule(':root[data-scheme="dark"] .thread-mark[data-sky]')).toMatch(/color: var\(--color-ink-secondary\)/);
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-scheme="light"\]\) \.thread-mark\[data-sky\] \{\s*color: var\(--color-ink-secondary\);/);
  });
});

describe("6. the mark is in History and the room, never in a thread; once per run", () => {
  it("marks the first of each run; a new thread, a day divider or a time pill starts a new mark", () => {
    const m = (id: string, thread: string | null) => ({ kind: "message" as const, id, thread });
    const marked = markedMessages([m("a", "t:1"), m("b", "t:1"), m("c", "t:2"), m("d", "t:2"), { kind: "day" }, m("e", "t:2"), { kind: "time" }, m("f", "t:2"), m("g", "t:1"), m("h", null)]);
    expect([...marked]).toEqual(["a", "c", "e", "f", "g"]);
  });

  it("History draws one mark per run, linking into the thread, with ▲ where a question waits", async () => {
    // Cards in History ask whether this is a phone.
    (globalThis as { window?: unknown }).window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { hash: "", search: "" } };
    const s = await setting();
    const messages = await s.source.conversation(SLUG);
    const threads = (await s.source.threads!(SLUG, { all: true, limit: 100 })).threads;
    const html = wrap(s.source, createElement(HistoryView, { project: s.project, people: s.people, messages, cards: s.cards, threads }));
    const marks = [...html.matchAll(/<a class="thread-mark" href="([^"]*)" data-sky="" aria-label="in thread ([^"]*)">/g)];
    expect(marks.length).toBeGreaterThan(1);
    expect(marks.length).toBeLessThan(messages.length);
    // Never twice in a row for the same thread, unless a day divider came between.
    const items = [...html.matchAll(/<li class="(msgs-day|msg)"[^>]*>(.*?)(?=<li class="(?:msgs-day|msg)"|<\/ol>)/gs)];
    let last: string | null = null;
    for (const [, kind, body] of items) {
      if (kind === "msgs-day") {
        last = null;
        continue;
      }
      const to = /<a class="thread-mark" href="([^"]*)"/.exec(body)?.[1] ?? null;
      if (to) expect(to).not.toBe(last);
      if (to) last = to;
    }
    for (const [, to, name] of marks) {
      const place = parse(entities(to));
      expect(place.name === "project" && place.sheet?.kind).toBe("thread");
      const key = place.name === "project" ? place.sheet!.id : "";
      expect(entities(name)).toBe(threads.find((t) => t.key === key)?.title ?? entities(name));
    }
    const asking = threads.find((t) => t.openCardId && messages.some((m) => m.thread?.key === t.key))!;
    expect(html).toMatch(new RegExp(`href="${href({ name: "project", slug: SLUG, tab: "map", sheet: { kind: "thread", id: asking.key } }).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>.*?<span class="thread-mark-ask"`, "s"));
  });

  it("the room's routed pair carries its thread's mark; the thread view carries none", async () => {
    const source = createFixtureSource();
    const s = await setting(source);
    const before = (await source.conversation(SLUG)).map((m) => m.id);
    await source.say(SLUG, "Hello there");
    const messages = await source.conversation(SLUG);
    const threads = (await source.threads!(SLUG, { all: true, limit: 100 })).threads;
    const room = wrap(source, createElement(RoomView, { project: s.project, people: s.people, threads, messages, cards: s.cards, before }));
    expect(room.match(/class="thread-mark"/g)).toHaveLength(1);
    expect(room).toMatch(/<section class="room-routed stack" aria-label="Just said">.*?<a class="thread-mark" href="#\/p\/ppn\/thread\/topic%3Ageneral" data-sky="" aria-label="in thread General">/s);
    const general = messages.filter((m) => m.thread?.key === "topic:general");
    const inside = await view(general, { key: "topic:general", about: { kind: "topic", id: "general" }, title: "General" }, source);
    expect(inside.html).not.toContain("thread-mark");
    expect(readFileSync(fileURLToPath(new URL("./ThreadView.tsx", import.meta.url)), "utf8")).not.toMatch(/<ThreadMark|markOf/);
  });
});

describe("7. the mark is a link named 'in thread <name>' with a 44-unit hit area", () => {
  it("is an <a> with that name and an href into the thread", () => {
    const html = renderToStaticMarkup(createElement(ThreadMark, { name: "Check the email", to: "#/p/ppn/thread/task%3At1", needsYou: true }));
    expect(html).toMatch(/^<a class="thread-mark" href="#\/p\/ppn\/thread\/task%3At1" aria-label="in thread Check the email">/);
  });

  it("grows its hit area to at least 44 by 44 without moving the bubble", () => {
    expect(rule(".thread-mark")).toMatch(/position: relative;/);
    const hit = rule(".thread-mark::before");
    expect(hit).toMatch(/position: absolute;/);
    expect(hit).toMatch(/min-width: var\(--size-target-min\);/);
    expect(hit).toMatch(/height: var\(--size-target-min\);/);
    expect(tokens).toMatch(/--size-target-min: 44px;/);
  });
});

describe("8. voice: open thread, read thread, earlier, reply, back to room", () => {
  it("hears each command", () => {
    expect(hear("open thread check the email", [])).toEqual({ kind: "open-thread", name: "check the email" });
    expect(hear("Open the thread about the invoice", [])).toEqual({ kind: "open-thread", name: "the invoice" });
    expect(hear("read thread", [])).toEqual({ kind: "read-thread" });
    expect(hear("Read the thread.", [])).toEqual({ kind: "read-thread" });
    expect(hear("earlier", [])).toEqual({ kind: "earlier" });
    expect(hear("show earlier messages", [])).toEqual({ kind: "earlier" });
    expect(hear("Reply: Ship it on Friday", [])).toEqual({ kind: "reply", text: "Ship it on Friday" });
    expect(hear("reply with Looks good", [])).toEqual({ kind: "reply", text: "Looks good" });
    expect(hear("back to room", [])).toEqual({ kind: "back-to-room" });
    expect(hear("go back to the room", [])).toEqual({ kind: "back-to-room" });
    // The card commands still mean what they meant.
    expect(hear("read the card", [])).toEqual({ kind: "read-card" });
    expect(hear("answer ship it", [])).toEqual({ kind: "choose", option: { label: "ship it" } });
  });

  it("finds a thread by a spoken name, and refuses to guess between two", () => {
    const t = [summary({ key: "task:a", title: "Check the email" }), summary({ key: "task:b", title: "Invoice export" }), summary({ key: "task:c", title: "Invoice reminders" })];
    expect(matchThread("check the email", t)).toBe("task:a");
    expect(matchThread("email", t)).toBe("task:a");
    expect(matchThread("invoice export", t)).toBe("task:b");
    expect(matchThread("invoice", t)).toBeNull();
    expect(matchThread("nothing like it", t)).toBeNull();
  });

  it("reads a thread as the view draws it, then the earlier messages five at a time", () => {
    const list = Array.from({ length: 14 }, (_, i) => (i % 2 ? by("ellis", `reply ${i}`) : op(`said ${i}`)));
    const names = (id: string) => (id === "ellis" ? "Ellis" : id);
    const read = threadSentence("Check the email", list, names);
    expect(read.text).toMatch(/^Check the email\. 14 messages\. You: said 0\. 8 earlier messages; say earlier to hear them\. Ellis: reply 9\./);
    expect(read.text).toMatch(/You: said 12\. Ellis: reply 13\.$/);
    expect(read.before).toBe(9);
    const first = earlierSentence(list, read.before, names);
    expect(first.text).toBe("You: said 4. Ellis: reply 5. You: said 6. Ellis: reply 7. You: said 8. 3 more earlier messages; say earlier again.");
    const second = earlierSentence(list, first.before, names);
    expect(second.text).toBe("Ellis: reply 1. You: said 2. Ellis: reply 3. That's everything in the thread.");
    expect(earlierSentence(list, second.before, names).text).toBe("That's the start of the thread.");
    expect(lineSentence(msg({ kind: "system" }, "Task started."))).toBe("Arcadia: Task started.");
  });

  it("names the new commands in help", async () => {
    const { HELP_SENTENCE } = await import("../voice/grammar.ts");
    expect(HELP_SENTENCE).toMatch(/Open thread, then its name; read thread; earlier; reply, then your words; back to room\./);
  });
});

/* ---------- Colour arithmetic for the contrast checks ---------- */

type RGBA = [number, number, number, number];

/** The colour tokens of one scheme, as written in tokens.css (the dark block overrides the light one). */
function tokenColours(scheme: "light" | "dark"): (name: string) => RGBA {
  const block = (start: string) => {
    const from = tokens.indexOf(start);
    return tokens.slice(from, tokens.indexOf("}", from));
  };
  const read = (text: string) => new Map([...text.matchAll(/(--color-[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const values = read(block(":root {"));
  if (scheme === "dark") for (const [k, v] of read(block(':root[data-scheme="dark"] {'))) values.set(k, v);
  const resolve = (name: string): RGBA => {
    const v = values.get(name);
    if (!v) throw new Error(`no token ${name}`);
    const ref = /^var\((--[\w-]+)\)$/.exec(v);
    if (ref) return resolve(ref[1]);
    if (v.startsWith("#")) return [...hexToRgb(v), 1];
    const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(v);
    if (!m) throw new Error(`unread colour ${name}: ${v}`);
    return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255, Number(m[4])];
  };
  return resolve;
}

/** `top` laid over an opaque `under`. */
function over(top: RGBA, under: RGBA): RGBA {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
}

const rgb = (c: RGBA): [number, number, number] => [c[0], c[1], c[2]];
const entitiesOut = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

describe("a thread opened from a view on a phone shows the room it renders in", () => {
  it("switches to the room only where the room hides behind a view", () => {
    expect(threadShowsRoom({ kind: "thread", id: "t1" }, true)).toBe(true);
    expect(threadShowsRoom({ kind: "card", id: "c1" }, true)).toBe(true);
    expect(threadShowsRoom({ kind: "thread", id: "t1" }, false)).toBe(false);
    expect(threadShowsRoom({ kind: "task", id: "x" }, true)).toBe(false);
    expect(threadShowsRoom(null, true)).toBe(false);
  });

  it("uses the same width at which app.css hides the room behind a view", () => {
    const em = Number(/max-width: ([\d.]+)em/.exec(NARROW)?.[1]);
    const rule = new RegExp(`@media \\(max-width: ${em * 16}px\\) \\{\\s*\\.project\\[data-pane="map"\\] \\.pane-talk \\{\\s*display: none;`);
    expect(css).toMatch(rule);
  });
});

describe("calm and quick (pmark, 2026-12-20)", () => {
  it("draws work handed into a task's thread as one forwarded card, with where it came from under it", async () => {
    const s = await setting();
    const task = s.project.tasks[0];
    const project = { ...s.project, tasks: s.project.tasks.map((x) => (x.id === task.id ? { ...x, ask: "Fix the intake email" } : x)) };
    const thread = { key: `task:${task.id}`, title: task.title };
    const pill = msg({ kind: "system" }, "Started from [Intake](#/p/ppn/thread/topic%3Aintake)", { thread });
    const said = msg({ kind: "operator" }, "Fix the intake email", { thread });
    const reply = by("ellis", "On it");
    const t = summary({ key: thread.key, about: { kind: "task", id: task.id }, title: task.title });
    const html = wrap(s.source, createElement(ThreadView, { project, people: s.people, thread: t, messages: [pill, said, { ...reply, thread }], cards: new Map(), coordinator: "rowan", onClose: () => {} }));
    expect(html).toMatch(/<li class="tmsg" data-speaker="forwarded" data-id="m\d+"><figure class="tmsg-forward"><blockquote class="tmsg-forward-card">/);
    expect(visible(html)).toContain("You Fix the intake email");
    expect(visible(html)).toContain("Forwarded from Intake");
    expect(html).toContain('href="#/p/ppn/thread/topic%3Aintake"');
    // The "Started from" pill is folded into the card, and the words are not drawn twice.
    expect(visible(html)).not.toContain("Started from");
    expect(html.match(/Fix the intake email/g)).toHaveLength(1);
    expect(rule(".tmsg-forward-card")).toContain("dashed");
  });

  it("keeps the forwarded card at the head of a long thread, out of the fold, and the folded count leaves the pill out", async () => {
    const s = await setting();
    const task = s.project.tasks[0];
    const project = { ...s.project, tasks: s.project.tasks.map((x) => (x.id === task.id ? { ...x, ask: "Fix the intake email" } : x)) };
    const thread = { key: `task:${task.id}`, title: task.title };
    const pill = msg({ kind: "system" }, "Started from [Intake](#/p/ppn/thread/topic%3Aintake)", { thread });
    const said = msg({ kind: "operator" }, "Fix the intake email", { thread });
    const more = Array.from({ length: THREAD_NEWEST + 3 }, (_, i) => ({ ...by("ellis", `Step ${i + 1}`), thread }));
    const t = summary({ key: thread.key, about: { kind: "task", id: task.id }, title: task.title });
    const html = wrap(s.source, createElement(ThreadView, { project, people: s.people, thread: t, messages: [pill, said, ...more], cards: new Map(), coordinator: "rowan", onClose: () => {} }));
    expect(html.indexOf('data-speaker="forwarded"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-speaker="forwarded"')).toBeLessThan(html.indexOf("thread-earlier"));
    expect(html).toContain(`aria-label="Show 3 earlier messages"`);
  });

  it("finds the Started-from line among Arcadia's notes, and heads the thread with the card even when a note came first", async () => {
    const s = await setting();
    const task = s.project.tasks[0];
    const project = { ...s.project, tasks: s.project.tasks.map((x) => (x.id === task.id ? { ...x, ask: "Fix the intake email" } : x)) };
    const thread = { key: `task:${task.id}`, title: task.title };
    const note = msg({ kind: "system" }, "Task started", { thread });
    const pill = msg({ kind: "system" }, "Started from [Intake](#/p/ppn/thread/topic%3Aintake)", { thread });
    const queued = msg({ kind: "system" }, "Queued", { thread });
    const said = msg({ kind: "operator" }, "Fix the intake email", { thread });
    const more = Array.from({ length: THREAD_NEWEST + 3 }, (_, i) => ({ ...by("ellis", `Step ${i + 1}`), thread }));
    const t = summary({ key: thread.key, about: { kind: "task", id: task.id }, title: task.title });
    expect(forwardedIn([note, pill, queued, said], t, project)).toMatchObject({ said: said.id, pill: pill.id, from: "[Intake](#/p/ppn/thread/topic%3Aintake)" });
    const html = wrap(s.source, createElement(ThreadView, { project, people: s.people, thread: t, messages: [note, pill, queued, said, ...more], cards: new Map(), coordinator: "rowan", onClose: () => {} }));
    expect(html.indexOf('data-speaker="forwarded"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-speaker="forwarded"')).toBeLessThan(html.indexOf("thread-earlier"));
    expect(visible(html)).not.toContain("Started from");
  });

  it("says General when the work was asked for there (a turn in General leaves no line), and nothing for a task not asked for in words", async () => {
    const s = await setting();
    const task = s.project.tasks[0];
    const t = summary({ key: `task:${task.id}`, about: { kind: "task", id: task.id } });
    const said = op("Make it shorter");
    expect(forwardedIn([said], t, { ...s.project, tasks: [{ ...task, ask: "Make it shorter" }] })).toEqual({ said: said.id, pill: null, from: "[General](#/p/ppn/thread/topic%3Ageneral)" });
    expect(forwardedIn([said], t, { ...s.project, tasks: [{ ...task, ask: undefined }] })).toBeNull();
    // Words typed in the task's thread later are the operator's own line, not forwarded.
    expect(forwardedIn([said], t, { ...s.project, tasks: [{ ...task, ask: "Fix the billing page" }] })).toBeNull();
    expect(forwardedIn([op("Please   make it SHORTER today")], t, { ...s.project, tasks: [{ ...task, ask: "make it shorter" }] })?.from).toContain("General");
    expect(forwardedIn([by("rowan", "Earlier"), said], t, { ...s.project, tasks: [{ ...task, ask: "Make it shorter" }] })).toBeNull();
    expect(forwardedIn([said], summary({ about: { kind: "topic", id: "general" } }), s.project)).toBeNull();
  });

  it("heads each thread a turn handed out with the words it was asked with, from its Started-from line", async () => {
    const s = await setting();
    const task = s.project.tasks[0];
    const project = { ...s.project, tasks: s.project.tasks.map((x) => (x.id === task.id ? { ...x, ask: "Finish the demos, fix the copy and build the import" } : x)) };
    const thread = { key: `task:${task.id}`, title: task.title };
    const pill = msg({ kind: "system" }, "Started from [General](#/p/ppn/thread/topic%3Ageneral)", { thread });
    const note = msg({ kind: "system" }, "Started “Finish the demos” with Ellis", { thread });
    const later = msg({ kind: "operator" }, "Make the first one shorter", { thread });
    const t = summary({ key: thread.key, about: { kind: "task", id: task.id }, title: task.title });
    expect(forwardedIn([pill, note], t, project)).toEqual({ said: pill.id, pill: pill.id, from: "[General](#/p/ppn/thread/topic%3Ageneral)", words: "Finish the demos, fix the copy and build the import" });
    // Words typed in the thread later don't take the card's place.
    expect(forwardedIn([pill, note, later], t, project)?.said).toBe(pill.id);
    // Someone speaking first: nothing was forwarded.
    expect(forwardedIn([by("rowan", "Earlier"), pill], t, project)).toBeNull();
    const html = wrap(s.source, createElement(ThreadView, { project, people: s.people, thread: t, messages: [pill, note, later], cards: new Map(), coordinator: "rowan", onClose: () => {} }));
    expect(html).toContain('data-speaker="forwarded"');
    expect(html).toContain("Finish the demos, fix the copy and build the import");
    expect(visible(html)).not.toContain("Started from");
  });

  it("hangs the threads a reply started under it, each opening its thread, with its state", async () => {
    const s = await setting();
    const [a, b] = s.project.tasks;
    const launched = { ...a, status: "running" as const, openCardId: null, attempts: [{ id: "att-1", persona: a.persona, workerId: "worker-1", startedAt: "2026-12-10T06:00:00Z", endedAt: null, outcome: null, summary: null, links: [] }] };
    const project = { ...s.project, tasks: [launched, { ...b, status: "ready" as const, openCardId: null }, ...s.project.tasks.slice(2)] };
    const reply: ConversationMessage = { ...by("rowan", "I'm starting all of it now."), parts: [{ kind: "text", text: "I'm starting all of it now." }, { kind: "started", tasks: [a.id, b.id] }] };
    const html = wrap(s.source, createElement(HistoryView, { project, people: s.people, messages: [reply], cards: [], threads: [] }));
    expect(html).toContain('aria-label="Threads it started"');
    expect(html).toContain(`href="#/p/ppn/thread/task%3A${a.id}"`);
    expect(html).toContain(`href="#/p/ppn/thread/task%3A${b.id}"`);
    expect(html.indexOf(a.title)).toBeLessThan(html.indexOf(b.title));
    expect(html).toMatch(/data-status="working"[\s\S]*data-status="waiting"/);
  });

  it("draws the words just sent, and the reply as it streams, only in the thread they were sent in", () => {
    const turn = { said: null, text: "On it", tool: null, reply: null, words: "Ship it", about: { kind: "task" as const, id: "t1" } };
    expect(turnIn(turn, { key: "task:t1" })).toBe(turn);
    expect(turnIn(turn, { key: "task:t2" })).toBeUndefined();
    expect(turnIn({ ...turn, about: undefined }, { key: "topic:general" })).toBeDefined();
    // Once the host files it, its thread is where it was filed.
    expect(turnIn({ ...turn, said: { ...op("Ship it"), thread: { key: "topic:billing", title: "Billing" } } }, { key: "topic:billing" })).toBeDefined();
    // The host's own word on where it went wins over where it was asked.
    expect(turnIn({ ...turn, said: { ...op("Ship it"), thread: undefined, about: { kind: "task", id: "t2" } } }, { key: "task:t2" })).toBeDefined();
    // A turn sent without words (nothing to draw) is never drawn here.
    expect(turnIn({ ...turn, words: undefined }, { key: "task:t1" })).toBeUndefined();
  });

  it("scrolls in its own box, which never drags the room behind it, and arrivals rise in calmly", () => {
    expect(rule(".thread-scroll")).toMatch(/overflow: auto/);
    expect(rule(".thread-scroll")).toMatch(/overscroll-behavior: contain/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) {\s*\.tmsg-enter {/);
  });
});
