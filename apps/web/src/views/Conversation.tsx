import { withoutCode } from "../design/titles.ts";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { LearnedMarks } from "./Learned.tsx";
import { OutputsPart } from "../components/Outputs.tsx";
import type { ConversationMessage, DecisionCard, MessagePart, Persona, PersonaId, RecordRef } from "../contract/operator.ts";
import { useOverHttp, useRead } from "../client/data.tsx";
import type { Pending } from "../client/talk.tsx";
import { href } from "../client/router.ts";
import { planStatus, proposalStatus, taskStatus } from "../design/status.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { AboutChip, PictureStrip, picturesOf } from "../components/AskParts.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Reading, Failed } from "../components/Reading.tsx";
import type { FullProject } from "./Project.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { rowSource, TaskRow } from "../components/TaskRow.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { JumpToEnd } from "../components/JumpToEnd.tsx";
import { ThreadMark } from "../components/ThreadMark.tsx";
import { StartedThreads } from "../components/StartedThreads.tsx";
import type { ThreadSummary } from "../contract/threads.ts";
import { readThreads, threadsKey } from "../client/threads.ts";
import { asks } from "../design/room.ts";
import type { Receipt as MessageReceipt } from "../design/receipt.ts";
import { ReceiptLine, receiptsOf, useReceiptVoice } from "../components/Receipt.tsx";
import { useTalk } from "../client/talk.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { StartIdea } from "../components/StartIdea.tsx";

/**
 * Views > History: the Project's whole conversation with its coordinator,
 * every thread in the order it was said, with Find. The room itself shows
 * threads (views/Room.tsx); this is where the full record lives.
 */
export function History({ project, people }: { project: FullProject; people: Persona[] }) {
  const slug = project.slug;
  const messages = useRead(`convo:${slug}`, (s) => s.conversation(slug));
  const cards = useRead(`cards:${slug}`, (s) => s.cards({ project: slug }));
  const threads = useRead(threadsKey(slug), (s) => readThreads(s, slug, project));
  if (!messages.data) return messages.state === "error" ? <Failed error={messages.error} /> : <Reading what="the conversation" />;
  return <HistoryView project={project} people={people} messages={messages.data} cards={cards.data ?? []} threads={threads.data ?? []} />;
}

/** How many messages History draws at first, and how many more each press of "Show earlier" brings. A long project holds thousands. */
export const HISTORY_PAGE = 30;

/** History drawn from what was read: the newest messages with earlier ones a press away (Find looks through all of them), a day divider where the day changes, a thread mark at the head of each run. */
export function HistoryView({
  project,
  people,
  messages,
  cards,
  threads
}: {
  project: FullProject;
  people: Persona[];
  messages: ConversationMessage[];
  cards: DecisionCard[];
  threads: ThreadSummary[];
}) {
  const slug = project.slug;
  const [query, setQuery] = useState("");
  const [room, setRoom] = useState(HISTORY_PAGE);
  const list = useRef<HTMLOListElement>(null);
  // Earlier messages arrive above the one being read: keep that one where it was on the screen, and move focus to it.
  const held = useRef<{ id: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const was = held.current;
    held.current = null;
    const el = was && [...(list.current?.children ?? [])].find((li): li is HTMLElement => li.id === `msg-${was.id}`);
    if (!was || !el) return;
    window.scrollBy({ top: el.getBoundingClientRect().top - was.top, behavior: "instant" });
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }, [room]);
  const end = useRef<HTMLDivElement>(null);
  const findId = `history-find-${slug}`;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const found = findMessages(messages, query, (id) => byId.get(id)?.title);
  const hidden = Math.max(0, found.length - room);
  const shown = hidden > 0 ? found.slice(hidden) : found;
  const newDay = (i: number) => dayOf(shown[i].at) !== (i > 0 ? dayOf(shown[i - 1].at) : null);
  const showEarlier = () => {
    const first = shown[0];
    const el = [...(list.current?.children ?? [])].find((li) => li.id === `msg-${first.id}`);
    held.current = el ? { id: first.id, top: el.getBoundingClientRect().top } : null;
    setRoom((n) => n + HISTORY_PAGE);
  };
  const summaries = new Map(threads.map((t) => [t.key, t]));
  const status = useCoordinatorStatus(useOverHttp());
  const coordinator: PersonaId = status.persona ?? "rowan";
  const receipts = receiptsOf(messages, project.tasks, useTalk().pending[slug], status.known && !status.live);
  useReceiptVoice(slug, receipts, people, coordinator);

  return (
    <div className="convo history">
      <div className="row-tight history-find">
        <label className="sr-only" htmlFor={findId}>
          Find in the conversation
        </label>
        <FindGlyph />
        <input id={findId} className="field grow" type="search" placeholder="Find in the conversation" value={query} onChange={(e) => {
          setQuery(e.target.value);
          setRoom(HISTORY_PAGE);
        }} />
        {query.trim() && (
          <span className="t-small" role="status">
            {found.length}
            <span className="sr-only"> of {messages.length} messages</span>
          </span>
        )}
      </div>
      {hidden > 0 && (
        <button type="button" className="btn history-earlier" onClick={showEarlier}>
          Show earlier messages
        </button>
      )}
      <ol ref={list} className="msgs" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Messages">
        {shown.map((m, i) => (
          <Fragment key={m.id}>
            {newDay(i) && (
              <li className="msgs-day">
                <span className="t-label on-sky">{dayWords(m.at)}</span>
              </li>
            )}
            <Message message={m} project={project} people={people} cards={byId} mark={markOf(m, slug, summaries, false)} receipt={receipts.get(m.id)} coordinator={coordinator} />
          </Fragment>
        ))}
      </ol>
      <div ref={end} className="convo-end" />
      <JumpToEnd end={end} className="jump-end-page" />
    </div>
  );
}

