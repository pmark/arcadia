/**
 * One line: what Arcadia finished without the operator since their last
 * visit (design/handled.ts), counted from the triage record. The line is the
 * summary of a disclosure, so the list is one tap away. Nothing shows while
 * triage is off or still reading; a record that couldn't be read says so.
 */
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { handledLine, handledOf, handledUnlisted, type Handled, type HandledEntry } from "../design/handled.ts";
import type { TriageView } from "../contract/operator.ts";
import { sinceClock } from "../design/digest.ts";

/** The read behind the line, shared so a view can also speak it. */
export function useHandled(since: Date): Handled {
  const iso = since.toISOString();
  const read = useRead<TriageView | null>(`triage:${iso}`, (s) => s.triage?.(iso) ?? Promise.resolve(null));
  return handledOf(read.data, read.state === "error");
}

function entryHref(entry: HandledEntry): string | null {
  const [kind, slug, ...rest] = entry.key.split(":");
  if (kind === "task" && slug && rest.length) return href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: rest.join(":") } });
  return null;
}

export function HandledByItself({ handled, now, className = "" }: { handled: Handled; now: Date; className?: string }) {
  const line = handledLine(handled, now);
  if (!line) return null;
  if (handled.state !== "read" || handled.count === 0) return <p className={`handled-line ${className}`.trim()}>{line}</p>;
  const more = handledUnlisted(handled);
  return (
    <details className={`record handled-line ${className}`.trim()}>
      <summary>{line}</summary>
      <ul aria-label="Finished without you">
        {handled.entries.map((entry) => {
          const to = entryHref(entry);
          const words = `${entry.title}${entry.projects.length ? ` · ${entry.projects.join(", ")}` : ""}`;
          return (
            <li key={entry.key}>
              {to ? <a href={to}>{words}</a> : words}
              {entry.endedAt && <span className="t-small muted"> · {sinceClock(entry.endedAt, now)}</span>}
            </li>
          );
        })}
        {more > 0 && <li className="t-small muted">and {more} more</li>}
      </ul>
    </details>
  );
}
