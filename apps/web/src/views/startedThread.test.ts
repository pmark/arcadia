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
import { HistoryView } from "./Conversation.tsx";
import { recordedAssignment } from "../design/replyAssignments.ts";
import { replyReadBack } from "../voice/sentences.ts";
import type { FullProject } from "./Project.tsx";

const SLUG = "ppn";
const TITLE = "Name the practice in the confirmation email";

/** The room after Rowan started work from a room message: the words, the note and the reply in the new task's thread. */
async function started() {
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
  const task = await source.startTask(SLUG, { title: TITLE, acceptance: ["The email shows the practice's name"], persona: "iris", ask: "Please fix the email." });
  const about: About = { kind: "task", id: task.id };
  const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  append({ id: "coord-said", project: SLUG, at: at(1), from: { kind: "operator" }, parts: [{ kind: "text", text: "Please fix the email." }], about });
  append({ id: "coord-act-1", project: SLUG, at: at(2), from: { kind: "system" }, parts: [{ kind: "text", text: `Started “${TITLE}” with Lyra` }, { kind: "ref", ref: { kind: "task", id: task.id } }], about });
  const reply: ConversationMessage = { id: "coord-reply", project: SLUG, at: at(3), from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Here's the assignment." }, { kind: "started", tasks: [task.id], assignments: [recordedAssignment(task, new Map())] }], about };
  append(reply);
  const project: FullProject = await source.project(SLUG);
  const d = {
    project,
    people: (await source.personas()).map((person) => person.id === "iris" ? { ...person, name: "Lyra" } : person),
    threads: (await source.threads!(SLUG, { all: true, limit: 100 })).threads,
    messages: await source.conversation(SLUG),
    cards: await source.cards({ project: SLUG })
  };
  const wrap = (children: React.ReactNode) => renderToStaticMarkup(createElement(SourceProvider, { source, children: createElement(TalkProvider, { children }) }));
  const render = (openKey: string | null) => wrap(createElement(RoomView, { ...d, openKey }));
  return { task, key: `task:${task.id}`, d, render, wrap, reply };
}

describe("a thread created by Rowan's work", () => {
  it("appears at the top of the room list at once: unseen (bold), with the worker's insignia and live state", async () => {
    const { key, d, render } = await started();
    expect(d.threads[0]).toMatchObject({ key, title: TITLE, needsYou: true, who: "iris" });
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
    expect(first).toMatch(/aria-label="Lyra\b/);
    // Its live state: the task is running.
    expect(first).toMatch(/<svg class="glyph sz-xs" data-status="working"/);
    // The row reads what it shows first (title, age), then kind, who and state.
    expect(first).toMatch(new RegExp(`aria-label="${TITLE}, [^"]*ago\\. Task, Lyra, Working, [^"]*unseen"`));
  });

  it("tapping it opens the thread, its messages and the composer scoped there", async () => {
    const { task, key, render, d, wrap, reply } = await started();
    // The row's address is the thread's: #/p/ppn/thread/task%3A<id>.
    expect(parse(threadHref(SLUG, { kind: "task", id: task.id }))).toEqual({ name: "project", slug: SLUG, tab: "map", sheet: { kind: "thread", id: key } });
    const html = render(key);
    const sheet = /<div class="sheet thread-sheet".*$/s.exec(html)![0];
    expect(sheet).toMatch(new RegExp(`aria-label="Task: ${TITLE}"`));
    expect(sheet).toContain("Please fix the email.");
    expect(sheet).toContain("the assignment.");
    expect(sheet).toMatch(new RegExp(`<label class="sr-only"[^>]*>Reply to Rowan in ${TITLE}</label>`));
    const history = wrap(createElement(HistoryView, { ...d, messages: [reply] }));
    for (const page of [sheet, history]) {
      const assignment = /<a class="started-thread".*?<\/a>/s.exec(page)![0];
      expect(assignment).toContain(`href="${threadHref(SLUG, { kind: "task", id: task.id })}"`);
      expect(assignment).toContain(`Lyra, Designer · ${TITLE}`);
      expect(assignment).toContain('d="M3 12Q12 2.75 21 12Q12 21.25 3 12Z"');
      expect(assignment).toContain('aria-label="Working"');
    }
    expect(replyReadBack(reply, 600, (id) => d.people.find((p) => p.id === id)!.name)).toContain(`Lyra, Designer · ${TITLE}. Working.`);
  });

  it("keeps a blocked branch, live work, an approval and missing facts visible in one reply and read-back", async () => {
    const { task, d, wrap, reply } = await started();
    const card = d.cards.find((c) => c.id === "card-ppn-email")!;
    const blocked = { ...task, id: "blocked", title: "Check the imported email", status: "needs-you" as const,
      attempts: [{ ...task.attempts[0], outcome: "failed" as const, endedAt: reply.at }] };
    const waiting = { ...task, id: "waiting", title: "Approve the wording", status: "needs-you" as const, attempts: [], openCardId: card.id };
    const reserved = { ...task, id: "reserved", title: "Prepare the preview", attempts: [] };
    const assignments = [blocked, task, waiting, reserved].map((t) => recordedAssignment(t, new Map()));
    const handoff = "Answered on Claude Code: Codex Astra is out of usage.";
    const multi: ConversationMessage = { ...reply, about: { kind: "topic", id: "general" }, parts: [
      { kind: "text", text: `${"The reply covers each branch. ".repeat(30)}\n\n${handoff}` },
      { kind: "started", tasks: [blocked.id, task.id, waiting.id, reserved.id, "missing"], assignments },
      { kind: "card", cardId: card.id }
    ] };
    // No task lookup is needed to draw the reply while the project refresh is in flight.
    const html = wrap(createElement(HistoryView, { ...d, project: { ...d.project, tasks: [] }, messages: [multi] }));
    expect(html).toContain(handoff);
    expect(html).toMatch(/data-status="blocked"[\s\S]*data-status="working"[\s\S]*data-status="waiting"[\s\S]*data-status="unknown"/);
    expect(html).toContain(`id="card-${card.id}"`);
    expect(html).toContain("Assignment details are unavailable.");
    expect(html).not.toContain("task%3Amissing");
    const spoken = replyReadBack(multi, 600, () => "Lyra");
    expect(spoken).toContain(handoff);
    expect(spoken).toContain(`Check the imported email. Blocked. Lyra, Designer · ${TITLE}. Working. Lyra, Designer · Approve the wording. Waiting.`);
    expect(spoken).toContain("Prepare the preview. Unknown. Assignment details are unavailable.");
  });

  it("reports a dependency waiting for merge but clears skipped and settled dependencies", async () => {
    const { task } = await started();
    const ready = { ...task, status: "ready" as const, dependsOn: ["prior"] };
    const prior = { ...task, id: "prior", status: "done" as const, pendingMerges: ["https://example.test/pull/1"] };
    expect(recordedAssignment(ready, new Map([[prior.id, prior]])).status).toBe("blocked");
    expect(recordedAssignment(ready, new Map([[prior.id, { ...prior, status: "skipped" }]])).status).toBe("waiting");
    expect(recordedAssignment(ready, new Map([[prior.id, { ...prior, pendingMerges: [] }]])).status).toBe("waiting");
  });
});
