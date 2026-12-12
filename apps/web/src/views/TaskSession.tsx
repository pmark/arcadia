import { useEffect, useState } from "react";
import { OperatorError, type LoopTask, type Persona, type SessionEntry, type TaskSession } from "../contract/operator.ts";
import { useRead, useRefreshEvery, useWrite, type Read } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { ExtLink } from "../components/ExtLink.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { inline, Markdown } from "../components/Markdown.tsx";

/**
 * A task's worker session (docs/design/task-session/README.md): the worker's
 * own transcript drawn as a conversation, and Resume, which continues that
 * session with the operator's words as a new attempt (or, while it runs, leaves
 * the worker a note it reads after its next step).
 */

/** The task's session, or null when the host has sessions off or the task has none. */
export function useTaskSession(slug: string, task: LoopTask): Read<TaskSession> | null {
  const has = task.attempts.some((a) => a.sessionId);
  const read = useRead(`session:${slug}:${task.id}:${has}`, (s) => (has ? s.taskSession(slug, task.id) : Promise.resolve(null)));
  if (!has) return null;
  if (read.state === "error" && read.data === undefined) return null; // off on this host, or no session: draw nothing
  return read as Read<TaskSession>;
}

const sessionHref = (slug: string, taskId: string) => href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: taskId, session: true } });

/** What the worker is doing now, in one plain line, from the session's last entry. */
export function nowLine(name: string, session: TaskSession): string {
  const last = session.entries.at(-1);
  if (last?.kind === "tools") {
    const step = last.steps.at(-1)!;
    return `${name} is ${VERB[step.tool] ?? `using ${step.tool}`}${step.target ? `: ${step.target}` : ""}`;
  }
  if (last?.kind === "said") return `${name} is reading your note`;
  return `${name} is working`;
}

const VERB: Record<string, string> = {
  Read: "reading",
  Grep: "searching",
  Glob: "looking through files",
  Edit: "editing",
  MultiEdit: "editing",
  Write: "writing",
  NotebookEdit: "editing",
  Bash: "running",
  WebFetch: "reading the web",
  WebSearch: "searching the web",
  Task: "asking a helper",
  TodoWrite: "planning"
};

/** "1 minute", "40 minutes", "3 hours". */
export function duration(minutes: number): string {
  if (minutes < 120) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  return `${Math.round(minutes / 60)} hours`;
}

function minutesSince(iso: string): number {
  return Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
}

/** The task sheet's "Now" strip and its way into the session. Nothing when sessions are off. */
export function SessionNow({ slug, task, people }: { slug: string; task: LoopTask; people: Persona[] }) {
  const read = useTaskSession(slug, task);
  if (!read?.data) return null;
  const session = read.data;
  const who = people.find((p) => p.id === session.persona)?.name ?? session.persona;
  const to = sessionHref(slug, task.id);
  if (!session.running) {
    return (
      <a className="node" href={to}>
        <Insignia persona={session.persona} size="md" people={people} />
        <span className="grow">Read {who}'s session</span>
      </a>
    );
  }
  const started = task.attempts.find((a) => a.id === session.attemptId)?.startedAt;
  const minutes = started ? minutesSince(started) : null;
  return (
    <section className="panel-sunken row" aria-label="Now">
      <Insignia persona={session.persona} size="lg" plate people={people} />
      <div className="grow stack" style={{ gap: 0 }}>
        <span className="row-tight">
          <StatusGlyph status="working" size="md" />
          <span>{nowLine(who, session)}</span>
        </span>
        {minutes !== null && <span className="t-small">Working for {duration(minutes)}.</span>}
      </div>
      <a className="btn btn-primary" href={to}>
        Open session
      </a>
    </section>
  );
}

/** The session itself: the sheet's second face. */
export function TaskSessionView({ slug, task, people }: { slug: string; task: LoopTask; people: Persona[] }) {
  const read = useRead(`session-view:${slug}:${task.id}`, (s) => s.taskSession(slug, task.id));
  const running = read.data?.running ?? task.status === "running";
  useRefreshEvery(5_000, running);
  const who = people.find((p) => p.id === task.persona)?.name ?? task.persona;
  const back = href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } });
  return (
    <>
      <div className="row">
        <a className="btn btn-quiet" href={back} aria-label="Back to the task">
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
        <Insignia persona={task.persona} size="xl" plate people={people} />
        <div className="grow">
          <span className="t-label one-line" title={task.title}>{task.title}</span>
          <h2 className="t-title" style={{ margin: 0 }}>
            {who}'s session
          </h2>
          <StatusPair status={running ? "working" : taskStatus(task.status)} size="sm" />
        </div>
      </div>
      {!read.data ? (
        read.state === "error" ? <Failed error={read.error} /> : <Reading what="the session" />
      ) : (
        <SessionBody session={read.data} who={who} people={people} slug={slug} task={task} />
      )}
      <Stale read={read} />
    </>
  );
}

