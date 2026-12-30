import { withoutCode } from "../design/titles.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ConversationMessage, DecisionCard, Persona, PersonaId } from "../contract/operator.ts";
import { GENERAL_KEY, threadKey, type ThreadSummary } from "../contract/threads.ts";
import { AskBox } from "../components/AskBox.tsx";
import { PictureStrip, picturesOf } from "../components/AskParts.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { Markdown, inline } from "../components/Markdown.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { ThreadCard } from "../components/ThreadCard.tsx";
import { VoiceButtons } from "../components/VoiceDock.tsx";
import { ageWords, kindWord } from "../design/room.ts";
import { STATUS_WORD } from "../design/status.ts";
import { EARLIER_EVENT, speakerOf, threadFold, threadGlyph } from "../design/thread.ts";
import { Part } from "./Conversation.tsx";
import type { FullProject } from "./Project.tsx";
import { useSheetFocus } from "../components/useSheetFocus.ts";
import { ReceiptLine } from "../components/Receipt.tsx";
import type { Receipt } from "../design/receipt.ts";
import { useTalk, type Pending } from "../client/talk.tsx";
import { useArrivals, useChatScroll } from "../client/chatScroll.ts";
import { JumpToEnd } from "../components/JumpToEnd.tsx";
import { Clamp } from "../components/Clamp.tsx";
import { TOOL_WORDS } from "./Conversation.tsx";

/**
 * One thread, opened over the room: the whole phone as a sheet, the right
 * edge of a desk as a pane with ✕ and no title bar.
 *
 * Its head is one summary line (glyph, title, who it is with, age, ⌄). Then
 * the card still open in it, the first message, '⌃ N' over the middle, and the
 * newest five. Each speaker has a shape: the operator a solid bubble, the
 * coordinator its plate and no name line, a worker a dashed bubble under its
 * name, Arcadia a pill. The composer answers in this thread: the
 * coordinator's insignia, the field (empty, no placeholder) and the mic.
 * Thread marks are never drawn in here: everything here is this thread.
 */
