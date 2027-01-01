/**
 * The room (views/Room.tsx, design/room.ts): a head plus a condensed thread
 * list. One test per acceptance criterion of "Make the room a head plus a
 * condensed thread list"; the screens are in the PR.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SourceProvider } from "../client/data.tsx";
import { TalkProvider } from "../client/talk.tsx";
import { setUi } from "../client/ui.ts";
import { parse } from "../client/router.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";
import type { ThreadSummary } from "../contract/threads.ts";
import type { FlowPr } from "../contract/prFlow.ts";
import { AllThreads, RoomView, ThreadRow, routedPair } from "./Room.tsx";
import { findMessages } from "./Conversation.tsx";
import { ViewsMenu, type FullProject } from "./Project.tsx";
import { ageWords, roomPage, roomThreads, seenMark, threadGroups, ROOM_FIRST, shippedThreads, answeredByYou } from "../design/room.ts";
import { appCss } from "../../scripts/css-sources.mjs";

const SLUG = "ppn";

async function read(source: OperatorSource, slug = SLUG) {
  const project: FullProject = await source.project(slug);
  return {
    project,
    people: await source.personas(),
    threads: (await source.threads!(slug, { all: true, limit: 100 })).threads,
    messages: await source.conversation(slug),
    cards: await source.cards({ project: slug })
  };
}

const wrap = (source: OperatorSource, el: ReactElement) => renderToStaticMarkup(createElement(SourceProvider, { source, children: createElement(TalkProvider, { children: el }) }));

async function room(opts: { source?: OperatorSource; before?: string[]; leads?: string; tweak?: (d: Awaited<ReturnType<typeof read>>) => void } = {}) {
  const source = opts.source ?? createFixtureSource();
  const d = await read(source);
  opts.tweak?.(d);
  return { html: wrap(source, createElement(RoomView, { ...d, before: opts.before, leads: opts.leads })), d, source };
}

const entities = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
/** What a sighted operator reads: no screen-reader-only text, no SVG titles, no attributes. */
function visible(html: string): string {
  return entities(
    html
      .replace(/<title>.*?<\/title>/gs, " ")
      .replace(/<(\w+)[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>.*?<\/\1>/gs, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}
/** What assistive technology can announce: aria-labels, titles and screen-reader-only text. */
function accessible(html: string): string {
  const labels = [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
  const titles = [...html.matchAll(/<title>(.*?)<\/title>/gs)].map((m) => m[1]);
  const sr = [...html.matchAll(/<(\w+)[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>(.*?)<\/\1>/gs)].map((m) => m[2].replace(/<[^>]+>/g, ""));
  return entities([...labels, ...titles, ...sr].join(" | "));
}

const summary = (over: Partial<ThreadSummary>): ThreadSummary => ({
  key: "topic:x",
  about: { kind: "topic", id: "x" },
  title: "X",
  needsYou: false,
  openCardId: null,
  unseen: 0,
  messages: 1,
  lastAt: "2026-12-10T05:00:00.000Z",
  lastMessageId: "m1",
  preview: "",
  cleared: false,
  who: "rowan",
  done: false,
  waiting: false,
  ...over
});

afterEach(() => setUi({ arrival: null }));

describe("1. order: the thread list, then the composer with its context; only the routed pair; History holds the rest", () => {
  it("draws a hidden 'Threads, N of M' heading, the list, then the composer with the way back beside its field, and no messages", async () => {
    setUi({ arrival: { slug: SLUG, about: { kind: "task", id: "talk-email" }, label: "PPN-3, Check the email", back: "#/" } });
    const { html, d } = await room();
    const rows = roomThreads(d.threads);
    const at = (needle: string) => {
      const i = html.indexOf(needle);
      expect(i, needle).toBeGreaterThanOrEqual(0);
      return i;
    };
    const heading = at(`<h2 id="threads-${SLUG}" class="sr-only">Threads, ${ROOM_FIRST} of ${rows.length}</h2>`);
    // No bar over the work: the way back sits in the composer, just above its field.
    expect(html).not.toContain('class="arrival');
    expect(heading).toBeLessThan(at('class="thread-list"'));
    expect(at('class="thread-list"')).toBeLessThan(at('class="room-composer"'));
    expect(at('class="room-composer"')).toBeLessThan(at('class="ask-context'));
    expect(at('class="ask-context')).toBeLessThan(at("<textarea"));
    expect(html).toMatch(/<a class="btn btn-quiet ask-return" href="#\/" aria-label="Return to task: PPN-3, Check the email">/);
    // The section's label is hidden; nothing visible names the list.
    expect(visible(html)).not.toMatch(/\bThreads\b/);
    // No message is drawn: the conversation lives in History.
    expect(html).not.toContain('class="msg"');
  });

  it("shows the pair just routed, and only that pair, above the composer", async () => {
    const source = createFixtureSource();
    const before = (await source.conversation(SLUG)).map((m) => m.id);
    await source.say(SLUG, "Hello there");
    const { html } = await room({ source, before });
    expect(html.match(/class="msg"/g)).toHaveLength(2);
    expect(html).toContain("Hello there");
    expect(html.indexOf('class="room-routed')).toBeLessThan(html.indexOf('class="room-composer"'));
    // No toast and no "Sent to": the thread mark says where it went.
    expect(html).toMatch(/aria-label="Just said"/);
    expect(html).not.toContain("Sent to");
  });

  it("routedPair picks the operator's newest new message and the answer in its thread", () => {
    const m = (id: string, from: "operator" | "rowan", key: string): ConversationMessage => ({
      id,
      project: SLUG,
      at: `2026-12-10T05:0${id.length}:00.000Z`,
      from: from === "operator" ? { kind: "operator" } : { kind: "persona", persona: "rowan" },
      parts: [{ kind: "text", text: id }],
      thread: { key, title: key }
    });
    const list = [m("a", "operator", "topic:general"), m("bb", "rowan", "topic:general"), m("ccc", "operator", "task:t1"), m("dddd", "rowan", "topic:general"), m("eeeee", "rowan", "task:t1")];
    expect(routedPair(list, new Set(["a", "bb"]), null, null)).toEqual({ said: list[2], reply: list[4] });
    expect(routedPair(list, new Set(list.map((x) => x.id)), null, null)).toEqual({ said: null, reply: null });
  });

  it("Views holds History, the whole conversation with Find", () => {
    expect(parse("#/p/ppn/history")).toEqual({ name: "project", slug: "ppn", tab: "history", sheet: null });
    const html = wrap(createFixtureSource(), createElement(ViewsMenu, { slug: SLUG, onOpen: () => {} }));
    expect(html).toContain('aria-label="Views: plans, docs, crew, learned, library, history, site, settings and velocity"');
    const list: ConversationMessage[] = [
      { id: "1", project: SLUG, at: "2026-12-10T05:00:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Fix the invoice email" }] },
      { id: "2", project: SLUG, at: "2026-12-10T05:01:00Z", from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "On it" }], thread: { key: "task:t1", title: "Invoices" } }
    ];
    expect(findMessages(list, "invoice").map((x) => x.id)).toEqual(["1", "2"]);
    expect(findMessages(list, "email fix").map((x) => x.id)).toEqual(["1"]);
    expect(findMessages(list, "")).toHaveLength(2);
  });
});

describe("2. rows: insignia plate, what, bold while unseen, age, dot, amber only on needs-you, Merge only", () => {
  it("draws each row as who (18-unit plate), title, age and dot, with no other action", async () => {
    const { html, d } = await room();
    const rows = [...html.matchAll(/<div class="thread-row"[^>]*>(.*?)<\/div>/gs)];
    expect(rows.length).toBe(ROOM_FIRST - 1); // the first question is open as its card
    for (const [row, inner] of rows) {
      const plate = inner.indexOf('class="insignia-plate sz-xs"');
      const title = inner.indexOf('class="thread-title"');
      expect(plate).toBeGreaterThanOrEqual(0);
      expect(plate).toBeLessThan(title);
      expect(title).toBeLessThan(inner.indexOf('class="thread-age'));
      expect(inner.indexOf('class="thread-age')).toBeLessThan(inner.indexOf('class="thread-dot"'));
      // One button: the row itself. Merge appears only when a pull request is ready.
      expect(row.match(/<button/g)).toHaveLength(1);
    }
    // Bold while unseen and amber only where a question waits: the row carries the state, the stylesheet draws it.
    const unseen = d.threads.find((t) => t.unseen > 0 && !t.openCardId)!;
    expect(html).toMatch(new RegExp(`<div class="thread-row" data-unseen=""(?![^>]*data-asks)[^>]*><button[^>]*aria-label="[^"]*${unseen.title.slice(0, 20)}`));
    const css = appCss();
    expect(css).toMatch(/\.thread-row\[data-unseen\] \.thread-title,\s*\.thread-row\[data-asks\] \.thread-title \{\s*font-weight: var\(--type-heading-weight\)/);
    const amber = [...css.matchAll(/([^{}]+)\{[^}]*--color-status-attention[^}]*\}/g)].map((m) => m[1].trim()).filter((sel) => /thread|room/.test(sel));
    // The thread mark's ▲ (ThreadMark) is drawn only while a question waits in its thread.
    for (const sel of amber) expect(sel, sel).toMatch(/data-asks|thread-card|threads-group-ask|thread-mark-ask/);
  });

  it("carries Merge as its only action when the task's pull request is ready", () => {
    const pr = { url: "https://github.com/o/r/pull/7", title: "Fix email", repo: "o/r", number: 7, headSha: "abc", move: "merge" } as FlowPr;
    const html = wrap(createFixtureSource(), createElement(ThreadRow, { t: summary({ key: "task:t1", about: { kind: "task", id: "t1" } }), people: [], onToggle: () => {}, merge: pr, onMerge: () => {} }));
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*aria-label="Merge Fix email"[^>]*>Merge<\/button>/);
  });

  it("says age in a few characters", () => {
    const now = Date.parse("2026-12-10T06:00:00Z");
    expect(ageWords("2026-12-10T05:59:40Z", now)).toBe("now");
    expect(ageWords("2026-12-10T05:56:00Z", now)).toBe("4m");
    expect(ageWords("2026-12-10T03:00:00Z", now)).toBe("3h");
    expect(ageWords("2026-12-08T06:00:00Z", now)).toBe("2d");
    expect(ageWords("2026-11-01T06:00:00Z", now)).toBe("5w");
  });
});

