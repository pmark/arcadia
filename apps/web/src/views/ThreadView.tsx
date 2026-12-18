import { useEffect, useRef, useState } from "react";
import type { ConversationMessage, DecisionCard, Persona, PersonaId } from "../contract/operator.ts";
import type { ThreadSummary } from "../contract/threads.ts";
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
  useEffect(() => {
    setEarlier(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && closeRef.current();
    const onEarlier = () => setEarlier(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(EARLIER_EVENT, onEarlier);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(EARLIER_EVENT, onEarlier);
    };
  }, [t.key]);

  // The question still open in it heads the thread, drawn once: not again where it was raised.
  const open = t.openCardId ? cards.get(t.openCardId) : undefined;
  const rest = open ? new Map([...cards].filter(([id]) => id !== open.id)) : cards;
  const fold = threadFold(messages, earlier);
  const who: PersonaId = t.who ?? coordinator;
  const coordinatorName = nameOf(coordinator, people);
  const age = ageWords(t.lastAt, now);
  const glyph = threadGlyph(t);
  const line = (m: ConversationMessage) => <ThreadLine key={m.id} message={m} coordinator={coordinator} project={project} people={people} cards={rest} receipt={receipts?.get(m.id) ?? null} />;

  return (
    <>
      <div className="scrim thread-scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet thread-sheet" role="dialog" aria-modal="true" aria-label={`${kindWord(t.about)}: ${t.title}`} tabIndex={-1} ref={ref}>
        <div className="thread-head">
          <StatusGlyph status={glyph} size="md" label={STATUS_WORD[glyph]} />
          <h2 className="thread-head-title">{t.title}</h2>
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

        <div className="thread-scroll stack">
          {open && <ThreadCard card={open} asker={(open.taskId ? project.tasks.find((x) => x.id === open.taskId)?.persona : undefined) ?? who} people={people} />}
          {fold.first && (
            <ol className="tmsgs" role="list" aria-label="Messages">
              {line(fold.first)}
              {fold.folded > 0 && (
                <li className="tmsg-fold">
                  <button type="button" className="btn btn-quiet thread-earlier" aria-expanded={false} onClick={() => setEarlier(true)} aria-label={`Show ${fold.folded} earlier messages`}>
                    <UpGlyph />
                    <span>{fold.folded}</span>
                  </button>
                </li>
              )}
              {fold.rest.map(line)}
            </ol>
          )}
        </div>

        <div className="thread-composer" data-composer="thread" data-slug={project.slug}>
          <Insignia persona={coordinator} size="md" plate people={people} />
          <div className="grow">
            <AskBox slug={project.slug} about={t.about} name={coordinatorName} projectTitle={project.title} label={`Reply to ${coordinatorName} in ${t.title}`} rows={1} draftKey={`thread:${project.slug}:${t.key}`} />
          </div>
          <VoiceButtons readAloud={false} />
        </div>
      </div>
    </>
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
  receipt = null
}: {
  message: ConversationMessage;
  coordinator: PersonaId;
  project: FullProject;
  people: Persona[];
  cards: Map<string, DecisionCard>;
  receipt?: Receipt | null;
}) {
  const speaker = speakerOf(message, coordinator);
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : []));
  const parts = message.parts.filter((p) => p.kind !== "text" && p.kind !== "picture");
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
      <li className="tmsg" data-speaker="arcadia">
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
      <li className="tmsg" data-speaker="operator">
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
    <li className="tmsg" data-speaker={speaker.kind}>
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