export function ThreadView({
  project,
  people,
  thread: t,
  messages,
  cards,
  coordinator,
  receipts = null,
  onClose,
  now = Date.now()
}: {
  project: FullProject;
  people: Persona[];
  thread: ThreadSummary;
  /** This thread's messages, oldest first. */
  messages: ConversationMessage[];
  cards: Map<string, DecisionCard>;
  coordinator: PersonaId;
  /** What has happened to each of the operator's messages (design/receipt.ts), by id. */
  receipts?: Map<string, Receipt> | null;
  onClose: () => void;
  now?: number;
}) {
  const [earlier, setEarlier] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Focus the thread when it opens; give focus back when it closes.
  useSheetFocus(ref, t.key);
  // Opens at the newest line and stays there as lines arrive, unless the operator has scrolled up to read (client/chatScroll.ts).
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const { toEnd, stay } = useChatScroll(scroller, content, t.key);
  // Earlier lines open where the ⌃ N button was, reading down from it: the box keeps its place, with no pin to the end
  // and no scroll anchoring pushing them up out of view.
  const keptTop = useRef<number | null>(null);
  const showEarlier = useCallback(() => {
    keptTop.current = scroller.current?.scrollTop ?? null;
    stay();
    setEarlier(true);
  }, [stay]);
  useLayoutEffect(() => {
    const el = scroller.current;
    const keep = keptTop.current;
    if (!earlier || !el || keep === null) return;
    keptTop.current = null;
    const put = () => {
      el.scrollTop = keep;
    };
    put();
    // The press's button is gone, so the browser may move focus (and the box) a beat later: put it back once more.
    const frame = requestAnimationFrame(put);
    return () => cancelAnimationFrame(frame);
  }, [earlier]);
  useEffect(() => {
    setEarlier(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && closeRef.current();
    const onEarlier = showEarlier;
    window.addEventListener("keydown", onKey);
    window.addEventListener(EARLIER_EVENT, onEarlier);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(EARLIER_EVENT, onEarlier);
    };
  }, [t.key, showEarlier]);

  // The words just sent here, and the reply as it streams, drawn at once (client/talk.tsx), until the thread carries them.
  const turn = turnIn(useTalk().pending[project.slug], t);
  const ids = new Set(messages.map((m) => m.id));
  // Already in the thread: by its id once the host said so, or (a refresh can land first) by its words since it was sent.
  const stored = (m: ConversationMessage) =>
    turn?.said ? m.id === turn.said.id : m.from.kind === "operator" && m.parts.some((p) => p.kind === "text" && p.text === turn?.words) && (!turn?.sentAt || Date.parse(m.at) >= Date.parse(turn.sentAt) - 60_000);
  const showSaid = !!turn?.words && !messages.some(stored);
  const showReply = !!turn && !(turn.reply && ids.has(turn.reply.id));

  useArrivals(content, t.key, [turn?.said?.id, turn?.reply?.id]);
  // Sending here takes the operator to the end, wherever they were.
  const sent = turn?.sent;
  useEffect(() => {
    if (sent !== undefined) toEnd();
  }, [sent, toEnd]);

  // The question still open in it heads the thread, drawn once: not again where it was raised.
  const open = t.openCardId ? cards.get(t.openCardId) : undefined;
  const rest = open ? new Map([...cards].filter(([id]) => id !== open.id)) : cards;
  // Work handed in from another thread: its "Started from" line folds into the forwarded card, so it never takes a line (or the head) of its own.
  const forward = forwardedIn(messages, t, project);
  // The forwarded card heads the thread (only Arcadia's notes can stand before it), so it is never folded away.
  const headed = forward ? [...messages.filter((m) => m.id === forward.said), ...messages.filter((m) => m.id !== forward.said && m.id !== forward.pill)] : messages;
  const fold = threadFold(headed, earlier);
  const who: PersonaId = t.who ?? coordinator;
  const coordinatorName = nameOf(coordinator, people);
  const age = ageWords(t.lastAt, now);
  const glyph = threadGlyph(t);
  const line = (m: ConversationMessage): ReactNode => {
    if (forward?.said === m.id) return <ForwardedLine key={m.id} message={forward.words === undefined ? m : { ...m, parts: [{ kind: "text", text: forward.words }] }} from={forward.from} />;
    return <ThreadLine key={m.id} message={m} coordinator={coordinator} project={project} people={people} cards={rest} receipt={receipts?.get(m.id) ?? null} here={t.key} />;
  };

  return (
    <>
      <div className="scrim thread-scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet thread-sheet" role="dialog" aria-modal="true" aria-label={`${kindWord(t.about)}: ${withoutCode(t.title)}`} tabIndex={-1} ref={ref}>
        <div className="thread-head">
          <StatusGlyph status={glyph} size="md" label={STATUS_WORD[glyph]} />
          <h2 className="thread-head-title">{withoutCode(t.title)}</h2>
          <Insignia persona={who} size="xs" plate people={people} />
          {age && (
            <span className="thread-age t-small" aria-label={`${age} ago`}>
              {age}
            </span>
          )}
          {/* ⌄ folds the sheet away on a phone; ✕ closes the pane at a desk. One shows at a time. */}
          <button type="button" className="btn btn-quiet thread-down" onClick={onClose} aria-label="Back to the room">
            <DownGlyph />
          </button>
          <button type="button" className="btn btn-quiet thread-close" onClick={onClose} aria-label="Back to the room">
            <CloseGlyph />
          </button>
        </div>

        <div className="thread-scroll" ref={scroller}>
          <div className="stack" ref={content}>
          {open && <ThreadCard card={open} asker={(open.taskId ? project.tasks.find((x) => x.id === open.taskId)?.persona : undefined) ?? who} people={people} />}
          {(fold.first || turn) && (
            <ol className="tmsgs" role="list" aria-label="Messages">
              {fold.first && line(fold.first)}
              {fold.folded > 0 && (
                <li className="tmsg-fold">
                  <button type="button" className="btn btn-quiet thread-earlier" aria-expanded={false} onClick={showEarlier} aria-label={`Show ${fold.folded} earlier messages`}>
                    <UpGlyph />
                    <span>{fold.folded}</span>
                  </button>
                </li>
              )}
              {fold.rest.map(line)}
              {turn && showSaid && (
                <ThreadLine key="turn:said" message={turn.said ?? { id: "turn:said", project: project.slug, at: turnAt(turn), from: { kind: "operator" }, parts: [{ kind: "text", text: turn.words! }] }} coordinator={coordinator} project={project} people={people} cards={rest} here={t.key} />
              )}
              {turn && showReply && (turn.reply ? <ThreadLine key="turn:reply" message={turn.reply} coordinator={coordinator} project={project} people={people} cards={rest} /> : <ThreadStreaming key="turn:reply" turn={turn} persona={coordinator} people={people} />)}
            </ol>
          )}
          <div ref={end} className="thread-end" />
          </div>
          <JumpToEnd end={end} root={scroller} className="jump-end-thread" />
        </div>

        <div className="thread-composer" data-composer="thread" data-slug={project.slug}>
          <Insignia persona={coordinator} size="md" plate people={people} />
          <div className="grow">
            <AskBox slug={project.slug} about={t.about} name={coordinatorName} projectTitle={project.title} label={`Reply to ${coordinatorName} in ${withoutCode(t.title)}`} rows={1} draftKey={`thread:${project.slug}:${t.key}`} />
          </div>
          <VoiceButtons readAloud={false} />
        </div>
      </div>
    </>
  );
}