describe("3. the first needs-you thread opens in place as its card, then the next", () => {
  // Leave out the permission ask (it keeps pick-then-answer) to see the one-tap card.
  const routine = (d: Awaited<ReturnType<typeof read>>) => (d.threads = d.threads.filter((t) => t.key !== "card:card-ppn-permit"));

  it("draws amber edge, ▲, the asker's insignia, the question and one-tap options with ★ on the recommended one only", async () => {
    const { html, d } = await room({ tweak: routine });
    const first = roomThreads(d.threads).find((t) => t.openCardId)!;
    const card = d.cards.find((c) => c.id === first.openCardId)!;
    const listAt = html.indexOf('class="thread-list"');
    const cardAt = html.indexOf('class="thread-card');
    expect(cardAt).toBeGreaterThan(listAt);
    expect(html.indexOf('class="thread-row"')).toBeGreaterThan(cardAt); // it heads the list
    const article = /<article class="thread-card[^>]*>.*?<\/article>/s.exec(html)![0];
    expect(article).toContain('data-status="attention"');
    expect(article).toContain('class="insignia-plate sz-md"');
    expect(article).toContain(card.title);
    expect(article.match(/class="option option-tap"/g)).toHaveLength(card.options.length);
    expect(article.match(/★/g)).toHaveLength(1);
    const starred = /<button[^>]*data-recommended=""[^>]*>.*?<\/button>/s.exec(article)![0];
    expect(starred).toContain(card.options.find((o) => o.id === card.recommended)!.label);
    expect(visible(article)).not.toMatch(/Recommended|Safe pick|Card|Answer|Add note|Ask about this/);
    expect(starred).not.toContain("t-label");
    for (const label of ["Harbor", "Meadow", "Lantern"]) expect(article).toContain(label);
  });

  it("opens the next question once the first is answered", async () => {
    const source = createFixtureSource();
    const before = await read(source);
    routine(before);
    const first = roomThreads(before.threads).find((t) => t.openCardId)!;
    const card = before.cards.find((c) => c.id === first.openCardId)!;
    await source.answerCard(card.id, { optionId: card.recommended ?? card.options[0].id });
    const { html, d } = await room({ source, tweak: routine });
    const next = roomThreads(d.threads).find((t) => t.openCardId)!;
    expect(next.key).not.toBe(first.key);
    const article = /<article class="thread-card[^>]*>.*?<\/article>/s.exec(html)![0];
    expect(article).toContain(d.cards.find((c) => c.id === next.openCardId)!.title);
  });

  it("keeps a permission ask deliberate: pick, then the ✓, with the exact request in view", async () => {
    const { html } = await room({
      tweak: (d) => {
        d.cards = d.cards.map((c) => (c.id === "card-ppn-permit" ? { ...c, plain: { ...c.plain!, tier: "always-ask" } } : c));
      }
    });
    const article = /<article class="thread-card[^>]*>.*?<\/article>/s.exec(html)![0];
    expect(article).toContain('role="radiogroup"');
    expect(article).toContain("plain-command");
    expect(article).toMatch(/aria-label="Answer: pick an option first"/);
    expect(visible(article)).toContain("Safe pick");
    expect(visible(article)).toContain("It runs its checks in its own copy");
    expect(visible(article)).toContain("Who can see it Nobody");
    for (const option of ["Allow once", "Allow for this run", "Don't allow"]) {
      expect(visible(article)).toContain(option);
    }
    expect(article).not.toContain('aria-checked="true"');
  });
});

