import { Fragment, useEffect, useRef } from "react";
import { LearnedMarks } from "./Learned.tsx";
import { isOpenCard, type ConversationMessage, type DecisionCard, type MessagePart, type Persona, type PersonaId, type RecordRef } from "../contract/operator.ts";
import { useOverHttp, useRead } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { openCompanion, useTalk, useTurn, type Pending } from "../client/talk.tsx";
import { href } from "../client/router.ts";
import { planStatus, proposalStatus, taskStatus } from "../design/status.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { AboutChip, PictureStrip, picturesOf } from "../components/AskParts.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Reading, Failed } from "../components/Reading.tsx";
import type { FullProject } from "./Project.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { rowSource, TaskRow, WorkList } from "../components/TaskRow.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { FULL_SCOPE } from "../client/labs.ts";
import { JumpToEnd } from "../components/JumpToEnd.tsx";
import { setUi, uiNow, useUi, type Arrival } from "../client/ui.ts";
import { sameItem } from "../client/ask.ts";
import { CloseGlyph } from "../components/VoiceDock.tsx";

/**
 * The Project's one conversation with its coordinator (Signal, later Relay).
 * Cards appear inline where they were raised; the open one is also pinned
 * above the thread, since at most one thing calls for the operator at a time.
 *
 * The operator writes in the floating companion, not here: a turn sent there
 * streams into this thread as it is written (client/talk.tsx).
 */
export function Conversation({ project, people }: { project: FullProject; people: Persona[] }) {
  const slug = project.slug;
  const messages = useRead(`convo:${slug}`, (s) => s.conversation(slug));
  const cards = useRead(`cards:${slug}`, (s) => s.cards({ project: slug }));
  const { error } = useTalk();
  const coordinator = useCoordinatorStatus(useOverHttp());
  const pending = useTurn(slug, messages.data);
  const replyId = pending?.reply?.id;
  const end = useRef<HTMLDivElement>(null);
  const count = (messages.data?.length ?? 0) + (pending ? 1 + Math.floor(pending.text.length / 200) : 0);

  const { arrival } = useUi();
  const here = arrival?.slug === slug ? arrival : null;
  // Arriving from a step's ask box: open at the last exchange about it (or the newest words), not wherever the page was.
  const landed = useRef<Arrival | null>(null);
  // The way back is for this visit: leaving the room drops it.
  // (Deferred, so a development remount of the same room keeps it.)
  useEffect(() => {
    window.clearTimeout(leaving);
    return () => {
      leaving = window.setTimeout(() => {
        if (uiNow().arrival?.slug === slug) setUi({ arrival: null });
      }, 0);
    };
  }, [slug]);
  const list = messages.data;
  useEffect(() => {
    // Once per arrival, as soon as both the arrival and the messages are here.
    if (!here || !list || landed.current === here) return;
    landed.current = here;
    const target = [...list].reverse().find((m) => m.parts.some((p) => p.kind === "about" && sameItem(p.about, here.about)));
    const el = (target && document.getElementById(`msg-${target.id}`)) || end.current;
    el?.scrollIntoView({ block: target ? "start" : "end" });
  }, [list, here]);

  const seen = useRef(0);
  useEffect(() => {
    // Follow new messages, but don't yank the page on first arrival.
    if (seen.current && count > seen.current) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    seen.current = count;
  }, [count]);

  if (!messages.data) return messages.state === "error" ? <Failed error={messages.error} /> : <Reading what="the conversation" />;
  const byId = new Map((cards.data ?? []).map((c) => [c.id, c]));
  // The newest open question is pinned above the thread; where it was raised, it shows as a chip.
  const pinned = (cards.data ?? []).filter((c) => isOpenCard(c) && c.kind === "needs-you").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  const coordinatorName = people.find((p) => p.id === (coordinator.persona ?? "rowan"))?.name ?? "The coordinator";

  return (
    <div className="convo">
      {here && (
        <p className="arrival row-tight panel">
          <a className="row-tight grow" href={here.back} onClick={() => setUi({ arrival: null })}>
            <BackGlyph />
            <span>
              <span className="sr-only">Back to </span>
              {here.label}
            </span>
          </a>
          <button type="button" className="btn btn-quiet" aria-label="Dismiss" title="Stay here" onClick={() => setUi({ arrival: null })}>
            <CloseGlyph />
          </button>
        </p>
      )}
      <WorkList project={project} people={people} />
      {pinned && (
        <div id={`pinned-${pinned.id}`} tabIndex={-1}>
          <DecisionCardView key={pinned.id} card={pinned} />
        </div>
      )}
      <ol className="msgs" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Messages">
        {messages.data
          .filter((m) => m.id !== pending?.said?.id && m.id !== replyId && !onlyHidden(m))
          .map((m, i, all) => (
            <Fragment key={m.id}>
              {dayOf(m.at) !== (i > 0 ? dayOf(all[i - 1].at) : null) && (
                <li className="msgs-day">
                  <span className="t-label on-sky">{dayWords(m.at)}</span>
                </li>
              )}
              <Message message={m} project={project} people={people} cards={byId} pinnedId={pinned?.id} />
            </Fragment>
          ))}
        {pending?.said && <Message message={pending.said} project={project} people={people} cards={byId} pinnedId={pinned?.id} />}
        {pending?.reply && <Message message={pending.reply} project={project} people={people} cards={byId} pinnedId={pinned?.id} />}
        {pending && !pending.reply && <Streaming pending={pending} persona={coordinator.persona ?? "rowan"} people={people} />}
      </ol>
      <div ref={end} className="convo-end" />
      <JumpToEnd end={end} className="jump-end-page" />
      {/* The composer lives in the floating companion (components/Companion.tsx), folded until it's wanted. */}
      <button type="button" className="btn convo-reply" onClick={() => openCompanion({ open: true, slug })}>
        <ReplyGlyph />
        {coordinator.actions ? `Ask ${coordinatorName}, or give it work` : coordinator.live ? `Talk to ${coordinatorName}` : `Talk to ${project.title}`}
      </button>
      {error?.slug === slug && <Failed error={error.error} />}
    </div>
  );
}

