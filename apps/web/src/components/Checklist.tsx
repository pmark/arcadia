import type { ChecklistItem, TaskProgress } from "../contract/operator.ts";

/**
 * A running worker's own to-do list (src/loop/session.ts, read by its harness's session reader): the
 * Claude Projects checklist, ✓ done, ✱ the one it is on, ○ not started.
 */

/** "1 of 4 done", the count a row and a screen reader say. */
export function progressWords(p: TaskProgress): string {
  return `${p.done} of ${p.total} done`;
}

/** One thin segment per item: done, on it, not started. The words beside it say the same. */
export function ChecklistBar({ progress }: { progress: TaskProgress }) {
  const doing = progress.now !== null ? 1 : 0;
  const segs = Array.from({ length: progress.total }, (_, i) => (i < progress.done ? "done" : i < progress.done + doing ? "working" : "idle"));
  return (
    <span className="taskbar checklist-bar" aria-hidden="true">
      {segs.map((s, i) => (
        <span key={i} className="taskbar-seg" data-status={s} style={{ flexGrow: 1 }} />
      ))}
    </span>
  );
}

const MARK: Record<ChecklistItem["state"], string> = { done: "✓", doing: "✱", todo: "○" };
const SAID: Record<ChecklistItem["state"], string> = { done: "done", doing: "doing now", todo: "not started" };

/** The whole list, one short line per item. */
export function ChecklistList({ items, who }: { items: ChecklistItem[]; who: string }) {
  const p = { done: items.filter((i) => i.state === "done").length, total: items.length };
  return (
    <section className="checklist stack" aria-label={`${who}'s steps, ${p.done} of ${p.total} done`}>
      <span className="row-tight t-label">
        <span>Steps · {p.done} of {p.total}</span>
      </span>
      <ol className="checklist-items">
        {items.map((item, i) => (
          <li key={i} className="checklist-item" data-state={item.state}>
            <span className="checklist-mark" aria-hidden="true">
              {MARK[item.state]}
            </span>
            <span className="grow">{item.text}</span>
            <span className="sr-only">, {SAID[item.state]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