/** The turn in flight, when it was sent in this thread. */
export function turnIn(turn: Pending | undefined, t: Pick<ThreadSummary, "key">): Pending | undefined {
  if (!turn?.words) return undefined;
  const about = turn.said?.about ?? turn.about;
  const key = turn.said?.thread?.key ?? (about ? threadKey(about) : GENERAL_KEY);
  return key === t.key ? turn : undefined;
}

/** When the words in flight were said: the host's time once it has them, else now. */
const turnAt = (turn: Pending) => turn.said?.at ?? new Date().toISOString();

/**
 * Work handed into a task's thread: the operator's words that started it,
 * moved here from the thread they were said in (server/coordinator.ts
 * moveInto). Drawn as one forwarded card, as Claude Projects draws a message
 * forwarded from the project chat: the words, quoted, and where they came
 * from under them. The "Started from" line it replaces is folded into the card.
 *
 * The words are the task's first message from the operator, when it holds
 * the words the task was asked for with (task.ask, quoted verbatim). Where they came from is the
 * "Started from" line just before them, or General when there is none (a
 * turn in General leaves no line).
 *
 * A turn that started several tasks leaves its words where they were said;
 * each task's thread opens with its "Started from" line, drawn as the card
 * with the task's ask as the words (`words`; `said` is then the line itself).
 */
export function forwardedIn(messages: ConversationMessage[], t: Pick<ThreadSummary, "about">, project: Pick<FullProject, "tasks" | "slug">): { said: string; pill: string | null; from: string; words?: string } | null {
  if (t.about.kind !== "task") return null;
  const taskId = t.about.id;
  const task = project.tasks.find((x) => x.id === taskId);
  if (!task?.ask) return null;
  const textOf = (m: ConversationMessage) => m.parts.find((p) => p.kind === "text")?.text ?? "";
  // One of several threads a turn handed out (server/coordinator.ts fanOut): the words stayed where they were said, and the thread's "Started from" line, ahead of anyone speaking, stands for them.
  const handedOut = () => {
    const j = messages.findIndex((m) => m.from.kind !== "system" || STARTED_FROM.test(textOf(m)));
    const pill = j >= 0 && messages[j].from.kind === "system" ? messages[j] : null;
    return pill ? { said: pill.id, pill: pill.id, from: textOf(pill).replace(STARTED_FROM, ""), words: task.ask } : null;
  };
  const i = messages.findIndex((m) => m.from.kind === "operator");
  if (i < 0 || messages.slice(0, i).some((m) => m.from.kind !== "system")) return handedOut();
  // The task's ask is a verbatim quote of the words that asked for it: words typed here later are not forwarded.
  const said = squash(messages[i].parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" "));
  if (!said.includes(squash(task.ask))) return handedOut();
  const pill = [...messages.slice(0, i)].reverse().find((m) => STARTED_FROM.test(textOf(m))) ?? null;
  const from = pill ? textOf(pill).replace(STARTED_FROM, "") : `[General](#/p/${project.slug}/thread/${encodeURIComponent(GENERAL_KEY)})`;
  return { said: messages[i].id, pill: pill?.id ?? null, from };
}

const STARTED_FROM = /^Started from /;
const squash = (words: string) => words.toLowerCase().replace(/\s+/g, " ").trim();

/** The forwarded card: who said it, the words quoted (folded past four lines), and where they came from. */
function ForwardedLine({ message, from }: { message: ConversationMessage; from: string }) {
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n");
  return (
    <li className="tmsg" data-speaker="forwarded" data-id={message.id}>
      <figure className="tmsg-forward">
        <blockquote className="tmsg-forward-card">
          <span className="tmsg-forward-who t-small">You</span>
          <Clamp lines={4}>
            <p className="bubble-plain tmsg-forward-words">{text}</p>
          </Clamp>
          <PictureStrip pictures={picturesOf(message.parts)} />
        </blockquote>
        <figcaption className="tmsg-forward-from t-small">
          <span>Forwarded from {inline(from)}</span>
          <svg className="tmsg-forward-curve" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 14 C9 14 13 10 13 2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </figcaption>
      </figure>
    </li>
  );
}

