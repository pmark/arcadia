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
import { setUi } from "../client/ui.ts";
import { sameItem } from "../client/ask.ts";
import { TOOL_WORDS } from "../views/Conversation.tsx";
import { AskBox } from "./AskBox.tsx";
import { PictureStrip, picturesOf } from "./AskParts.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { BubbleWords } from "./Companion.tsx";
import { Markdown, plainText } from "./Markdown.tsx";
import { CloseGlyph } from "./VoiceDock.tsx";
import { SetUpProject } from "./SetUpProject.tsx";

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
        <button type="button" className="btn btn-quiet ask-close" onClick={() => setOpen(false)} aria-expanded="true" aria-label="Close" title="Close the ask box">
          <CloseGlyph />
        </button>
      </div>
      {registered ? (
        <>
          <Earlier slug={slug} about={about} since={since} people={people} />
          <Exchange slug={slug} since={since} onSaid={(at) => setSince((s) => (!s || at < s ? at : s))} people={people} />
          <AskBox slug={slug} about={about} aboutLabel={label} name={name} projectTitle={projectTitle} placeholder="What's wrong?" field={field} rows={1} />
          <a className="t-small" href={href({ name: "project", slug, tab: "map", sheet: null })} onClick={() => {
              setUi({ arrival: { slug, about, label, back: window.location.hash || "#/" } });
              window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }));
            }}>
            Open the conversation
          </a>
        </>
      ) : (
        <SetUpProject slug={slug} title={projectTitle} />
      )}
    </section>
  );
}

/** The last ask about this item from before the box opened, with what came back: one line each until More. */
export function lastExchangeAbout(messages: ConversationMessage[], about: About, before: string | null): ConversationMessage[] {
  const upto = before ? messages.filter((m) => m.at < before) : messages;
  let i = upto.length - 1;
  while (i >= 0 && !(upto[i].from.kind === "operator" && upto[i].parts.some((p) => p.kind === "about" && sameItem(p.about, about)))) i--;
  if (i < 0) return [];
  const replies: ConversationMessage[] = [];
  // Only the answer to it: the coordinator's next words, before anything else is said, within half an hour.
  const by = Date.parse(upto[i].at) + 30 * 60_000;
  for (const m of upto.slice(i + 1)) {
    if (m.from.kind !== "persona" || Date.parse(m.at) > by) break;
    replies.push(m);
    if (replies.length === 2) break;
  }
  return [upto[i], ...replies];
}

function Earlier({ slug, about, since, people }: { slug: string; about: About; since: string | null; people: Persona[] }) {
  // Further back than the live exchange: last night's ask about this step is often a hundred messages ago.
  const thread = useRead(`conversation-history:${slug}`, (s) => s.conversation(slug, { limit: 300 }));
  const [open, setOpen] = useState(false);
  const shown = lastExchangeAbout(thread.data ?? [], about, since);
  if (!shown.length) return null;
  const when = new Date(shown[0].at);
  const day = when.toDateString() === new Date().toDateString() ? when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : when.toLocaleDateString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  return (
    <section className="ask-earlier stack" aria-label="Asked before">
      <div className="spread">
        <span className="t-label">Before · {day}</span>
        <button type="button" className="btn btn-quiet btn-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      </div>
      {open ? (
        <ol className="companion-thread">
          {shown.map((m) => (
            <Line key={m.id} message={m} people={people} />
          ))}
        </ol>
      ) : (
        <ul className="ask-earlier-lines">
          {shown.map((m) => {
            const pics = picturesOf(m.parts).length;
            const words = plainText(m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" "));
            return (
              <li key={m.id} className="row-tight">
                <span className="ask-earlier-who">{whoSaid(m, people)}</span>
                <span className="ask-earlier-text">{words || (pics ? "A picture" : "")}</span>
                {pics > 0 && (
                  <span className="ask-earlier-pics" title={`${pics} picture${pics === 1 ? "" : "s"}`}>
                    <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="1.5" y="3" width="13" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                      <circle cx="5.5" cy="6.5" r="1.3" fill="currentColor" />
                    </svg>
                    <span className="sr-only">, with {pics} picture{pics === 1 ? "" : "s"}</span>
                    {pics > 1 && <span aria-hidden="true">{pics}</span>}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const whoSaid = (m: ConversationMessage, people: Persona[]) => {
  const from = m.from;
  return from.kind === "persona" ? (people.find((p) => p.id === from.persona)?.name ?? from.persona) : from.kind === "operator" ? "You" : "Arcadia";
};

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
    // Not a live region: the reply streams in word by word, and only the finished
    // reply is announced, once, by the app's announcer (client/announcer.tsx).
    <ol className="companion-thread" aria-label="This exchange">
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
  const who = whoSaid(message, people);
  return (
    <li className="companion-line" data-from={from.kind}>
      <span className="sr-only">{who}: </span>
      <BubbleWords message={message} />
      <PictureStrip pictures={picturesOf(message.parts)} size="sm" />
    </li>
  );
}