export type MarkOf = { name: string; to: string; needsYou: boolean; sky: boolean };

/** The thread mark for a message: its thread's name, a link into it, ▲ while a question waits there. */
export function markOf(m: ConversationMessage, slug: string, threads: Map<string, ThreadSummary>, sky: boolean): MarkOf | null {
  if (!m.thread) return null;
  const t = threads.get(m.thread.key);
  return { name: withoutCode(t?.title ?? m.thread.title), to: href({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: m.thread.key } }), needsYou: !!t && asks(t), sky };
}

/** Messages holding every word searched for, in their words, card titles or thread title. */
export function findMessages(messages: ConversationMessage[], query: string, cardTitle: (id: string) => string | undefined = () => undefined): ConversationMessage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return messages;
  return messages.filter((m) => {
    const hay = [m.thread?.title ?? "", ...m.parts.map((p) => (p.kind === "text" ? p.text : p.kind === "card" ? (cardTitle(p.cardId) ?? "") : p.kind === "link" ? p.url : ""))].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

function FindGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10.5 10.5 L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const dayOf = (at: string) => new Date(at).toDateString();
/** "Today", "Yesterday", or "Wed, Dec 10": old words look old. */
export function dayWords(at: string, now = new Date()): string {
  const d = new Date(at);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export const TOOL_WORDS: Record<string, string> = {
  Read: "Reading",
  Grep: "Searching",
  Glob: "Looking through files",
  mcp__arcadia__merge_pull_request: "Merging the pull request",
  mcp__arcadia__answer_card: "Answering the card",
  mcp__arcadia__launch_step: "Launching the step",
  mcp__arcadia__set_loop: "Switching Autopilot",
  mcp__arcadia__save_schedule: "Saving the reminder",
  mcp__arcadia__show_screen: "Finding the screen"
};

/** The coordinator's reply while it is being written: its insignia, the text so far, and what it is doing. */
export function Streaming({ pending, persona, people }: { pending: Pending; persona: PersonaId; people: Persona[] }) {
  const who = people.find((p) => p.id === persona);
  const doing = pending.tool ? (TOOL_WORDS[pending.tool] ?? "Working") : pending.text ? null : "Thinking";
  return (
    <li className="msg" data-from="persona" aria-busy="true">
      <span title={who ? `${who.name}, ${who.title}` : persona}>
        <Insignia persona={persona} size="lg" plate people={people} />
      </span>
      <div className="stack">
        {pending.text && (
          <div className="bubble" data-streaming="true">
            <Markdown text={pending.text} compact />
          </div>
        )}
        {doing && (
          <span className="t-label on-sky streaming-status">
            <StatusGlyph status="working" size="md" />
            {doing}
          </span>
        )}
      </div>
    </li>
  );
}

/** One message as History and the room draw it. `anchor` gives it its msg-<id> (History only, so a page never has two). */
export function Message({
  message,
  project,
  people,
  cards,
  anchor = true,
  mark = null,
  receipt = null,
  coordinator = "rowan"
}: {
  message: ConversationMessage;
  project: FullProject;
  people: Persona[];
  cards: Map<string, DecisionCard>;
  anchor?: boolean;
  /** The thread mark over its bubble (History and the room only, the first of a run). */
  mark?: MarkOf | null;
  /** The operator's own message: what has happened to it so far (design/receipt.ts). */
  receipt?: MessageReceipt | null;
  coordinator?: PersonaId;
}) {
  const from = message.from;
  const who = from.kind === "persona" ? people.find((p) => p.id === from.persona) : undefined;
  const at = new Date(message.at);
  const text = message.parts.filter((p) => p.kind === "text");
  const rest = message.parts.filter((p) => p.kind !== "text" && p.kind !== "picture");
  const pictures = picturesOf(message.parts);
  return (
    <li className="msg" id={anchor ? `msg-${message.id}` : undefined} data-from={from.kind}>
      {from.kind === "persona" && (
        <span title={who ? `${who.name}, ${who.title}` : from.persona}>
          <Insignia persona={from.persona} size="lg" plate people={people} />
        </span>
      )}
      <div className="stack">
        {mark && <ThreadMark {...mark} />}
        {text.length > 0 && (
          <div className="bubble">
            {text.map((p, i) =>
              from.kind === "operator" ? (
                <p key={i} className="bubble-plain">
                  {(p as { text: string }).text}
                </p>
              ) : (
                <Markdown key={i} text={(p as { text: string }).text} compact />
              )
            )}
          </div>
        )}
        <PictureStrip pictures={pictures} />
        {rest.map((part, i) => (
          <Part key={i} part={part} project={project} cards={cards} people={people} anchor={anchor} />
        ))}
        <time className="t-label on-sky" dateTime={message.at} title={at.toLocaleString()} style={{ alignSelf: from.kind === "operator" ? "flex-end" : "flex-start" }}>
          {who ? `${who.name} · ` : ""}
          {at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
        </time>
        {receipt && <ReceiptLine receipt={receipt} people={people} coordinator={coordinator} className="on-sky" />}
      </div>
    </li>
  );
}

export function Part({ part, project, cards, people, anchor }: { part: MessagePart; project: FullProject; cards: Map<string, DecisionCard>; people: Persona[]; anchor: boolean }) {
  // Work started from this conversation, or launched from the Focus Board, is drawn live where it began.
  if (part.kind === "ref" && part.ref.kind === "task") {
    const id = part.ref.id;
    const task = project.tasks.find((t) => t.id === id);
    const from = task ? rowSource(project, task) : null;
    if (task && from) return <TaskRow slug={project.slug} task={task} people={people} from={from} />;
  }
  switch (part.kind) {
    case "card": {
      const card = cards.get(part.cardId);
      if (!card) return null;
      return (
        <div key={card.id} id={anchor ? `card-${card.id}` : undefined} tabIndex={-1}>
          <DecisionCardView card={card} compact />
        </div>
      );
    }
    case "ref":
      return <RefChip refTo={part.ref} project={project} />;
    case "link":
      return (
        <ExtLink url={part.url} className="ref" />
      );
    case "about":
      return <AboutChip about={part.about} slug={project.slug} />;
    case "learned":
      return <LearnedMarks marks={part.marks} slug={project.slug} />;
    case "outputs":
      return <OutputsPart items={part.items} project={project.slug} people={people} />;
    case "started":
      return <StartedThreads slug={project.slug} part={part} tasks={project.tasks} people={people} />;
    case "start-idea":
      return <StartIdea slug={project.slug} messageId={part.messageId} />;
    default:
      return null;
  }
}

/** A record, drawn as itself: its status glyph and title, opening its sheet. */
export function RefChip({ refTo, project }: { refTo: RecordRef; project: FullProject }) {
  const slug = project.slug;
  let status: ReturnType<typeof taskStatus> | undefined;
  let title: string;
  let kindWord: string;
  let to = href({ name: "project", slug, tab: "map", sheet: null });
  if (refTo.kind === "task") {
    const t = project.tasks.find((x) => x.id === refTo.id);
    status = t ? taskStatus(t.status) : "unknown";
    title = t?.title ?? refTo.id;
    kindWord = "Task";
    to = href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: refTo.id } });
  } else if (refTo.kind === "plan") {
    const pl = project.plans.find((x) => x.id === refTo.id);
    status = pl ? planStatus(pl.status, project.tasks.filter((t) => t.planId === pl.id)) : "unknown";
    title = pl?.title ?? refTo.id;
    kindWord = "Plan";
    to = href({ name: "project", slug, tab: "map", sheet: { kind: "plan", id: refTo.id } });
  } else if (refTo.kind === "proposal") {
    const pr = project.proposals.find((x) => x.id === refTo.id);
    status = pr ? proposalStatus(pr.status) : "unknown";
    title = pr?.title ?? refTo.id;
    kindWord = "Proposal";
    to = href({ name: "project", slug, tab: "map", sheet: { kind: "proposal", id: refTo.id } });
  } else if (refTo.kind === "module") {
    title = project.modules.find((x) => x.id === refTo.id)?.title ?? refTo.id;
    kindWord = "Module";
  } else {
    title = refTo.path;
    kindWord = "Doc";
    to = href({ name: "project", slug, tab: "docs", sheet: { kind: "doc", id: refTo.path } });
  }
  return (
    <a className="ref" href={to} style={{ alignSelf: "flex-start" }}>
      {status ? <StatusGlyph status={status} size="md" /> : <DocGlyph />}
      {/* The kind is for screen readers: the glyph and the title say it on screen. */}
      <span className="sr-only">{kindWord}: </span>
      <span>{withoutCode(title)}</span>
    </a>
  );
}

export function DocGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 1.5 H9.5 L12.5 4.5 V14.5 H3.5 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M5.5 8 H10.5 M5.5 11 H9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
