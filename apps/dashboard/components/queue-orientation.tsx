"use client";

import { useMemo, useState } from "react";
import { assembleQueue, CHIP_LABEL, type ActionChip, type ConsoleQueueData } from "../lib/production-console";

const GROUPS = [
  { label: "Running", mark: "▶", fill: "bg-steel", ink: "text-steel" },
  { label: "Ready", mark: "○", fill: "bg-moss", ink: "text-moss" },
  { label: "Waiting", mark: "◷", fill: "bg-muted", ink: "text-ink" },
  { label: "Blocked", mark: "■", fill: "bg-clay", ink: "text-clay" }
] as const;

const GROUP_INDEX: Record<ActionChip, 0 | 1 | 2 | 3> = {
  launching: 0, running: 0, stalled: 0,
  ready: 1, make_next: 1,
  repo_busy: 2, waiting: 2, needs_you: 2, not_ready: 2,
  blocked: 3
};

export function QueueOrientation({ snapshot, error }: {
  snapshot: { queue: ConsoleQueueData; generatedAt: string } | null;
  error: string | null;
}) {
  const queue = snapshot?.queue;
  const groups = useMemo(() => {
    const result = GROUPS.map((group) => ({ ...group, actions: [] as ReturnType<typeof assembleQueue>["actions"] }));
    // Use the queue read alone. A new Sessions read must not relabel old counts
    // while the queue source is unavailable or its clock is older.
    if (queue) for (const action of assembleQueue(queue, null, []).actions) {
      const index = action.chip === "not_ready" && (action.blocker || action.status === "blocked") ? 3 : GROUP_INDEX[action.chip];
      result[index].actions.push(action);
    }
    return result;
  }, [queue]);
  const [selected, setSelected] = useState(0);
  const group = groups[selected];
  return (
    <section aria-labelledby="queue-orientation-title" className="min-w-0 rounded-lg border border-line bg-panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="queue-orientation-title" className="text-base font-semibold">Queue at a glance</h2>
        {snapshot && (
          <p className="text-xs text-muted">
            Last updated{" "}
            <time dateTime={snapshot.generatedAt}>
              {new Date(snapshot.generatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
            </time>
          </p>
        )}
      </div>
      {error && (
        <p role="status" className="mt-2 rounded-md border border-gold/40 bg-gold/10 p-2 text-sm" title={error}>
          {snapshot ? "Queue refresh failed. Showing the last successful update." : "The queue could not be read yet."}
        </p>
      )}
      {snapshot ? (
        <>
          {snapshot.queue.entries.length > 0 && (
            <div aria-hidden="true" className="mt-3 flex h-3 gap-px overflow-hidden rounded-full">
              {groups.map(({ label, fill, actions }) => actions.length > 0 && <span key={label} className={fill} style={{ flex: actions.length }} />)}
            </div>
          )}
          <div role="group" aria-label="Filter queued Actions by status" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {groups.map(({ label, mark, ink, actions }, index) => (
              <button key={label} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
                className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-left text-sm font-semibold aria-pressed:border-steel aria-pressed:bg-steel/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-steel">
                <span><span aria-hidden="true" className={ink}>{mark}</span>{" "}{label}</span>
                <span className="tabular-nums">{actions.length}</span>
              </button>
            ))}
          </div>
          {groups[2].actions.length > 0 && <p className="mt-2 text-xs text-muted">Oldest wait unavailable. The queue does not record when Actions entered this state.</p>}
          <div className="mt-3 border-t border-line pt-2">
            <h3 className="text-sm font-semibold">{group.label} Actions</h3>
            {group.actions.length ? (
              <ul className="mt-1 max-h-72 divide-y divide-line overflow-y-auto">
                {group.actions.map((action) => (
                  <li key={action.key} className="py-2">
                    <span className="block break-words text-sm font-medium">{action.title}</span>
                    <span className="block break-words text-xs text-muted">
                      {action.projectName ?? action.projectSlug ?? "Project unknown"} · {CHIP_LABEL[action.chip]}
                      {action.why ? ` · ${action.why}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-sm text-muted">No Actions in this state.</p>}
          </div>
        </>
      ) : !error && <p role="status" className="mt-2 text-sm text-muted">Reading the queue…</p>}
    </section>
  );
}
