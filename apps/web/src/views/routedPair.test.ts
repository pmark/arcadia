/**
 * The room's side of routing (views/RoutedPair.tsx, client/route.ts, voice):
 * criteria 2 to 6 of "Route new messages to their thread automatically". The
 * router itself is tested in server/threadRoute.test.ts.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SourceProvider } from "../client/data.tsx";
import { TalkProvider } from "../client/talk.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";
import type { MessageRoute } from "../contract/threads.ts";
import { lastRouted, moveRouted, newThreadFor, pairIds, routedFold, routedSentence, ROUTED_FOLD_MS, ROUTED_MORE_MS } from "../client/route.ts";
import { parse } from "../voice/grammar.ts";
import { RoomView } from "./Room.tsx";
import { RoutedPair } from "./RoutedPair.tsx";
import type { FullProject } from "./Project.tsx";

const SLUG = "ppn";
const wrap = (source: OperatorSource, el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(SourceProvider, { source, children: createElement(TalkProvider, { children: el }) }));

/** The room with one message just sent from it, filed by the router, and Rowan's answer in the same thread. */
async function sent(route: MessageRoute, opts: { reply?: boolean } = {}) {
  const source = createFixtureSource();
  const project: FullProject = await source.project(SLUG);
  const task = project.tasks[0];
  const key = `task:${task.id}`;
  const before = (await source.conversation(SLUG)).map((m) => m.id);
  const at = new Date().toISOString();
  const said: ConversationMessage = { id: "coord-said", project: SLUG, at, from: { kind: "operator" }, parts: [{ kind: "text", text: "make it bigger" }], about: { kind: "task", id: task.id }, route, thread: { key, title: task.title } };
  const reply: ConversationMessage = { id: "coord-reply", project: SLUG, at, from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "I passed that to Ellis." }], about: { kind: "task", id: task.id }, thread: { key, title: task.title } };
  const messages = [...(await source.conversation(SLUG)), said, ...(opts.reply === false ? [] : [reply])];
  const threads = (await source.threads!(SLUG, { all: true, limit: 100 })).threads;
  const html = wrap(source, createElement(RoomView, { project, people: await source.personas(), threads, messages, cards: await source.cards({ project: SLUG }), before }));
  return { html, source, project, task, key, said, reply, messages, threads };
}

describe("2. sure: filed, above the composer with its mark; the reply under it with no second mark; no toast, no 'Sent to'", () => {
  it("draws the pair above the composer, one mark, no 'Sent to' and nothing that pops up", async () => {
    const { html, task } = await sent({ sure: true, by: "follow-up" });
    const pair = html.slice(html.indexOf('class="room-routed'), html.indexOf('class="room-composer"'));
    expect(pair).toContain("make it bigger");
    expect(pair).toContain("I passed that to Ellis.");
    expect(pair.match(/class="thread-mark"/g)).toHaveLength(1);
    expect(pair).toContain(`aria-label="in thread ${task.title}"`);
    expect(pair.indexOf("make it bigger")).toBeLessThan(pair.indexOf("I passed that to Ellis."));
    expect(html).not.toContain("Sent to");
    expect(html).not.toMatch(/role="alert"|class="[^"]*toast/);
    // Sure: no question.
    expect(html).not.toContain("Which thread?");
  });
});

describe("3. the pair folds into its row when the operator leaves or 30 seconds after the reply", () => {
  it("folds 30 seconds after the reply, at once on leaving, and not while a question or the menu waits", () => {
    expect(ROUTED_FOLD_MS).toBe(30_000);
    expect(routedFold({ replied: true, left: false, holding: false })).toBe(30_000);
    expect(routedFold({ replied: false, left: false, holding: false })).toBeNull();
    expect(routedFold({ replied: true, left: true, holding: false })).toBe("now");
    expect(routedFold({ replied: false, left: true, holding: true })).toBe("now");
    expect(routedFold({ replied: true, left: false, holding: true })).toBeNull();
    // The room keys the pair on its message and hides it once folded; leaving is the page hidden.
    const room = readFileSync(fileURLToPath(new URL("./Room.tsx", import.meta.url)), "utf8");
    expect(room).toMatch(/folded !== routed\.said\.id/);
    expect(room).toMatch(/visibilitychange/);
  });
});