/** The coordinator's reply while it is being written, drawn like its finished reply. */
function ThreadStreaming({ turn, persona, people }: { turn: Pending; persona: PersonaId; people: Persona[] }) {
  const doing = turn.tool ? (TOOL_WORDS[turn.tool] ?? "Working") : turn.text ? null : "Thinking";
  return (
    <li className="tmsg" data-speaker="coordinator" data-id="turn:reply" aria-busy="true">
      <Insignia persona={persona} size="lg" plate people={people} />
      <div className="stack-tight tmsg-body">
        {turn.text && (
          <div className="tmsg-bubble" data-streaming="true">
            <Markdown text={turn.text} compact />
          </div>
        )}
        {doing && (
          <span className="t-label tmsg-doing">
            <StatusGlyph status="working" size="md" />
            {doing}
          </span>
        )}
      </div>
    </li>
  );
}

const nameOf = (id: PersonaId, people: Persona[]) => people.find((p) => p.id === id)?.name ?? id[0].toUpperCase() + id.slice(1);

/** One message in its thread, drawn by who said it (design/thread.ts speakerOf). */
export function ThreadLine({
  message,
  coordinator,
  project,
  people,
  cards,
  receipt = null,
  here = null
}: {
  message: ConversationMessage;
  coordinator: PersonaId;
  project: FullProject;
  people: Persona[];
  cards: Map<string, DecisionCard>;
  receipt?: Receipt | null;
  /** The thread it is drawn in: an "About" chip naming this same thread says nothing here. */
  here?: string | null;
}) {
  const speaker = speakerOf(message, coordinator);
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : []));
  const parts = message.parts.filter((p) => p.kind !== "text" && p.kind !== "picture" && !(p.kind === "about" && here !== null && threadKey(p.about) === here && !(p.about.kind === "step" && p.about.at !== undefined)));
  const at = new Date(message.at);
  const time = (
    <time className="t-label tmsg-time" dateTime={message.at} title={at.toLocaleString()}>
      {at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
    </time>
  );
  const extras = (
    <>
      <PictureStrip pictures={picturesOf(message.parts)} />
      {parts.map((part, i) => (
        <Part key={i} part={part} project={project} cards={cards} people={people} anchor={false} />
      ))}
    </>
  );

  if (speaker.kind === "arcadia") {
    return (
      <li className="tmsg" data-speaker="arcadia" data-id={message.id}>
        {text.length > 0 && (
          <p className="tmsg-pill t-small">
            <span className="sr-only">Arcadia: </span>
            {/* Inline marks only: the links a note names (the thread it came from, the one it moved to). */}
            {inline(text.join(" "))}
          </p>
        )}
        {extras}
      </li>
    );
  }
  const bubble = text.length > 0 && (
    <div className="tmsg-bubble">
      {speaker.kind === "operator" && <span className="sr-only">You: </span>}
      {text.map((words, i) =>
        speaker.kind === "operator" ? (
          <p key={i} className="bubble-plain">
            {words}
          </p>
        ) : (
          <Markdown key={i} text={words} compact />
        )
      )}
    </div>
  );
  if (speaker.kind === "operator") {
    return (
      <li className="tmsg" data-speaker="operator" data-id={message.id}>
        <div className="stack-tight tmsg-body">
          {bubble}
          {extras}
          {time}
          {receipt && <ReceiptLine receipt={receipt} people={people} coordinator={coordinator} className="tmsg-receipt" />}
        </div>
      </li>
    );
  }
  return (
    <li className="tmsg" data-speaker={speaker.kind} data-id={message.id}>
      {speaker.kind === "coordinator" ? <Insignia persona={speaker.persona} size="lg" plate people={people} /> : <Insignia persona={speaker.persona} size="lg" people={people} />}
      <div className="stack-tight tmsg-body">
        {speaker.kind === "worker" && <span className="tmsg-name t-small">{nameOf(speaker.persona, people)}</span>}
        {bubble}
        {extras}
        {time}
      </div>
    </li>
  );
}

/** ⌄ : fold the sheet back into the room. */
function DownGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 6 L8 10.5 L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** ⌃ : the earlier messages. */
function UpGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 10 L8 5.5 L12.5 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
