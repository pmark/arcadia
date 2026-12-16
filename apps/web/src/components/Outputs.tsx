/**
 * A reply's Outputs part (docs/design/library/README.md): a titled list at the
 * foot of the message, one row per output (kind glyph, name, kind word), at
 * most three, then "N more in the Library". Kinds are shapes, never colours.
 * It informs and asks nothing: no card, no ping, no pulse.
 */
import { useState } from "react";
import type { Persona } from "../contract/operator.ts";
import { OUTPUT_KIND_WORD, OUTPUTS_SHOWN, servedAsset, type Output, type OutputKind } from "../contract/outputs.ts";
import { pictureUrl } from "../contract/ask.ts";
import { safeHref } from "../design/links.ts";
import { href } from "../client/router.ts";

/** Where an output opens: its file in the workspace asset store, or its web link. Null when neither is safe or served. */
export function outputHref(project: string, output: Output): string | null {
  if (output.asset) return servedAsset(output.asset) ? pictureUrl({ project, key: output.asset }) : null;
  return output.url ? safeHref(output.url) : null;
}

/** The row's full accessible name: what, kind, who and when. */
export function outputLabel(output: Output, people: Persona[], now = new Date()): string {
  const who = people.find((p) => p.id === output.by)?.name ?? output.by;
  const kind = OUTPUT_KIND_WORD[output.kind].toLowerCase();
  return `${output.title}, ${kind} by ${who}, ${whenWords(output.at, now)}`;
}

function whenWords(at: string, now: Date): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "at an unknown time";
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = (x: Date) => x.toDateString();
  if (day(d) === day(now)) return `today ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(d) === day(yesterday)) return `yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}

export function OutputsPart({ items, project, people }: { items: Output[]; project: string; people: Persona[] }) {
  if (!items.length) return null;
  const shown = items.slice(0, OUTPUTS_SHOWN);
  const more = items.length - shown.length;
  return (
    <section className="outputs" aria-label={`Outputs, ${items.length}`}>
      <h3 className="t-label outputs-title" aria-hidden="true">
        Outputs · {items.length}
      </h3>
      <ul className="outputs-list">
        {shown.map((output) => (
          <li key={output.id}>
            <OutputRow output={output} project={project} people={people} />
          </li>
        ))}
      </ul>
      {more > 0 && (
        <a className="outputs-more t-small" href={href({ name: "project", slug: project, tab: "library", sheet: null })}>
          {more} more in the Library
        </a>
      )}
    </section>
  );
}

export function OutputRow({ output, project, people }: { output: Output; project: string; people: Persona[] }) {
  const to = outputHref(project, output);
  const label = outputLabel(output, people);
  const body = (
    <>
      <span className="output-tile" aria-hidden="true">
        {output.kind === "picture" && to ? <Thumb src={to} kind={output.kind} /> : <OutputGlyph kind={output.kind} />}
      </span>
      <span className="output-name">{output.title}</span>
      <span className="output-kind t-small" aria-hidden="true">
        {OUTPUT_KIND_WORD[output.kind]}
      </span>
    </>
  );
  return to ? (
    <a className="output-row" href={to} target="_blank" rel="noopener noreferrer" aria-label={`${label}. Opens in a new tab.`}>
      {body}
    </a>
  ) : (
    <span className="output-row" aria-label={label} role="group">
      {body}
    </span>
  );
}

/** A picture's own first sight; when its file is gone from the store, its kind glyph instead (the row stays). */
function Thumb({ src, kind }: { src: string; kind: OutputKind }) {
  const [gone, setGone] = useState(false);
  return gone ? <OutputGlyph kind={kind} /> : <img src={src} alt="" loading="lazy" onError={() => setGone(true)} />;
}

/** The six kind glyphs, on the 16-unit grid, in ink: a picture, a recording, a pull request, a design, a report, a file. */
export function OutputGlyph({ kind }: { kind: OutputKind }) {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true" data-kind={kind}>
      {kind === "picture" && (
        <>
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...line} />
          <path d="M2.5 12 L6.5 7.5 L9.5 10.5 L11 9 L13.5 11.5" {...line} />
        </>
      )}
      {kind === "recording" && (
        <>
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...line} />
          <path d="M6.5 5.5 L10.5 8 L6.5 10.5 Z" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === "pr" && (
        <>
          <circle cx="4" cy="3.5" r="1.75" {...line} />
          <circle cx="4" cy="12.5" r="1.75" {...line} />
          <circle cx="12" cy="12.5" r="1.75" {...line} />
          <path d="M4 5.25 V10.75 M12 10.75 V6.5 Q12 4.5 10 4.5 H7.5" {...line} />
        </>
      )}
      {kind === "design" && (
        <>
          <path d="M8 1.75 L12.5 7 L8 14.25 L3.5 7 Z" {...line} />
          <path d="M8 7 V14" {...line} />
        </>
      )}
      {kind === "report" && (
        <>
          <rect x="2.75" y="1.75" width="10.5" height="12.5" rx="1" {...line} />
          <path d="M5 5 H11 M5 8 H11 M5 11 H9" {...line} />
        </>
      )}
      {kind === "file" && (
        <>
          <path d="M3.5 1.5 H9.5 L12.5 4.5 V14.5 H3.5 Z" {...line} />
          <path d="M9.5 1.5 V4.5 H12.5" {...line} />
        </>
      )}
    </svg>
  );
}
