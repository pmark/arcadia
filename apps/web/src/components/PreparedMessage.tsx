import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BoardStep, StepMessage, StepPatch } from "../contract/operator.ts";
import { keepDraft, keptDraft, keptDraftsStartingWith } from "../client/keptWords.ts";
import { checkBackDays, DEFAULT_CHECK_BACK, editsKey, messageDraftKey, notSentPatch, sentPatch, waitingWords } from "../design/preparedMessage.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

type Mark = (patch: StepPatch) => void;

const canShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function";
const messageTextStyle = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

function savedEdit(key: string): string | null | undefined {
  try {
    const value: unknown = JSON.parse(keptDraft(key));
    if (value === null || typeof value === "string") return value;
  } catch {
    // No saved choice in the current format.
  }
}

/**
 * A message written for the operator: read it, change it, then hand it to the
 * phone's share sheet, or copy it where there is none. Edits stay on this
 * device. Nothing here sends anything, and only "I sent it" moves the step.
 */
export function PreparedMessage({ code, index, message, busy, onMark }: { code: string; index: number; message: StepMessage; busy: boolean; onMark: Mark }) {
  const key = messageDraftKey(code, index);
  const [earlierEdits] = useState(() => [...new Set(keptDraftsStartingWith(`${key}:`))]);
  const [edit, setEdit] = useState<string | null>(() => {
    const saved = savedEdit(key);
    if (saved !== undefined) return saved;
    return keptDraft(editsKey(code, index, message)) || earlierEdits[0] || null;
  });
  const text = edit ?? message.body;
  const otherEdits = earlierEdits.filter((earlier) => earlier !== text);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const already = useRef<HTMLButtonElement>(null);
  // "Not yet" goes away with its question: focus returns to the button that asks it.
  const notYet = () => {
    setAsking(false);
    requestAnimationFrame(() => already.current?.focus());
  };
  const share = canShare();
  const id = `message-${code}-${index}`;

  // The whole message shows, however long: no scrolling inside the field.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);

  const change = (next: string) => {
    const draft = next === message.body ? null : next;
    setEdit(draft);
    // null records an explicit undo. An empty string is still an edit.
    keepDraft(key, JSON.stringify(draft));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied. Paste it into your message.");
    } catch {
      field.current?.focus();
      field.current?.select();
      setSaid("Selected. Copy it, then paste it into your message.");
    }
    setAsking(true);
  };
  const shareIt = async () => {
    setSaid("");
    try {
      await navigator.share({ text });
      setAsking(true);
    } catch (error) {
      // Closing the share sheet is a change of mind, not a send.
      if ((error as { name?: string } | null)?.name === "AbortError") return;
      await copy();
    }
  };
  const ready = text.trim().length > 0;
  return (
    <div className="prepared-message stack">
      <label className="t-label" htmlFor={id}>
        Message to {message.to}
      </label>
      <textarea id={id} ref={field} rows={3} value={text} onChange={(e) => change(e.target.value)} />
      {text !== message.body && (
        <details className="record">
          <summary>See Arcadia’s prepared message</summary>
          <p style={messageTextStyle}>{message.body}</p>
        </details>
      )}
      {otherEdits.length > 0 && (
        <details className="record">
          <summary>Earlier edits saved on this device</summary>
          {otherEdits.map((earlier) => <p key={earlier} style={messageTextStyle}>{earlier}</p>)}
        </details>
      )}
      <div className="row">
        <button type="button" className={`btn grow ${asking ? "" : "btn-primary"}`} disabled={!ready || busy} onClick={() => void (share ? shareIt() : copy())}>
          {share ? "Share" : "Copy"}
        </button>
        {share && (
          <button type="button" className="btn" disabled={!ready || busy} onClick={() => void copy()}>
            Copy
          </button>
        )}
        {text !== message.body && (
          <button type="button" className="btn btn-quiet" onClick={() => change(message.body)}>
            Undo my edits
          </button>
        )}
      </div>
      <p className="t-small" role="status" style={{ margin: 0 }}>
        {said}
      </p>
      {asking ? (
        <SentQuestion who={message.to} busy={busy} onCancel={notYet} onSent={(on) => onMark(sentPatch(index, on))} />
      ) : (
        <div className="row">
          <button type="button" ref={already} className="btn btn-quiet" disabled={busy} onClick={() => setAsking(true)}>
            I already sent it
          </button>
        </div>
      )}
    </div>
  );
}

/** The one question after sharing: did it go, and when should Arcadia check back? A day is already chosen. */
export function SentQuestion({ who, busy, again = false, onSent, onCancel }: { who: string; busy: boolean; again?: boolean; onSent: (on: Date) => void; onCancel: () => void }) {
  const [days] = useState(() => checkBackDays(new Date()));
  const [picked, setPicked] = useState(days[DEFAULT_CHECK_BACK]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: some browsers return a promise here, and an effect may only return its cleanup.
    // The question takes focus, so a screen reader hears it and the keyboard starts there.
    box.current?.focus({ preventScroll: true });
    void box.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div className="stack" ref={box} role="group" tabIndex={-1} aria-label={again ? `Wait longer for ${who}` : `Did you send it to ${who}?`}>
      <strong>{again ? `Wait longer for ${who}?` : `Did you send it to ${who}?`}</strong>
      <div className="park-kind" role="radiogroup" aria-label="When should Arcadia check back?">
        <span className="t-small">Check back for a reply</span>
        <span className="park-chips">
          {days.map((day) => (
            <button key={day.key} type="button" role="radio" aria-checked={day.key === picked.key} className="park-chip" onClick={() => setPicked(day)}>
              {day.label}
            </button>
          ))}
        </span>
      </div>
      <div className="row">
        <button type="button" className="btn btn-primary grow" disabled={busy} onClick={() => onSent(picked.on)}>
          {again ? "Keep waiting" : "Yes, I sent it"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          {again ? "Cancel" : "Not yet"}
        </button>
      </div>
    </div>
  );
}

/** The end of the operator's part: who it waits for, until when, and that nothing more is needed on it. */
export function WaitingForReply({ step, busy, error, onMark, onClose }: { step: BoardStep; busy: boolean; error: Error | null; onMark: Mark; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The pressed button went away with the question: the reader lands on what it did.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const parked = step.parked!;
  const { who, part } = parked.waitingOn!;
  return (
    <section className="stack" aria-labelledby="step-title">
      <h2 id="step-title" className="t-title" tabIndex={-1} ref={heading}>
        {step.title}
      </h2>
      <div role="status" className="stack">
        <span className="row-tight">
          <StatusGlyph status="done" size="lg" label="Done" />
          <strong>Sent to {who}</strong>
        </span>
        <p style={{ margin: 0 }}>{waitingWords(who, parked.wake.kind === "date" ? parked.wake.on : parked.at)}</p>
      </div>
      <button type="button" className="btn btn-primary btn-large" onClick={onClose}>
        Done for now
      </button>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn btn-wrap" disabled={busy} onClick={() => onMark({ park: null })}>
          {who} replied
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => onMark(notSentPatch(part))}>
          I didn't send it
        </button>
      </div>
      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}
    </section>
  );
}