describe("4. the mark opens the thread; ··· (8 seconds) or a long-press offers Move and New, 44 units and undoable; a polite live region", () => {
  it("the mark's name is a link into the thread", async () => {
    const { html, key } = await sent({ sure: true, by: "plain" });
    expect(html).toContain(`href="#/p/${SLUG}/thread/${encodeURIComponent(key)}"`);
  });

  it("··· shows for 8 seconds; open, it offers Move and New; Move lists threads; all at least 44 units", async () => {
    expect(ROUTED_MORE_MS).toBe(8_000);
    const { html, source, project, said, reply, messages, threads } = await sent({ sure: true, by: "plain" });
    expect(html).toMatch(/class="btn btn-quiet room-routed-more"[^>]*aria-label="Change its thread"/);
    const props = { said, reply, pending: undefined, messages, threads, project, people: await source.personas(), cards: new Map(), coordinator: "rowan" as const, mark: null, replyMark: null };
    const open = wrap(source, createElement(RoutedPair, { ...props, startMenu: "open" }));
    expect(open).toMatch(/role="menu"/);
    expect(open).toMatch(/role="menuitem"[^>]*aria-label="Move to another thread"[^>]*>Move</);
    expect(open).toMatch(/role="menuitem"[^>]*aria-label="New thread for it"[^>]*>New</);
    const move = wrap(source, createElement(RoutedPair, { ...props, startMenu: "move" }));
    expect(move.match(/aria-label="Move to /g)!.length).toBeGreaterThan(0);
    expect(move).not.toContain(`aria-label="Move to ${said.thread!.title}"`);
    const css = readFileSync(fileURLToPath(new URL("../styles/app.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.room-routed-more,\n\.room-routed-choice \{\n {2}min-width: var\(--size-target-min\);\n {2}min-height: var\(--size-target-min\);/);
    // A long-press (or the context menu) opens it any time.
    const pair = readFileSync(fileURLToPath(new URL("./RoutedPair.tsx", import.meta.url)), "utf8");
    expect(pair).toMatch(/onPointerDown=\{holdStart\}/);
    expect(pair).toMatch(/onContextMenu/);
  });

  it("Move and New are undoable: the pair goes back where it was", async () => {
    const source = createFixtureSource();
    await source.say(SLUG, "Hello there");
    let messages = await source.conversation(SLUG);
    const said = messages.at(-1)!;
    const from = said.thread!.key;
    const target = (await source.threads!(SLUG, { limit: 100 })).threads.find((t) => t.key !== from)!;
    const moved = await moveRouted(source, SLUG, messages, said, target.key);
    messages = await source.conversation(SLUG);
    expect(messages.find((m) => m.id === said.id)!.thread!.key).toBe(target.key);
    await moved.undo();
    messages = await source.conversation(SLUG);
    expect(messages.find((m) => m.id === said.id)!.thread!.key).toBe(from);

    const fresh = await newThreadFor(source, SLUG, messages, messages.find((m) => m.id === said.id)!);
    expect(fresh.title.split(" ").length).toBeLessThanOrEqual(5);
    expect((await source.conversation(SLUG)).find((m) => m.id === said.id)!.thread!.key).toBe(fresh.to);
    await fresh.undo();
    expect((await source.conversation(SLUG)).find((m) => m.id === said.id)!.thread!.key).toBe(from);
  });

  it("the answer goes with the message", () => {
    const m = (id: string, from: "operator" | "rowan", key: string): ConversationMessage => ({ id, project: SLUG, at: `2026-12-13T10:0${id.length}:00.000Z`, from: from === "operator" ? { kind: "operator" } : { kind: "persona", persona: "rowan" }, parts: [], thread: { key, title: key } });
    expect(pairIds([m("a", "operator", "k"), m("bb", "rowan", "k"), m("ccc", "rowan", "other"), m("dddd", "operator", "k"), m("eeeee", "rowan", "k")], "a")).toEqual(["a", "bb"]);
  });

  it("the routed message is a polite live region: 'You, in thread <name>: … Say move or new to change it.'", async () => {
    const { html, task } = await sent({ sure: true, by: "plain" });
    expect(html).toContain(`<p class="sr-only" aria-live="polite">You, in thread ${task.title}: make it bigger. Say move or new to change it.</p>`);
    expect(routedSentence("Billing", "is it paid?")).toBe("You, in thread Billing: is it paid? Say move or new to change it.");
  });
});

describe("5. unsure: one question with up to three choices plus New", () => {
  it("asks once, under the message, with the router's choices and New", async () => {
    const { html } = await sent({ sure: false, by: "model", choices: [{ key: "topic:general", title: "General" }, { key: "topic:a", title: "Billing" }, { key: "topic:b", title: "Logo" }] });
    const ask = html.slice(html.indexOf('aria-label="Which thread is this?"'));
    expect(html.match(/aria-label="Which thread is this\?"/g)).toHaveLength(1);
    expect(ask.match(/class="btn btn-quiet room-routed-choice"/g)!.length).toBe(4);
    expect(ask).toMatch(/>General<.*>Billing<.*>Logo<.*>New</s);
    // The menu's ··· waits until the question is answered.
    expect(html).not.toContain("room-routed-more");
  });
});

describe("6. voice: move, new, undo and 'where did that go?'", () => {
  it("parses them", () => {
    expect(parse("where did that go?", [])).toEqual({ kind: "where-message" });
    expect(parse("Where did my message go", [])).toEqual({ kind: "where-message" });
    expect(parse("move", [])).toEqual({ kind: "move-message", to: null });
    expect(parse("move it to billing", [])).toEqual({ kind: "move-message", to: "billing" });
    expect(parse("move that to the thread logo ideas", [])).toEqual({ kind: "move-message", to: "logo ideas" });
    expect(parse("new", [])).toEqual({ kind: "new-thread" });
    expect(parse("new thread", [])).toEqual({ kind: "new-thread" });
    expect(parse("undo", [])).toEqual({ kind: "undo" });
    // Unchanged neighbours.
    expect(parse("new project", [])).toEqual({ kind: "go", target: { kind: "new-project" } });
    expect(parse("new task fix the logo", [])).toMatchObject({ kind: "add-task" });
  });

  it("acts on the newest message the room filed", () => {
    const op = (id: string, route?: MessageRoute): ConversationMessage => ({ id, project: SLUG, at: "2026-12-13T10:00:00.000Z", from: { kind: "operator" }, parts: [], ...(route ? { route } : {}) });
    expect(lastRouted([op("a", { sure: true, by: "plain" }), op("b")])).toBeNull();
    expect(lastRouted([op("a"), op("b", { sure: false, by: "none" })])!.id).toBe("b");
    const voice = readFileSync(fileURLToPath(new URL("../voice/VoiceProvider.tsx", import.meta.url)), "utf8");
    expect(voice).toMatch(/undo\.current = \{ label: `moved back to \$\{where\}`, run: done\.undo \}/);
  });
});
