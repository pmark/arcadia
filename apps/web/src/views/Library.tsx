/**
 * A Project's Library (docs/design/library/README.md): every output its
 * messages delivered, newest first, grouped by day. Each row is the same row
 * as in a reply's Outputs part: kind glyph, name, who and when. Tapping one
 * opens its preview sheet. It reads the workspace asset store only
 * (GET /projects/<slug>/library), never git; it informs and asks nothing.
 */
import { useEffect, useRef, useState } from "react";
import type { Persona } from "../contract/operator.ts";
import { OUTPUT_KIND_WORD, markdownAsset, type LibraryItem } from "../contract/outputs.ts";
import { Markdown } from "../components/Markdown.tsx";
import { useLibrary } from "../client/library.ts";
import { Insignia } from "../components/Insignia.tsx";
import { OutputGlyph, outputHref, outputLabel } from "../components/Outputs.tsx";
import { Reading, Failed } from "../components/Reading.tsx";
import { PlacesSection } from "../components/Places.tsx";
import { NewTabLink } from "../components/NewTabLink.tsx";
import type { FullProject } from "./Project.tsx";

const dayKey = (d: Date) => d.toDateString();

/** "Today", "Yesterday", then the weekday and date, in the operator's own time zone. */
export function dayWord(at: string, now = new Date()): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "Undated";
  if (dayKey(d) === dayKey(now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(yesterday)) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** The list cut into days, keeping its order (newest first). */
export function byDay(items: readonly LibraryItem[], now = new Date()): { day: string; items: LibraryItem[] }[] {
  const groups: { day: string; items: LibraryItem[] }[] = [];
  for (const item of items) {
    const day = dayWord(item.at, now);
    const last = groups.at(-1);
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

const clock = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
};

const whoName = (people: Persona[], id: string) => people.find((p) => p.id === id)?.name ?? id[0].toUpperCase() + id.slice(1);

export function LibraryList({ slug, people, project }: { slug: string; people: Persona[]; project?: FullProject }) {
  const { view, state } = useLibrary(slug);
  const [open, setOpen] = useState<number | null>(null);
  // Where it runs (docs/design/library/where-it-runs.md) comes from the project's settings, so it shows whatever the Library store says.
  const places = project ? <PlacesSection project={project} /> : null;
  let body;
  if (state === "reading") body = <Reading what="the library" />;
  else if (state === "error") body = <Failed error={new Error("The Library couldn't be read. Try again in a moment.")} />;
  else if (state === "off" || !view) body = <p className="t-small library-empty">The Library is off on this host: it has no workspace asset store.</p>;
  else body = <LibraryBody slug={slug} people={people} items={view.items} open={open} onOpen={setOpen} />;
  return places ? (
    <div className="stack">
      {places}
      {body}
    </div>
  ) : (
    body
  );
}

/** The list and, when a row is open, its preview. Pure of reads so it can be drawn from any list. */
export function LibraryBody({ slug, people, items, open, onOpen, now = new Date() }: { slug: string; people: Persona[]; items: LibraryItem[]; open: number | null; onOpen: (index: number | null) => void; now?: Date }) {
  const index = new Map(items.map((item, i) => [item.id, i]));
  return (
    <section className="library stack" aria-labelledby="library-title">
      <h2 id="library-title" className="t-heading library-title">
        Library
      </h2>
      {items.length === 0 ? (
        <p className="t-small library-empty">Nothing made yet. Pictures, pull requests, designs and reports appear here as the crew finishes work.</p>
      ) : (
        byDay(items, now).map((group) => (
          <section key={group.day} className="library-day" aria-label={group.day}>
            <h3 className="t-label library-day-title">{group.day}</h3>
            <ul className="library-list">
              {group.items.map((item) => (
                <li key={item.id}>
                  <LibraryRow item={item} people={people} now={now} onOpen={() => onOpen(index.get(item.id) ?? null)} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {open !== null && items[open] && <OutputSheet slug={slug} people={people} items={items} index={open} onMove={onOpen} onClose={() => onOpen(null)} now={now} />}
    </section>
  );
}

export function LibraryRow({ item, people, now, onOpen }: { item: LibraryItem; people: Persona[]; now: Date; onOpen: () => void }) {
  return (
    <button type="button" className="library-row" data-output={item.id} aria-label={`${outputLabel(item, people, now)}. Opens a preview.`} onClick={onOpen}>
      <span className="output-tile" aria-hidden="true">
        <OutputGlyph kind={item.kind} />
      </span>
      <span className="library-row-text" aria-hidden="true">
        <span className="library-row-top">
          <span className="output-name">{item.title}</span>
          <span className="t-small library-when">{clock(item.at)}</span>
        </span>
        <span className="t-small library-who">
          <Insignia persona={item.by} size="sm" people={people} />
          {whoName(people, item.by)} · {OUTPUT_KIND_WORD[item.kind]}
        </span>
      </span>
    </button>
  );
}

/**
 * The preview: a dialog over the Project. Escape or ✕ closes it and gives
 * focus back to the row that opened it; ‹ › and the arrow keys walk the list.
 */
export function OutputSheet({ slug, people, items, index, onMove, onClose, now = new Date() }: { slug: string; people: Persona[]; items: LibraryItem[]; index: number; onMove: (index: number) => void; onClose: () => void; now?: Date }) {
  const item = items[index];
  const ref = useRef<HTMLDivElement>(null);
  const keys = useRef({ index, count: items.length, onMove, onClose });
  keys.current = { index, count: items.length, onMove, onClose };
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("h2")?.focus();
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (e.key === "Escape") k.onClose();
      else if (e.key === "ArrowLeft" && k.index > 0) k.onMove(k.index - 1);
      else if (e.key === "ArrowRight" && k.index < k.count - 1) k.onMove(k.index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, []);
  if (!item) return null;
  const to = outputHref(slug, item);
  const kind = OUTPUT_KIND_WORD[item.kind];
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet stack-group output-sheet" role="dialog" aria-modal="true" aria-label={`${item.title}, ${kind.toLowerCase()}`} ref={ref}>
        <div className="spread">
          <span className="row-tight">
            <span className="output-tile" aria-hidden="true">
              <OutputGlyph kind={item.kind} />
            </span>
            <h2 className="t-heading output-sheet-title" tabIndex={-1}>
              {item.title}
            </h2>
          </span>
          <button type="button" className="btn btn-quiet" onClick={onClose} aria-label="Close the preview">
            <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <Preview item={item} to={to} />
        <dl className="output-facts">
          <dt>Kind</dt>
          <dd>{kind}</dd>
          <dt>Who</dt>
          <dd className="row-tight">
            <Insignia persona={item.by} size="sm" people={people} />
            {people.find((p) => p.id === item.by) ? `${whoName(people, item.by)}, ${people.find((p) => p.id === item.by)!.title}` : whoName(people, item.by)}
          </dd>
          <dt>When</dt>
          <dd>
            {dayWord(item.at, now)}
            {clock(item.at) && `, ${clock(item.at)}`}
          </dd>
          {item.asset && (
            <>
              <dt>File</dt>
              <dd className="t-mono">asset:{slug}/{item.asset}</dd>
            </>
          )}
        </dl>
        <div className="spread output-sheet-foot">
          <span className="row-tight">
            <button type="button" className="btn" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label="Previous output">
              ‹
            </button>
            <span className="t-small" aria-live="polite">
              {`${index + 1} of ${items.length}`}
            </span>
            <button type="button" className="btn" disabled={index === items.length - 1} onClick={() => onMove(index + 1)} aria-label="Next output">
              ›
            </button>
          </span>
          {to && (
            <NewTabLink className="btn" href={to} noReferrer>
              {item.kind === "pr" ? "Open on GitHub" : item.kind === "picture" ? "Full size" : "Open"}
            </NewTabLink>
          )}
        </div>
      </div>
    </>
  );
}

/** What the sheet shows of the thing itself, by kind. */
function Preview({ item, to }: { item: LibraryItem; to: string | null }) {
  if (item.asset && !to) return <p className="t-small output-preview-none">This file isn't shown in the app yet. It is kept in the workspace asset store.</p>;
  if (item.kind === "picture" && to) return <PicturePreview src={to} title={item.title} />;
  if (markdownAsset(item.asset) && to) return <MarkdownPreview src={to} />;
  if (item.kind === "recording" && to)
    return /\.(mp3|m4a|wav|flac|ogg)$/i.test(item.asset ?? "") ? (
      <audio className="output-preview" src={to} controls preload="metadata" aria-label={item.title} />
    ) : (
      <video className="output-preview" src={to} controls preload="metadata" aria-label={item.title} />
    );
  if (item.kind === "pr") return <p className="output-preview-none">A pull request{item.task ? ` from task ${item.task}` : ""}. It opens on GitHub.</p>;
  return <p className="t-small output-preview-none">{to ? "It opens in a new tab." : "It has no link to open."}</p>;
}

/** A report or design: its Markdown, read as text and drawn by the app's own renderer (never as HTML). */
export function MarkdownPreview({ src }: { src: string }) {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<"reading" | "gone" | "ready">("reading");
  useEffect(() => {
    let live = true;
    setState("reading");
    fetch(src)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(String(res.status)))))
      .then((body) => {
        if (!live) return;
        setText(body.length > MARKDOWN_PREVIEW_MAX ? `${body.slice(0, MARKDOWN_PREVIEW_MAX)}\n\n…` : body);
        setState("ready");
      })
      .catch(() => live && setState("gone"));
    return () => {
      live = false;
    };
  }, [src]);
  if (state === "gone") return <p className="t-small output-preview-none">The file is no longer in the workspace.</p>;
  if (state === "reading" || text === null) return <p className="t-small output-preview-none">Reading…</p>;
  return (
    <div className="output-preview output-markdown">
      <Markdown text={text} />
    </div>
  );
}

/** A preview shows this many characters of a long report; "Open" shows all of it. */
export const MARKDOWN_PREVIEW_MAX = 40_000;

function PicturePreview({ src, title }: { src: string; title: string }) {
  const [gone, setGone] = useState(false);
  if (gone) return <p className="t-small output-preview-none">The file is no longer in the workspace.</p>;
  return (
    <figure className="output-preview">
      <img src={src} alt={title} onError={() => setGone(true)} />
    </figure>
  );
}
