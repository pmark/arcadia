import { withoutCode } from "../design/titles.ts";
import type { LoopTask, Status } from "../contract/operator.ts";
import { threadKey } from "../contract/threads.ts";
import { href } from "../client/router.ts";
import { threadGlyph } from "../design/thread.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

/**
 * The threads one turn handed work out to (a message's `started` part),
 * hung under the coordinator's reply as Claude Projects draws them: a thin
 * curve down from the reply into each thread's name, and its state at the
 * end of the line. Each row opens its thread and is at least 44 units tall.
 * No heading: the curves say these came from the reply above.
 */
export function StartedThreads({ slug, taskIds, tasks }: { slug: string; taskIds: string[]; tasks: LoopTask[] }) {
  return (
    <ul className="started-threads" role="list" aria-label="Threads it started">
      {taskIds.map((id) => {
        const task = tasks.find((t) => t.id === id);
        const title = withoutCode(task?.title ?? "A new task");
        const status = startedStatus(task);
        return (
          <li key={id}>
            <a className="started-thread" href={href({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: threadKey({ kind: "task", id }) } })}>
              <svg className="glyph sz-md started-thread-curve" viewBox="0 0 16 16" aria-hidden="true">
                {/* Down from the line above, then a quarter turn into the name. */}
                <path d="M3 0 V5 A6 6 0 0 0 9 11 H16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <span className="started-thread-name">{title}</span>
              <StatusGlyph status={status} size="sm" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** A started thread's glyph, as its row in the room draws it (design/thread.ts threadGlyph): a question waits, done (shipped), waiting to start, or going on. */
export function startedStatus(task: LoopTask | undefined): Status {
  if (!task) return "working";
  const asks = task.openCardId ?? (task.status === "needs-you" ? task.id : null);
  const done = task.withdrawn === true || task.status === "skipped" || (task.status === "done" && (task.pendingMerges ?? []).length === 0);
  return threadGlyph({ openCardId: asks, done, waiting: task.status === "ready" });
}
