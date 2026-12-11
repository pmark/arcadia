import { useEffect, useRef, useState } from "react";
import { isOpenCard, type ConversationMessage, type DecisionCard, type MessagePart, type Persona, type PersonaId, type RecordRef } from "../contract/operator.ts";
import { useOverHttp, useRead, useWrite } from "../client/data.tsx";
import { streamTurn, useCoordinatorStatus } from "../client/coordinator.ts";
import { href } from "../client/router.ts";
import { planStatus, proposalStatus, taskStatus } from "../design/status.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Reading, Failed } from "../components/Reading.tsx";
import type { FullProject } from "./Project.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { rowSource, TaskRow, WorkList } from "../components/TaskRow.tsx";

/**
 * The Project's one conversation with its coordinator (Signal, later Relay).
 * Cards appear inline where they were raised; the open one is also pinned
 * above the thread, since at most one thing calls for the operator at a time.
 *
 * When the host runs the live coordinator, the operator's words go to it and
 * its reply streams into the thread as it is written; otherwise they are
 * stored with the plain say verb.
 */
export function Conversation({ project, people }: { project: FullProject; people: Persona[] }) {
  const slug = project.slug;
  const messages = useRead(`convo:${slug}`, (s) => s.conversation(slug));
  const cards = useRead(`cards:${slug}`, (s) => s.cards({ project: slug }));
  const { run, busy, error } = useWrite();
  const coordinator = useCoordinatorStatus(useOverHttp());
  const [pending, setPending] = useState<Pending | null>(null);
  const turn = useRef<AbortController | null>(null);
  useEffect(() => () => turn.current?.abort(), []);
  const replyId = pending?.reply?.id;
  const arrived = !!replyId && !!messages.data?.some((m) => m.id === replyId);
  useEffect(() => {
    if (arrived) setPending(null);
  }, [arrived]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const count = (messages.data?.length ?? 0) + (pending ? 1 + Math.floor(pending.text.length / 200) : 0);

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

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    if (!coordinator.live) {
      const ok = await run((s) => s.say(slug, t));
      if (!ok) setText(t);
      return;
    }
    const abort = new AbortController();
    turn.current = abort;
    setPending({ said: null, text: "", tool: null, reply: null });
    let stored: ConversationMessage | null = null;
    await run(async () => {
      let said = false;
      try {
        for await (const ev of streamTurn(slug, t, abort.signal)) {
          if (ev.kind === "said") {
            said = true;
            setPending((p) => p && { ...p, said: ev.message });
          } else if (ev.kind === "delta") setPending((p) => p && { ...p, text: p.text + ev.text, tool: null });
          else if (ev.kind === "tool") setPending((p) => p && { ...p, tool: ev.name });
          else if (ev.kind === "reply" || (ev.kind === "error" && ev.reply)) {
            stored = ev.kind === "reply" ? ev.message : ev.reply!;
            const message = stored;
            setPending((p) => p && { ...p, reply: message, tool: null });
          }
          if (ev.kind === "error" && !ev.reply) throw new Error(ev.message);
        }
      } catch (e) {
        if (!said) setText(t); // nothing was stored, so the words go back in the composer
        if (abort.signal.aborted) return false;
        throw e;
      }
      return true;
    });
    // Keep the turn on screen until the refetched thread carries the reply, so nothing blinks out.
    if (!stored) setPending(null);
  };

  return (
    <div className="convo">
      <WorkList project={project} people={people} />
      {pinned && (
        <div id={`pinned-${pinned.id}`} tabIndex={-1}>
          <DecisionCardView key={pinned.id} card={pinned} />
        </div>
      )}
      <ol className="msgs" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Messages">
        {messages.data
          .filter((m) => m.id !== pending?.said?.id && m.id !== replyId)
          .map((m) => (
            <Message key={m.id} message={m} project={project} people={people} cards={byId} pinnedId={pinned?.id} />
          ))}
        {pending?.said && <Message message={pending.said} project={project} people={people} cards={byId} pinnedId={pinned?.id} />}
        {pending?.reply && <Message message={pending.reply} project={project} people={people} cards={byId} pinnedId={pinned?.id} />}
        {pending && !pending.reply && <Streaming pending={pending} persona={coordinator.persona ?? "rowan"} people={people} />}
      </ol>
      <div ref={end} />
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label className="sr-only" htmlFor={`say-${slug}`}>
          Message {project.title}
        </label>
        <textarea
          id={`say-${slug}`}
          rows={1}
          value={text}
          placeholder={coordinator.actions ? `Ask ${coordinatorName}, or give it work…` : coordinator.live ? "Talk to the coordinator…" : `Talk to ${project.title}…`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()} aria-label="Send">
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 8 L14 2 L10 14 L8 9 Z" fill="currentColor" />
          </svg>
        </button>
      </form>
      {coordinator.actions && (
        <p className="t-small on-sky composer-hint">{coordinatorName} starts the work you ask for. Merges, and anything that can't be undone, wait for your word.</p>
      )}
      {error && <Failed error={error} />}
    </div>
  );
}

interface Pending {
  /** The operator's stored message, once the host confirms it. */
  said: ConversationMessage | null;
  /** The coordinator's reply so far. */
  text: string;
  /** A tool the coordinator is using right now, e.g. Read. */
  tool: string | null;
  /** The stored reply, held until the refetched thread carries it. */
  reply: ConversationMessage | null;
}

const TOOL_WORDS: Record<string, string> = {
  Read: "Reading",
  Grep: "Searching",
  Glob: "Looking through files",
  mcp__arcadia__merge_pull_request: "Merging the pull request",
  mcp__arcadia__answer_card: "Answering the card",
  mcp__arcadia__launch_step: "Launching the step",
  mcp__arcadia__set_loop: "Switching the loop"
};

/** The coordinator's reply while it is being written: its insignia, the text so far, and what it is doing. */
function Streaming({ pending, persona, people }: { pending: Pending; persona: PersonaId; people: Persona[] }) {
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
            <p>{pending.text}</p>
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
  const rest = message.parts.filter((p) => p.kind !== "text");
  return (
    <li className="msg" data-from={from.kind}>
      {from.kind === "persona" && (
        <span title={who ? `${who.name}, ${who.title}` : from.persona}>
          <Insignia persona={from.persona} size="lg" plate people={people} />
        </span>
      )}
      <div className="stack">
        {text.length > 0 && (
          <div className="bubble">
            {text.map((p, i) => (
              <p key={i}>{(p as { text: string }).text}</p>
            ))}
          </div>
        )}
        {rest.map((part, i) => (
          <Part key={i} part={part} project={project} cards={cards} pinnedId={pinnedId} people={people} />
        ))}
        <time className="t-label on-sky" dateTime={message.at} title={at.toLocaleString()} style={{ alignSelf: from.kind === "operator" ? "flex-end" : "flex-start" }}>
          {who ? `${who.name} · ` : ""}
          {at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
        </time>
      </div>
    </li>
  );
}

function Part({ part, project, cards, pinnedId, people }: { part: MessagePart; project: FullProject; cards: Map<string, DecisionCard>; pinnedId?: string; people: Persona[] }) {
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
      return <DecisionCardView key={card.id} card={card} compact />;
    }
    case "ref":
      return <RefChip refTo={part.ref} project={project} />;
    case "link":
      return (
        <ExtLink url={part.url} className="ref" />
      );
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