let leaving = 0;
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

function BackGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Beta 1 leaves proposals out: a message that only pointed at one has nothing left to show. */
const onlyHidden = (m: ConversationMessage) => !FULL_SCOPE && m.parts.length > 0 && m.parts.every((p) => p.kind === "ref" && p.ref.kind === "proposal");

/** A speech bubble with a tail: the way into the companion's composer. */
export function ReplyGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 3.5 Q2.5 2 4 2 H12 Q13.5 2 13.5 3.5 V9 Q13.5 10.5 12 10.5 H7 L4 13.5 V10.5 Q2.5 10.5 2.5 9 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export const TOOL_WORDS: Record<string, string> = {
  Read: "Reading",
  Grep: "Searching",
  Glob: "Looking through files",
  mcp__arcadia__merge_pull_request: "Merging the pull request",
  mcp__arcadia__answer_card: "Answering the card",
  mcp__arcadia__launch_step: "Launching the step",
  mcp__arcadia__set_loop: "Switching the loop"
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

function Message({
  message,
  project,
  people,
  cards,
  pinnedId
}: {
  message: ConversationMessage;
  project: FullProject;
  people: Persona[];
  cards: Map<string, DecisionCard>;
  pinnedId?: string;
}) {
  const from = message.from;
  const who = from.kind === "persona" ? people.find((p) => p.id === from.persona) : undefined;
  const at = new Date(message.at);
  const text = message.parts.filter((p) => p.kind === "text");
  const rest = message.parts.filter((p) => p.kind !== "text" && p.kind !== "picture");
  const pictures = picturesOf(message.parts);
  return (
    <li className="msg" id={`msg-${message.id}`} data-from={from.kind}>
      {from.kind === "persona" && (
        <span title={who ? `${who.name}, ${who.title}` : from.persona}>
          <Insignia persona={from.persona} size="lg" plate people={people} />
        </span>
      )}
      <div className="stack">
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
          <Part key={i} part={part} project={project} cards={cards} pinnedId={pinnedId} people={people} at={message.at} />
        ))}
        <time className="t-label on-sky" dateTime={message.at} title={at.toLocaleString()} style={{ alignSelf: from.kind === "operator" ? "flex-end" : "flex-start" }}>
          {who ? `${who.name} · ` : ""}
          {at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
        </time>
      </div>
    </li>
  );
}

function Part({ part, project, cards, pinnedId, people, at }: { part: MessagePart; project: FullProject; cards: Map<string, DecisionCard>; pinnedId?: string; people: Persona[]; at?: string }) {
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
      if (card.id === pinnedId) {
        return (
          <button type="button" className="ref" style={{ alignSelf: "flex-start" }} onClick={() => {
              const el = document.getElementById(`pinned-${card.id}`);
              el?.scrollIntoView({ behavior: "smooth", block: "start" });
              el?.focus({ preventScroll: true });
            }}>
            <StatusGlyph status="attention" size="md" />
            <span className="t-label">Card</span>
            <span>{card.title}</span>
          </button>
        );
      }
      return (
        <div key={card.id} id={`card-${card.id}`} tabIndex={-1}>
          <DecisionCardView card={card} compact />
        </div>
      );
    }
    case "ref":
      // Beta 1 leaves proposals out (labs.ts FULL_SCOPE): a reference to one is not drawn.
      if (part.ref.kind === "proposal" && !FULL_SCOPE) return null;
      return <RefChip refTo={part.ref} project={project} />;
    case "link":
      return (
        <ExtLink url={part.url} className="ref" />
      );
    case "about":
      return <AboutChip about={part.about} slug={project.slug} />;
    case "learned":
      return <LearnedMarks marks={part.marks} slug={project.slug} at={at} />;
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
      <span className="t-label">{kindWord}</span>
      <span>{title}</span>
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