describe("4. '⌄ N' adds 10 up to 25; ≡ opens All threads", () => {
  it("pages 5, then 10 more, up to 25", () => {
    expect(roomPage(40, 5)).toEqual({ shown: 5, more: 10 });
    expect(roomPage(40, 15)).toEqual({ shown: 15, more: 10 });
    expect(roomPage(40, 25)).toEqual({ shown: 25, more: 0 });
    expect(roomPage(18, 15)).toEqual({ shown: 15, more: 3 });
    expect(roomPage(8, 5)).toEqual({ shown: 5, more: 3 });
    expect(roomPage(3, 5)).toEqual({ shown: 3, more: 0 });
  });

  it("draws '⌄ N' and the ≡ button with their words in their names only", async () => {
    const { html, d } = await room();
    const { more } = roomPage(roomThreads(d.threads).length, ROOM_FIRST);
    expect(html).toMatch(new RegExp(`<button[^>]*aria-label="Show ${more} more threads"[^>]*><svg[^>]*>.*?</svg><span>${more}</span></button>`, "s"));
    expect(html).toMatch(new RegExp(`<button[^>]*class="btn btn-quiet room-all"[^>]*aria-label="All threads, ${d.threads.length}"`));
  });

  it("groups All threads as ▲ N, Today, Earlier, waiting N, done N, with search and a way back and no title", async () => {
    const now = new Date(2026, 11, 10, 18);
    const groups = threadGroups(
      [
        summary({ key: "card:a", openCardId: "a", needsYou: true }),
        summary({ key: "topic:t", lastAt: new Date(2026, 11, 10, 9).toISOString() }),
        summary({ key: "topic:e", lastAt: new Date(2026, 11, 1, 9).toISOString() }),
        summary({ key: "task:w", waiting: true }),
        summary({ key: "task:d", done: true }),
        summary({ key: "topic:c", cleared: true })
      ],
      now
    );
    expect(groups.map((g) => [g.key, g.word, g.threads.length])).toEqual([
      ["asks", "1", 1],
      ["today", "Today", 1],
      ["earlier", "Earlier", 1],
      ["waiting", "waiting 1", 1],
      ["done", "done 2", 2]
    ]);
    const source = createFixtureSource();
    const d = await read(source);
    const html = wrap(source, createElement(AllThreads, { threads: d.threads, people: d.people, onClose: () => {}, onPick: () => {} }));
    expect(html).toContain('role="dialog" aria-modal="true" aria-label="All threads"');
    expect(html).toMatch(/<input id="threads-find"[^>]*type="search"/);
    expect(html).toContain('aria-label="Back to the room"');
    expect(html).not.toMatch(/<h[1-6]/);
    expect(visible(html)).toMatch(/▲ \d+/);
    expect(visible(html)).toMatch(/done \d+/);
    expect(visible(html)).not.toContain("All threads");
  });
});