function SessionBody({ session, who, people, slug, task }: { session: TaskSession; who: string; people: Persona[]; slug: string; task: LoopTask }) {
  if (!session.found) {
    return (
      <p className="t-small" style={{ margin: 0 }}>
        {who}'s session isn't on this computer any more, so it can't be shown{session.resumeRefusal ? "." : ", but it can still be resumed."}
      </p>
    );
  }
  const lastReply = lastIndex(session.entries, (e) => e.kind === "text" || e.kind === "tools" || e.kind === "outcome");
  return (
    <>
      {session.truncated && <p className="t-small" style={{ margin: 0 }}>Earlier steps are left out; this shows the latest part.</p>}
      <ol className="msgs" style={{ listStyle: "none", margin: 0, padding: 0 }} role="log" aria-label={`${who}'s session`}>
        {session.entries.map((entry, i) => (
          <Entry key={i} entry={entry} who={who} persona={session.persona} people={people} read={i < lastReply} runEnd={endsRun(session.entries, i)} />
        ))}
        {session.running && (
          <li className="msg" data-from="persona" aria-busy="true">
            <Insignia persona={session.persona} size="lg" plate people={people} />
            <span className="t-label streaming-status">
              <StatusGlyph status="working" size="md" />
              {nowLine(who, session)}
            </span>
          </li>
        )}
      </ol>
      <Resume slug={slug} task={task} who={who} session={session} />
    </>
  );
}

/** A run of the worker's own messages shows its name and time once, under the last one. */
function endsRun(entries: SessionEntry[], i: number): boolean {
  for (let j = i + 1; j < entries.length; j += 1) {
    if (entries[j].kind === "tools") continue;
    return entries[j].kind !== "text";
  }
  return true;
}

function lastIndex<T>(list: T[], test: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i -= 1) if (test(list[i])) return i;
  return -1;
}

