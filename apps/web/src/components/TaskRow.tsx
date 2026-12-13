import type { LoopProject, LoopTask, Persona } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { linkLabel } from "../design/links.ts";
import { Insignia } from "./Insignia.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { ExtLink } from "./ExtLink.tsx";
import { Failed } from "./Reading.tsx";
import { ChecklistBar, progressWords } from "./Checklist.tsx";

/**
 * Live task rows for work the operator asked for in the Project conversation
 * (docs/design/project-coordinator). A row is the task itself, drawn from loop
 * state, so it changes in place: working, yours to decide, couldn't finish, done.
 */

function minutesSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
}

function duration(minutes: number): string {
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "Running the tests" reads "running the tests" mid-sentence; "PR 12" and "README" keep their capitals. */
function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

const pullOf = (task: LoopTask): string | undefined => task.attempts.flatMap((a) => a.links).filter((l) => /\/pull\/\d+/.test(l)).at(-1);

/** The row's status without the worker's name, for a list that already shows who. */
export function taskStatusWords(task: LoopTask, now = Date.now()): string {
  const last = task.attempts.at(-1);
  const pr = pullOf(task);
  switch (task.status) {
    case "running": {
      // The worker's own list says how far along it is; without one, how long it has been at it.
      if (task.progress && task.progress.total > 0) {
        const on = task.progress.now ? `, ${lowerFirst(task.progress.now)}` : "";
        return `working: ${progressWords(task.progress)}${on}`;
      }
      const m = minutesSince(last?.startedAt, now);
      return m === null ? "working" : `working, ${duration(m)}`;
    }
    case "needs-you":
      // The loop records a failed attempt as needs-you with a failed card; say which it is.
      if (last?.outcome === "failed") return `couldn't finish${last.summary ? `: ${last.summary}` : ""}`;
      return pr ? `finished; ${linkLabel(pr)} is yours to decide` : "needs you";
    case "done":
      return pr && task.pendingMerges?.length ? `finished; ${linkLabel(pr)} waits to merge` : "done";
    case "skipped":
      return "set aside";
    default:
      return last ? "ready to start again" : "not started yet";
  }
}

/** The row's status in words, short enough for a list and complete enough to be read aloud. */
export function taskSentence(task: LoopTask, people: Persona[], now = Date.now()): string {
  const who = people.find((p) => p.id === task.persona)?.name ?? task.persona;
  const words = taskStatusWords(task, now);
  if (task.status === "running") return `${who} is ${words}`;
  if (task.status === "needs-you" || (task.status === "done" && words !== "done")) return `${who} ${words}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Plans whose tasks are drawn as rows in the conversation: work asked for there, and Focus Board launches. */
const ROW_PLANS = new Set(["conversation", "board"]);

/** Where a task came from, when it is one the conversation draws as a row; null otherwise. */
export function rowSource(project: Pick<LoopProject, "plans">, task: LoopTask): "conversation" | "board" | null {
  const kind = project.plans.find((p) => p.id === task.planId)?.source?.kind;
  return kind === "conversation" || kind === "board" ? kind : null;
}

/** Tasks the conversation draws (asked for there, or launched from the Focus Board) that aren't settled yet, newest first. */
export function liveConversationTasks(project: Pick<LoopProject, "plans" | "tasks">): LoopTask[] {
  const plans = new Set(project.plans.filter((p) => ROW_PLANS.has(p.source?.kind ?? "")).map((p) => p.id));
  return project.tasks
    .filter((t) => plans.has(t.planId) && t.status !== "done" && t.status !== "skipped")
    .sort((a, b) => (b.attempts.at(-1)?.startedAt ?? "").localeCompare(a.attempts.at(-1)?.startedAt ?? ""));
}

/** One task, in the conversation where it was started. */
export function TaskRow({ slug, task, people, from = "conversation" }: { slug: string; task: LoopTask; people: Persona[]; from?: "conversation" | "board" }) {
  const { run, busy, error } = useWrite();
  const to = href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } });
  const pr = pullOf(task);
  const sentence = taskSentence(task, people);
  const done = task.acceptance[0];
  return (
    <section className="task-row" aria-label={`${task.title}. ${sentence}.${done ? ` Done when ${done}.` : ""}`}>
      <Insignia persona={task.persona} size="lg" plate people={people} />
      <div className="task-row-text">
        <a className="task-row-title" href={to}>
          {task.title}
        </a>
        <span className="row-tight task-row-status">
          <StatusGlyph status={taskStatus(task.status)} size="md" />
          <span>{sentence}</span>
        </span>
        {task.status === "running" && task.progress && task.progress.total > 0 && <ChecklistBar progress={task.progress} />}
        {done && <span className="t-small">Done when: {done}</span>}
      </div>
      <div className="row-tight task-row-actions">
        {pr && <ExtLink url={pr} className="btn" />}
        {/* Start again and Stop belong to the conversation's own work; a board step relaunches from the board. */}
        {from === "conversation" && task.status === "ready" && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run((s) => s.restartTask(slug, task.id))}>
            Start again
          </button>
        )}
        {from === "conversation" && (task.status === "running" || task.status === "ready") && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => s.stopTask(slug, task.id))}>
            Stop
          </button>
        )}
        <a className="btn" href={to}>
          Open
        </a>
      </div>
      {error && <Failed error={error} />}
    </section>
  );
}

/** The few tasks this conversation started that aren't settled yet, above the thread. */
export function WorkList({ project, people }: { project: Pick<LoopProject, "slug" | "plans" | "tasks">; people: Persona[] }) {
  // Under way means a worker is on it now; waiting and needs-you tasks have their own rows and cards.
  const live = liveConversationTasks(project).filter((t) => t.status === "running");
  if (live.length === 0) return null;
  return (
    <section className="panel stack work-list" aria-labelledby={`work-${project.slug}`}>
      <h2 id={`work-${project.slug}`} className="t-label">
        Work under way · {live.length}
      </h2>
      <ul className="stack">
        {live.map((t) => {
          const sentence = taskSentence(t, people);
          const words = taskStatusWords(t);
          return (
            <li key={t.id}>
              <a className="node" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: t.id } })} aria-label={`${t.title}. ${sentence}.`}>
                <Insignia persona={t.persona} size="md" people={people} />
                <StatusGlyph status={taskStatus(t.status)} size="md" />
                <span className="grow stack work-list-title" style={{ gap: 2 }}>
                  <span>{t.title}</span>
                  {t.progress && t.progress.total > 0 && <ChecklistBar progress={t.progress} />}
                </span>
                <span className="t-small" aria-hidden="true">
                  {words}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
