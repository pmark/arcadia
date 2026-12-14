/**
 * A thread Rowan's work starts (server/coordinator.ts moves the turn into the
 * new task's thread): it heads the room at once, unseen and bold, with the
 * worker's insignia and live state, and tapping it opens the thread with the
 * composer scoped there.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SourceProvider } from "../client/data.tsx";
import { TalkProvider } from "../client/talk.tsx";
import { parse } from "../client/router.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { threadHref } from "../contract/names.ts";
import type { About, ConversationMessage } from "../contract/operator.ts";
import { RoomView } from "./Room.tsx";
import type { FullProject } from "./Project.tsx";

const SLUG = "ppn";
const TITLE = "Name the practice in the confirmation email";

/** The room after Rowan started work from a room message: the words, the note and the reply in the new task's thread. */
async function started() {
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
  const task = await source.startTask(SLUG, { title: TITLE, acceptance: ["The email shows the practice's name"], persona: "ellis", ask: "Please fix the email." });
  const about: About = { kind: "task", id: task.id };
  const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  append({ id: "coord-said", project: SLUG, at: at(1), from: { kind: "operator" }, parts: [{ kind: "text", text: "Please fix the email." }], about });
  append({ id: "coord-act-1", project: SLUG, at: at(2), from: { kind: "system" }, parts: [{ kind: "text", text: `Started “${TITLE}” with Ellis` }, { kind: "ref", ref: { kind: "task", id: task.id } }], about });
  append({ id: "coord-reply", project: SLUG, at: at(3), from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Ellis is on it." }], about });
  const project: FullProject = await source.project(SLUG);
  const d = {
    project,
    people: await source.personas(),
    threads: (await source.threads!(SLUG, { all: true, limit: 100 })).threads,
    messages: await source.conversation(SLUG),
    cards: await source.cards({ project: SLUG })
  };
  const render = (openKey: string | null) => renderToStaticMarkup(createElement(SourceProvider, { source, children: createElement(TalkProvider, { children: createElement(RoomView, { ...d, openKey }) }) }));
  return { task, key: `task:${task.id}`, d, render };
}

describe("a thread created by Rowan's work", () => {
  it("appears at the top of the room list at once: unseen (bold), with the worker's insignia and live state", async () => {
    const { key, d, render } = await started();
    expect(d.threads[0]).toMatchObject({ key, title: TITLE, needsYou: true, who: "ellis" });
    const html = render(null);
    // Questions waiting on a card stay first (design/room.ts roomThreads); the new thread heads everything else.
    const items = [...html.matchAll(/<li class="thread-item"( data-asks="")?>(.*?)<\/li>/gs)];
    const i = items.findIndex((m) => !m[1]);
    expect(items.slice(0, i).every((m) => m[1])).toBe(true);
    const first = items[i][2];
    expect(first).toContain(`<span class="thread-title">${TITLE}</span>`);
    // Bold while unseen: the row carries data-unseen, which app.css sets in bold.
    expect(first).toMatch(/<div class="thread-row" data-unseen=""/);
    // The worker's insignia, not Rowan's.
    expect(first).toMatch(/aria-label="Ellis\b/);
    // Its live state: the task is running.
    expect(first).toMatch(/<svg class="glyph sz-xs" data-status="working"/);
    // The row reads what it shows first (title, age), then kind, who and state.
    expect(first).toMatch(new RegExp(`aria-label="${TITLE}, [^"]*ago\\. Task, Ellis, Working, [^"]*unseen"`));
  });

  it("tapping it opens the thread, its messages and the composer scoped there", async () => {
    const { task, key, render } = await started();
    // The row's address is the thread's: #/p/ppn/thread/task%3A<id>.
    expect(parse(threadHref(SLUG, { kind: "task", id: task.id }))).toEqual({ name: "project", slug: SLUG, tab: "map", sheet: { kind: "thread", id: key } });
    const html = render(key);
    const sheet = /<div class="sheet thread-sheet".*$/s.exec(html)![0];
    expect(sheet).toMatch(new RegExp(`aria-label="Task: ${TITLE}"`));
    expect(sheet).toContain("Please fix the email.");
    expect(sheet).toContain("Ellis is on it.");
    expect(sheet).toMatch(new RegExp(`<label class="sr-only"[^>]*>Reply to Rowan in ${TITLE}</label>`));
  });
});
