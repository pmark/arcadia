/**
 * "Ask about this" inside a sheet (a Focus Board step, a task): a button
 * that opens an ask box right there, so the item stays in view, already
 * scoped to it. The question goes to the item's Project coordinator with
 * the item's context (server/about.ts) and any pictures; the exchange shows
 * below the box as it streams. The companion can't be used here: a sheet is
 * modal, and the companion stays hidden behind it.
 *
 * Voice: "ask about this" opens it (the `arcadia:ask` event).
 */
import { useEffect, useRef, useState } from "react";
import type { About, ConversationMessage, Persona } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { useTurn } from "../client/talk.tsx";
import { href } from "../client/router.ts";
import { TOOL_WORDS } from "../views/Conversation.tsx";
import { AskBox } from "./AskBox.tsx";
import { PictureStrip, picturesOf } from "./AskParts.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { BubbleWords } from "./Companion.tsx";
import { Markdown } from "./Markdown.tsx";

export function InlineAsk({ slug, projectTitle, registered, about, label, name, people }: { slug: string; projectTitle: string; registered: boolean; about: About; label: string; name: string; people: Persona[] }) {
  const [open, setOpen] = useState(false);
  const [since, setSince] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setOpen(true);
      window.setTimeout(() => field.current?.focus(), 0);
    };
    window.addEventListener("arcadia:ask", on);
    return () => window.removeEventListener("arcadia:ask", on);
  }, []);
  useEffect(() => {
    if (open) {
      setSince((s) => s ?? new Date().toISOString());
      field.current?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <button type="button" className="btn ask-open" onClick={() => setOpen(true)} aria-expanded="false">
        <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 3.5 H13.5 V10.5 H7 L4 13 V10.5 H2.5 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
        Ask about this
      </button>
    );
  }
  return (
    <section className="ask-inline panel-sunken stack" aria-label={`Ask ${name} about ${label}`}>
      <div className="spread">
        <span className="t-label">Ask {name} · {projectTitle}</span>
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)} aria-expanded="true">
          Close
        </button>
      </div>
      {registered ? (
        <>
          <Exchange slug={slug} since={since} onSaid={(at) => setSince((s) => (!s || at < s ? at : s))} people={people} />
          <AskBox slug={slug} about={about} aboutLabel={label} name={name} projectTitle={projectTitle} placeholder="What's wrong? Paste a screenshot if it helps…" field={field} rows={3} />
          <a className="t-small" href={href({ name: "project", slug, tab: "map", sheet: null })} onClick={() => window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }))}>
            Open the whole conversation in {projectTitle}
          </a>
        </>
      ) : (
        <p className="t-small" style={{ margin: 0 }}>
          {projectTitle} isn't registered with the loop yet, so it has no coordinator to ask. Register it on the Mac first.
        </p>
      )}
    </section>
  );
}

/** What was said here since the box opened, and the reply as it streams. */
function Exchange({ slug, since, onSaid, people }: { slug: string; since: string | null; onSaid: (at: string) => void; people: Persona[] }) {
  const thread = useRead(`conversation:${slug}`, (s) => s.conversation(slug, { limit: 30 }));
  const turn = useTurn(slug, thread.data);
  // The host's clock decides what was said here: a phone running ahead mustn't hide its own message.
  const saidAt = turn?.said?.at;
  useEffect(() => {
    if (saidAt) onSaid(saidAt);
  }, [saidAt, onSaid]);
  const shown = (thread.data ?? []).filter((m) => since && m.at >= since && m.id !== turn?.said?.id && m.id !== turn?.reply?.id);
  if (!shown.length && !turn) return null;
  return (
    <ol className="companion-thread" aria-label="This exchange" aria-live="polite">
      {shown.map((m) => (
        <Line key={m.id} message={m} people={people} />
      ))}
      {turn?.said && <Line message={turn.said} people={people} />}
      {turn?.reply && <Line message={turn.reply} people={people} />}
      {turn && !turn.reply && (
        <li className="companion-line" data-from="persona" aria-busy="true">
          {turn.text && (
            <div className="companion-bubble">
              <Markdown text={turn.text} compact />
            </div>
          )}
          {!turn.text || turn.tool ? (
            <span className="t-label row-tight">
              <StatusGlyph status="working" size="sm" />
              {turn.tool ? (TOOL_WORDS[turn.tool] ?? "Working") : "Thinking"}
            </span>
          ) : null}
        </li>
      )}
    </ol>
  );
}

function Line({ message, people }: { message: ConversationMessage; people: Persona[] }) {
  const from = message.from;
  const who = from.kind === "persona" ? (people.find((p) => p.id === from.persona)?.name ?? from.persona) : from.kind === "operator" ? "You" : "Arcadia";
  return (
    <li className="companion-line" data-from={from.kind}>
      <span className="sr-only">{who}: </span>
      <BubbleWords message={message} />
      <PictureStrip pictures={picturesOf(message.parts)} size="sm" />
    </li>
  );
}