function clock(at: string | null): string | null {
  if (!at) return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function Entry({ entry, who, persona, people, read, runEnd = true }: { entry: SessionEntry; who: string; persona: TaskSession["persona"]; people: Persona[]; read: boolean; runEnd?: boolean }) {
  const at = clock(entry.at);
  switch (entry.kind) {
    case "brief":
      return (
        <li className="msg" data-from="system">
          <details className="t-small">
            <summary>
              {who} was briefed{at ? ` · ${at}` : ""}
            </summary>
            <Markdown text={entry.text} compact />
          </details>
        </li>
      );
    case "said":
      return (
        <li className="msg" data-from="operator">
          <div className="stack">
            <div className="bubble">
              <p>{entry.text}</p>
            </div>
            <span className="t-label row-tight" style={{ alignSelf: "flex-end" }}>
              <StatusGlyph status={read ? "done" : "waiting"} size="sm" label={read ? "Read" : "Not read yet"} />
              {read ? `${who} read this` : `Waiting for ${who}`}
              {at ? ` · ${at}` : ""}
            </span>
          </div>
        </li>
      );
    case "text":
      return (
        <li className="msg" data-from="persona">
          <Insignia persona={persona} size="lg" plate people={people} />
          <div className="stack">
            <div className="bubble">
              <Markdown text={entry.text} compact />
            </div>
            {at && (
              <time className={runEnd ? "t-label" : "sr-only"} dateTime={entry.at ?? undefined}>
                {who} · {at}
              </time>
            )}
          </div>
        </li>
      );
    case "tools":
      return (
        <li className="msg" data-from="persona">
          <span className="sz-lg" aria-hidden="true" />
          <details className="panel-sunken">
            <summary className="stack" style={{ gap: "var(--space-gap-tight)", cursor: "pointer" }}>
              {toolLines(entry.steps).map((line) => (
                <span key={line} className="row-tight t-small">
                  <StatusGlyph status="done" size="sm" label="Done" />
                  {line}
                </span>
              ))}
            </summary>
            <ul className="t-small" style={{ margin: 0 }}>
              {entry.steps.map((step, i) => (
                <li key={i}>
                  {step.tool}
                  {step.target ? `: ${step.target}` : ""}
                </li>
              ))}
            </ul>
          </details>
        </li>
      );
    case "outcome": {
      const status = entry.outcome.kind === "done" ? "done" : entry.outcome.kind === "failed" ? "failed" : "attention";
      const word = entry.outcome.kind === "done" ? "Finished" : entry.outcome.kind === "failed" ? "Stopped without finishing" : "Asked you a question";
      return (
        <li className="msg" data-from="system">
          <div className="panel-sunken stack">
            <span className="row-tight">
              <StatusGlyph status={status} size="md" />
              <span className="t-label">{word}</span>
            </span>
            {entry.outcome.summary && <span className="t-small">{inline(entry.outcome.summary)}</span>}
            {(entry.outcome.links ?? []).length > 0 && (
              <span className="row-tight">
                {entry.outcome.links!.map((url) => (
                  <ExtLink key={url} url={url} className="t-small" />
                ))}
              </span>
            )}
          </div>
        </li>
      );
    }
  }
}

/** Folds a run of tool calls into a few plain lines: "Read 3 files", "Edited IntakePage.tsx and 1 more". */
export function toolLines(steps: { tool: string; target: string | null }[]): string[] {
  const groups = new Map<string, string[]>();
  for (const step of steps) {
    const group = GROUP[step.tool] ?? step.tool;
    groups.set(group, [...(groups.get(group) ?? []), step.target ?? ""]);
  }
  return [...groups].map(([group, targets]) => {
    const named = [...new Set(targets.filter(Boolean))];
    const n = targets.length;
    if (group === "read") return n === 1 && named[0] ? `Read ${named[0]}` : `Read ${n} files`;
    if (group === "search") return n === 1 ? "Searched the code" : `Searched ${n} times`;
    if (group === "edit") return named.length === 0 ? `Edited ${n} files` : named.length === 1 ? `Edited ${named[0]}` : `Edited ${named[0]} and ${named.length - 1} more`;
    if (group === "run") return n === 1 && named[0] ? `Ran: ${named[0]}` : `Ran ${n} commands`;
    return n === 1 ? `Used ${group}` : `Used ${group} ${n} times`;
  });
}

const GROUP: Record<string, string> = {
  Read: "read",
  Glob: "search",
  Grep: "search",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Bash: "run"
};

/**
 * Writing to the session. While the worker runs, a note it reads after its
 * next step ("Tell {who}"); once it has stopped, Resume starts a new attempt
 * that picks the same session back up. Both go through resumeTask.
 */
function Resume({ slug, task, who, session }: { slug: string; task: LoopTask; who: string; session: TaskSession }) {
  const { run, busy, error } = useWrite();
  const [text, setText] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const live = session.running;
  // "Sent" belongs to the running worker: once it stops, the Resume form's own hint returns.
  useEffect(() => setSent(null), [live]);
  // A running task's refusal still reads "running": check running first.
  if (!live && session.resumeRefusal) {
    return (
      <p className="t-small" style={{ margin: 0 }}>
        {session.resumeRefusal}
      </p>
    );
  }
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    setSent(null);
    const ok = await run((s) => s.resumeTask(slug, task.id, t));
    if (!ok) setText(t);
    else if (live) setSent(`Sent. ${who} gets this after the next step.`);
  };
  const id = `resume-${task.id}`;
  const label = live ? `Tell ${who}` : `Ask ${who} to keep going`;
  return (
    <>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label className="sr-only" htmlFor={id}>
          {label}
        </label>
        <textarea
          id={id}
          rows={1}
          value={text}
          maxLength={4000}
          placeholder={`${label}…`}
          onChange={(e) => {
            setText(e.target.value);
            if (sent) setSent(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          aria-describedby={`${id}-hint`}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>
          {live ? "Send" : "Resume"}
        </button>
      </form>
      <p id={`${id}-hint`} className="t-small" style={{ margin: 0 }}>
        {sent ?? (live ? `${who} is working and gets this after the next step.` : "Sending starts a new attempt that picks up this same session.")}
      </p>
      <p className="sr-only" role="status">
        {sent}
      </p>
      {error && <Failed error={error instanceof OperatorError ? error : new Error(error.message)} />}
    </>
  );
}