describe("5. seen, cleared, undone; calm; no Work list", () => {
  it("finished work leaves the rows for one ✓ N row; opening one puts it away, undo brings it back", async () => {
    const source = createFixtureSource();
    const d = await read(source);
    const done = d.threads.find((t) => t.done && !t.openCardId && !answeredByYou(t, (id) => d.cards.find((c) => c.id === id)))!;
    expect(roomThreads(d.threads).map((t) => t.key)).not.toContain(done.key);
    expect(shippedThreads(d.threads).map((t) => t.key)).toContain(done.key);
    // What the room sends when a thread opens.
    expect(seenMark(done)).toEqual({ clear: true });
    expect(seenMark({ ...done, done: false })).toEqual({ clear: false });
    await source.markThreadSeen!(SLUG, done.key, seenMark(done));
    const after = (await read(source)).threads;
    // Kept while it is open on screen, then out of the ✓ N row too.
    expect(roomThreads(after, done.key).map((t) => t.key)).toContain(done.key);
    expect(shippedThreads(after).map((t) => t.key)).not.toContain(done.key);
    await source.unmarkThreadSeen!(SLUG, done.key);
    expect(shippedThreads((await read(source)).threads).map((t) => t.key)).toContain(done.key);
  });

  it("never shows a settled permission ask as news, whoever settled it", () => {
    const t = { about: { kind: "card", id: "p" } } as Parameters<typeof answeredByYou>[0];
    const answer = (by: string) => ({ optionId: "deny", note: null, answeredAt: "2026-12-13T00:00:00Z", by });
    expect(answeredByYou(t, () => ({ questionKey: "permit:w-1:ask_1", answer: answer("arcadia") }))).toBe(true);
    expect(answeredByYou(t, () => ({ questionKey: "permit:w-1:ask_1", answer: answer("operator") }))).toBe(true);
    expect(answeredByYou(t, () => ({ questionKey: "permit:w-1:ask_1", answer: null }))).toBe(false);
    expect(answeredByYou(t, () => ({ questionKey: "ppn.copy", answer: answer("arcadia") }))).toBe(false);
  });

  it("leaves out of the ✓ N row what the operator did themselves, and clears the rest with one press", async () => {
    const source = createFixtureSource();
    const d = await read(source);
    const answered = d.threads.find((t) => t.about.kind === "card" && t.done)!;
    const mine = (t: typeof answered) => answeredByYou(t, (id) => d.cards.find((c) => c.id === id));
    expect(mine(answered)).toBe(d.cards.find((c) => c.id === (answered.about as { id: string }).id)!.answer!.by === "operator");
    if (mine(answered)) expect(shippedThreads(d.threads, mine).map((t) => t.key)).not.toContain(answered.key);
    const { html } = await room({ source });
    const shipped = shippedThreads(d.threads, mine);
    expect(shipped.length).toBeGreaterThan(0);
    expect(html).toContain("room-shipped");
    expect(html).toContain(`aria-label="Mark all ${shipped.length} seen"`);
    for (const t of shipped) await source.markThreadSeen!(SLUG, t.key, { clear: true });
    const after = await read(source);
    expect(shippedThreads(after.threads, mine)).toHaveLength(0);
    expect((await room({ source })).html).not.toContain("room-shipped");
  });

  it("a seen thread that isn't finished stays, no longer bold", async () => {
    const source = createFixtureSource();
    const d = await read(source);
    const live = d.threads.find((t) => !t.done && !t.openCardId && t.unseen > 0)!;
    await source.markThreadSeen!(SLUG, live.key, seenMark(live));
    const after = (await read(source)).threads.find((t) => t.key === live.key)!;
    expect(after.unseen).toBe(0);
    expect(roomThreads([after]).map((t) => t.key)).toEqual([live.key]);
  });

  it("an opened thread holds its row once seen, so it stays on screen (it used to snap shut)", async () => {
    const source = createFixtureSource();
    const d = await read(source);
    const before = roomThreads(d.threads);
    const at = before.findIndex((t) => !t.openCardId && t.unseen > 0);
    const live = before[at];
    expect(at).toBeLessThan(ROOM_FIRST);
    await source.markThreadSeen!(SLUG, live.key, seenMark(live));
    const after = (await read(source)).threads;
    // The host's order puts a seen thread after the unseen ones: past the rows shown.
    expect(roomThreads(after, live.key).findIndex((t) => t.key === live.key)).toBeGreaterThanOrEqual(ROOM_FIRST);
    // Held where it was opened, it stays in the rows shown.
    expect(roomThreads(after, live.key, at).findIndex((t) => t.key === live.key)).toBe(at);
    expect(roomThreads(after, live.key, at)).toHaveLength(roomThreads(after, live.key).length);
    // A row past the end lands last; closed (no key), the host's order returns.
    expect(roomThreads(after, live.key, 999).at(-1)!.key).toBe(live.key);
    expect(roomThreads(after, null, at).map((t) => t.key)).toEqual(roomThreads(after).map((t) => t.key));
  });

  it("a held thread never goes above a question, and a held question stays among them", async () => {
    const d = await read(createFixtureSource());
    const rows = roomThreads(d.threads);
    const questions = rows.filter((t) => t.openCardId).length;
    expect(questions).toBeGreaterThan(0);
    const plain = rows.find((t) => !t.openCardId)!;
    const ask = rows.find((t) => t.openCardId)!;
    expect(roomThreads(d.threads, plain.key, 0).findIndex((t) => t.key === plain.key)).toBe(questions);
    expect(roomThreads(d.threads, ask.key, 99).findIndex((t) => t.key === ask.key)).toBe(questions - 1);
  });

  it("when calm, says 'Nothing needs you' beside the working crew's insignia", async () => {
    const { html, d } = await room({
      tweak: (x) => {
        x.threads = x.threads.map((t) => ({ ...t, needsYou: false, unseen: 0, openCardId: null }));
      }
    });
    const crew = [...new Set(d.project.tasks.filter((t) => t.status === "running").map((t) => t.persona))];
    expect(crew.length).toBeGreaterThan(0);
    const calm = /<p class="room-calm[^>]*>(.*?)<\/p>/s.exec(html)![1];
    expect(calm).toContain("Nothing needs you");
    expect(calm.match(/class="insignia-plate/g)).toHaveLength(crew.length);
    const busy = await room();
    expect(busy.html).not.toContain("Nothing needs you");
  });

  it("the Work list has left the room", async () => {
    const { html } = await room();
    expect(html).not.toContain("work-list");
    expect(readFileSync(fileURLToPath(new URL("./Room.tsx", import.meta.url)), "utf8")).not.toContain("WorkList");
  });
});

describe("6. no visible word describes the interface", () => {
  it("keeps Threads, Needs you, Recommended, more, All threads, Just said, Talk to Rowan, Card, Task and Step out of sight and in the names", async () => {
    const source = createFixtureSource();
    const before = (await source.conversation(SLUG)).map((m) => m.id);
    await source.say(SLUG, "Hello there");
    const { html, d } = await room({ source, before, tweak: (x) => (x.threads = x.threads.filter((t) => t.key !== "card:card-ppn-permit")) });
    const sheet = wrap(source, createElement(AllThreads, { threads: d.threads, people: d.people, onClose: () => {}, onPick: () => {} }));
    const shown = visible(html + sheet);
    const named = accessible(html + sheet);
    for (const word of ["Threads", "Needs you", "Recommended", "more", "All threads", "Just said", "Talk to Rowan", "Card", "Task", "Step"]) {
      expect(shown, `visible: ${word}`).not.toMatch(new RegExp(`\\b${word}\\b`));
      expect(named, `named: ${word}`).toMatch(new RegExp(`\\b${word}\\b`));
    }
  });
});

describe("7. a recipient-aware prompt; labelled head; tokens only; 44 targets; names hold the words", () => {
  it("prompts with who answers and about what, keeping its name", async () => {
    const { html } = await room();
    const composer = /<div class="room-composer" data-composer="room" data-slug="[^"]+">.*$/s.exec(html)![0];
    expect(composer).toMatch(/<textarea[^>]*placeholder="Ask Rowan about this project"[^>]*>/);
    expect(composer).toMatch(/<label class="sr-only"[^>]*>Talk to Rowan<\/label>/);
  });

  it("keeps a long title whole in the chip's words and the field's name, two lines on screen", async () => {
    const long = "PPN-3, Check the email from the county permit office about the revised parking plan and the second inspection date";
    setUi({ arrival: { slug: SLUG, about: { kind: "task", id: "talk-email" }, label: long, back: "#/p/ppn/task/talk-email" } });
    // The room puts the arrival on its chip in an effect; on a static render, the way back shows with the long title.
    const { html } = await room();
    expect(html).toContain(`aria-label="Return to task: ${long}"`);
    const css = appCss();
    expect(css).toMatch(/\.room-composer \.ask-about-text \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;[^}]*-webkit-line-clamp: 2;/s);
  });

  it("draws Views with its word, and its whole list in its name", () => {
    const html = wrap(createFixtureSource(), createElement(ViewsMenu, { slug: SLUG, onOpen: () => {} }));
    expect(visible(html)).toBe("Views");
    expect(html).toContain('aria-label="Views: plans, docs, crew, learned, library, history, site, settings and velocity"');
    const project = readFileSync(fileURLToPath(new URL("./Project.tsx", import.meta.url)), "utf8");
    // Health is a lone glyph (its word is its name), no StatusPair word beside it.
    expect(project).toContain('<StatusGlyph status={health} size="md"');
    expect(project).not.toContain("StatusPair");
  });

  it("gives every room control a 44-unit target", () => {
    const css = appCss();
    const room = css.slice(css.indexOf("/* ---------- The room (views/Room.tsx)"));
    expect(room).toMatch(/\.thread-open \{[^}]*min-height: calc\(var\(--size-target-min\) \+ var\(--size-glyph-status\)\)/);
    expect(room).toMatch(/\.room-all,\s*\.room-more,\s*\.room-undo \.btn,\s*\.room-shipped-clear \{[^}]*min-width: var\(--size-target-min\)/);
    expect(room).toMatch(/\.project-health \{[^}]*min-height: var\(--size-target-min\)/);
    // No raw colours in the room's rules.
    expect(room).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it("names every button and link with the words it shows", async () => {
    const source = createFixtureSource();
    const before = (await source.conversation(SLUG)).map((m) => m.id);
    await source.say(SLUG, "Hello there");
    const { html, d } = await room({ source, before });
    const sheet = wrap(source, createElement(AllThreads, { threads: d.threads, people: d.people, onClose: () => {}, onPick: () => {} }));
    let checked = 0;
    for (const m of (html + sheet).matchAll(/<(button|a)\b([^>]*)>(.*?)<\/\1>/gs)) {
      const label = /aria-label="([^"]*)"/.exec(m[2])?.[1];
      if (!label) continue;
      const words = visible(m[3]).replace(/[★▲]/g, " ").split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      checked += 1;
      for (const w of words) expect(entities(label), `${label} / ${w}`).toContain(w);
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe("8. every message from GET conversation carries its thread key and title", () => {
  it("fills thread on every message, and about= narrows by it", async () => {
    const source = createFixtureSource();
    const all = await source.conversation(SLUG);
    expect(all.length).toBeGreaterThan(3);
    for (const m of all) {
      expect(m.thread?.key, m.id).toMatch(/^(card|task|step|topic):/);
      expect(m.thread?.title, m.id).toBeTruthy();
    }
    const titles = new Map((await source.threads!(SLUG, { all: true, limit: 100 })).threads.map((t) => [t.key, t.title]));
    for (const m of all) expect(m.thread!.title).toBe(titles.get(m.thread!.key));
    const one = await source.conversation(SLUG, { about: "task:talk-email" });
    expect(one.length).toBeGreaterThan(0);
    expect(one.every((m) => m.thread?.key === "task:talk-email")).toBe(true);
  });
});

it("never asks again, as a card, for what the page above already leads with", async () => {
  const first = await room();
  const id = first.d.threads.find((t) => t.openCardId && first.html.includes(first.d.cards.find((c) => c.id === t.openCardId)!.options[0]?.consequence ?? "\0"))!.openCardId!;
  const said = first.d.cards.find((c) => c.id === id)!;
  const second = await room({ leads: id });
  expect(entities(first.html)).toContain(said.options[0].label);
  expect(entities(second.html)).not.toContain(said.options[0].consequence);
  expect(entities(second.html)).toContain(said.title);
});
