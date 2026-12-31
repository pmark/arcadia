import { withoutCode } from "../design/titles.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OperatorError, type LoopTask, type Persona, type SessionEntry, type TaskNote, type TaskSession } from "../contract/operator.ts";
import { useRead, useRefreshEvery, useWrite, type Read } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { ExtLink } from "../components/ExtLink.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { inline, Markdown } from "../components/Markdown.tsx";
import { ChecklistList } from "../components/Checklist.tsx";
import { recipientWords, workerOutcome, workerOutcomeWords, type WorkerOutcome } from "../design/delivery.ts";
import { useKeptText } from "../client/keptWords.ts";
import { coordinatorName } from "../contract/personaNames.ts";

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
  if (read.state === "error" && read.data === undefined && read.error instanceof OperatorError && read.error.code === "unavailable") return null;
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
  if (read?.state === "error" && !read.data) return <Failed error={read.error} />;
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
    <section className="panel-sunken stack" aria-label="Now">
      <div className="row">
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
      </div>
      {session.checklist && <ChecklistList items={session.checklist} who={who} />}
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
          <span className="t-label one-line" title={withoutCode(task.title)}>{withoutCode(task.title)}</span>
          <h2 className="t-title" style={{ margin: 0 }}>
            {who}'s session
          </h2>
          <StatusPair status={running ? "working" : taskStatus(task.status)} size="sm" />
        </div>
      </div>
      {!read.data ? (
        read.state === "error" ? <Failed error={read.error} /> : <Reading what="the session" />
      ) : (
        <>
          {/* Steps describe work under way; a finished session's last list would read as still going. */}
          {read.data.running && read.data.checklist && <ChecklistList items={read.data.checklist} who={who} />}
          <SessionBody session={read.data} who={who} people={people} slug={slug} task={task} />
        </>
      )}
      <Stale read={read} />
    </>
  );
}

/**
 * New lines in the session arrive with a spring and, when the operator is
 * already at the newest line, the list glides up to keep them in view. Lines
 * already there on first draw don't animate; someone reading further up is
 * never pulled down. Reduced motion: no spring, and the list jumps instead.
 */
function useArrivals(list: React.RefObject<HTMLOListElement | null>, end: React.RefObject<HTMLDivElement | null>) {
  const seen = useRef<WeakSet<Element> | null>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    const el = end.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    // A little slack: a line or two above the very end still counts as following along.
    const io = new IntersectionObserver(([entry]) => {
      atEnd.current = entry.isIntersecting;
    }, { rootMargin: "0% 0% 25% 0%" });
    io.observe(el);
    return () => io.disconnect();
  }, [end]);
  useLayoutEffect(() => {
    const ol = list.current;
    if (!ol) return;
    const first = seen.current === null;
    const known = (seen.current ??= new WeakSet());
    const children = Array.from(ol.children);
    // Lines that appear above every known line were unfolded ("Show the whole session"), not sent.
    const firstKnown = children.findIndex((li) => known.has(li));
    const fresh = children.filter((li, i) => !known.has(li) && !first && (firstKnown < 0 || i > firstKnown));
    for (const li of children) known.add(li);
    if (!fresh.length) return;
    const still = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A handful of lines spring in; a whole batch at once (a reload, a long gap) just appears.
    if (!still && fresh.length <= ARRIVAL_BATCH) {
      for (const li of fresh) {
        li.classList.add("msg-enter");
        const done = (e: Event) => {
          if (e.target !== li) return;
          li.classList.remove("msg-enter");
          li.removeEventListener("animationend", done);
        };
        li.addEventListener("animationend", done);
      }
    }
    if (atEnd.current) end.current?.scrollIntoView({ block: "end", behavior: still ? "auto" : "smooth" });
  });
}

/** More new lines than this at once is a load, not an arrival: they appear without the spring. */
const ARRIVAL_BATCH = 3;

/** How many of the latest entries the session shows before "Show the whole session". */
const RECENT = 6;

type Item = { kind: "entry"; entry: SessionEntry; i: number } | { kind: "note"; note: TaskNote };

/**
 * The transcript with the operator's delivered and missed notes in it, each
 * before the first entry that came after it. Queued notes are left out: they
 * wait above the field, where they can still be changed.
 */
export function timeline(entries: SessionEntry[], notes: TaskNote[]): Item[] {
  const items: Item[] = [];
  const pending = notes.filter((n) => n.state !== "queued").sort((a, b) => a.at.localeCompare(b.at));
  entries.forEach((entry, i) => {
    // An entry without a readable time can't place a note; the next timed entry does.
    const when = entry.at ? Date.parse(entry.at) : Number.NaN;
    while (pending.length && Number.isFinite(when) && Date.parse(pending[0].at) < when) items.push({ kind: "note", note: pending.shift()! });
    items.push({ kind: "entry", entry, i });
  });
  for (const note of pending) items.push({ kind: "note", note });
  return items;
}

function SessionBody({ session, who, people, slug, task }: { session: TaskSession; who: string; people: Persona[]; slug: string; task: LoopTask }) {
  const [all, setAll] = useState(false);
  // An edit in progress outlives its note's queue: if the worker reads the note first, the words aren't lost.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const list = useRef<HTMLOListElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useArrivals(list, end);
  if (!session.found) {
    return (
      <p className="t-small" style={{ margin: 0 }}>
        {who}'s session isn't on this computer any more, so it can't be shown{session.resumeRefusal ? "." : ", but it can still be resumed."}
      </p>
    );
  }
  const lastReply = lastIndex(session.entries, (e) => e.kind === "text" || e.kind === "tools" || e.kind === "outcome");
  const notes = session.notes ?? [];
  const items = timeline(session.entries, notes);
  const hidden = all ? 0 : Math.max(0, items.length - RECENT);
  const queued = notes.filter((n) => n.state === "queued" || drafts[n.id] !== undefined);
  const draftFor = (noteId: string) => (text: string | null) =>
    setDrafts((all) => {
      const next = { ...all };
      if (text === null) delete next[noteId];
      else next[noteId] = text;
      return next;
    });
  return (
    <>
      {(hidden > 0 || all) && (
        <button type="button" className="btn btn-quiet session-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the latest only" : `Show the whole session · ${hidden} earlier`}
        </button>
      )}
      {all && session.truncated && <p className="t-small" style={{ margin: 0 }}>The very first steps are too long ago to show.</p>}
      {/* A log of list items: the live region wraps the list, so VoiceOver still counts the items. */}
      <div role="log" aria-label={`${who}'s session`}>
        <ol ref={list} className="msgs" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {items.slice(hidden).map((item) =>
            item.kind === "note" ? (
              <NoteBubble key={item.note.id} note={item.note} who={who} />
            ) : (
              <Entry key={item.i} entry={item.entry} who={who} persona={session.persona} people={people} read={item.i < lastReply} runEnd={endsRun(session.entries, item.i)} />
            )
          )}
          {session.running && (
            <li className="msg" data-from="persona" aria-busy="true">
              <Insignia persona={session.persona} size="lg" plate people={people} />
              <span className="t-label streaming-status">
                <StatusGlyph status="working" size="md" />
                {nowLine(who, session)}
              </span>
            </li>
          )}
          {queued.map((note) => (
            <QueuedNote key={note.id} note={note} who={who} slug={slug} taskId={task.id} draft={drafts[note.id] ?? null} setDraft={draftFor(note.id)} />
          ))}
        </ol>
      </div>
      <div ref={end} className="convo-end" />
      <Resume slug={slug} task={task} who={who} session={session} />
    </>
  );
}

/** A note the worker has read, or missed because it ended first. */
function NoteBubble({ note, who }: { note: TaskNote; who: string }) {
  const at = clock(note.at);
  const missed = note.state === "missed";
  return (
    <li className="msg" data-from="operator" data-note={note.state}>
      <div className="stack">
        <div className="bubble">
          <p>{note.text}</p>
        </div>
        <span className="t-label row-tight" style={{ alignSelf: "flex-end" }}>
          <StatusGlyph status={missed ? "idle" : "done"} size="sm" label={missed ? "Not read" : "Read"} />
          {missed ? `${who} ended before reading this` : `${who} has this`}
          {at ? ` · ${at}` : ""}
        </span>
      </div>
    </li>
  );
}

/** A note still waiting for the worker: marked Queued, with Edit and Delete until the worker takes it. */
function QueuedNote({ note, who, slug, taskId, draft, setDraft }: { note: TaskNote; who: string; slug: string; taskId: string; draft: string | null; setDraft: (text: string | null) => void }) {
  const { run, busy, error } = useWrite();
  // The worker read the note while it was being edited: the edit can still go, as a new note.
  const taken = note.state !== "queued";
  const self = useRef<HTMLLIElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  // A note just sent is always in view, above the field.
  useEffect(() => {
    self.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const save = async () => {
    const t = draft?.trim();
    if (!t || busy) return;
    if (t === note.text && !taken) return setDraft(null);
    const ok = taken ? await run((s) => s.resumeTask(slug, taskId, t)) : await run((s) => s.changeTaskNote(slug, taskId, note.id, t));
    if (ok) {
      setDraft(null);
      requestAnimationFrame(() => edit.current?.focus());
    }
  };
  const id = `note-${note.id}`;
  const snippet = note.text.length > 40 ? `${note.text.slice(0, 39)}…` : note.text;
  return (
    <li ref={self} className="msg" data-from="operator" data-note="queued">
      <div className="stack">
        {draft === null ? (
          <div className="bubble">
            <p>{note.text}</p>
          </div>
        ) : (
          <form
            ref={(form) => form?.scrollIntoView({ block: "nearest" })}
            className="composer note-edit"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="sr-only" htmlFor={id}>
              Edit your note to {who}
            </label>
            <textarea
              id={id}
              rows={2}
              value={draft}
              maxLength={4000}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDraft(null);
                } else if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <button type="button" className="btn btn-quiet" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
              {taken ? "Send as a new note" : "Save"}
            </button>
          </form>
        )}
        <span className="row-tight note-actions" style={{ alignSelf: "flex-end" }}>
          {taken ? (
            <span className="t-label" role="status">
              {who} read the first version
            </span>
          ) : (
            <span className="t-label row-tight" title={`${who} reads it after the current step`}>
              <StatusGlyph status="waiting" size="sm" label="Queued" />
              Queued{clock(note.at) ? ` · ${clock(note.at)}` : ""}
            </span>
          )}
          {draft === null && (
            <>
              <button ref={edit} type="button" className="btn btn-quiet btn-small" disabled={busy} aria-label={`Edit note: ${snippet}`} onClick={() => setDraft(note.text)}>
                Edit
              </button>
              <button type="button" className="btn btn-quiet btn-small" disabled={busy} aria-label={`Delete note: ${snippet}`} onClick={() => void run((s) => s.changeTaskNote(slug, taskId, note.id, null))}>
                Delete
              </button>
            </>
          )}
        </span>
        {error && <Failed error={error instanceof OperatorError ? error : new Error(error.message)} />}
      </div>
    </li>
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
            <ul className="session-steps t-small">
              {entry.steps.map((step, i) => {
                const name = `${step.tool}${step.target ? `: ${step.target}` : ""}`;
                return (
                  <li key={i} data-failed={step.failed || undefined}>
                    {step.output ? (
                      <details>
                        <summary>
                          {step.failed && <StatusGlyph status="failed" size="sm" label="Failed" />}
                          <span className="session-step-name">{name}</span>
                        </summary>
                        <pre className="session-output">{step.output}</pre>
                      </details>
                    ) : (
                      <span className="row-tight">
                        {step.failed && <StatusGlyph status="failed" size="sm" label="Failed" />}
                        <span className="session-step-name">{name}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        </li>
      );
    case "outcome": {
      // History, not the live ask: the card it raised carries the amber while it is open.
      const status = entry.outcome.kind === "done" ? "done" : entry.outcome.kind === "failed" ? "failed" : "waiting";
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
                  <ExtLink key={url} url={url} className="t-small link-target" />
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
function Resume({ slug, task, who, session, coordinator = coordinatorName() }: { slug: string; task: LoopTask; who: string; session: TaskSession; coordinator?: string }) {
  const { run, busy, error } = useWrite();
  const { text, setText, sending, done } = useKeptText(`task:${slug}:${task.id}`);
  /** What the last send did, read from the task the host handed back (design/delivery.ts). */
  const [sent, setSent] = useState<WorkerOutcome | null>(null);
  // A second Enter or tap before the page redraws sends nothing: no duplicate note, no second launch.
  const inFlight = useRef(false);
  const live = session.running;
  // A queued note's line belongs to the running worker; a start stays said while its attempt is the session's.
  useEffect(() => setSent((s) => (s?.kind === "started" && s.attemptId === session.attemptId ? s : null)), [live, session.attemptId]);
  // A running task's refusal still reads "running": check running first.
  if (!live && session.resumeRefusal) {
    return (
      <p className="t-small" data-delivery="blocked" style={{ margin: 0 }}>
        {recipientWords({ kind: "blocked", name: who, why: session.resumeRefusal })}
      </p>
    );
  }
  const send = async () => {
    const t = text.trim();
    if (!t || busy || inFlight.current) return;
    inFlight.current = true;
    // Kept on this device until the host has it, even if the page closes mid-send.
    sending(t);
    setText("");
    setSent(null);
    try {
      const after = await run((s) => s.resumeTask(slug, task.id, t));
      if (!after) setText((now) => (now.trim() ? `${t}\n\n${now}` : t));
      else setSent(workerOutcome(task, after));
    } finally {
      done();
      inFlight.current = false;
    }
  };
  const id = `resume-${task.id}`;
  const label = live ? `Tell ${who}` : `Ask ${who} to keep going`;
  const toLine = recipientWords(live ? { kind: "worker", name: who, coordinator } : { kind: "resume", name: who, coordinator });
  const sentWords = sent ? workerOutcomeWords(sent, who) : null;
  const taskHref = href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } });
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
          {live ? "Send note" : "Resume"}
        </button>
      </form>
      {/* Who gets it, before it is sent: the worker directly (a note) or its stopped session (a new attempt), never Rowan. */}
      <p id={`${id}-hint`} className="t-small" data-recipient={live ? "worker" : "resume"} style={{ margin: 0 }}>
        {toLine}
      </p>
      {/* What happened, only from the host's answer; the record it made is linked or drawn above. */}
      <p className="t-small" role="status" data-delivery={sent?.kind} style={{ margin: 0 }}>
        {sentWords}
        {sent?.kind === "started" && (
          <>
            {" "}
            <a href={taskHref}>Open the task</a>
          </>
        )}
        {sent?.kind === "queued" && (session.notes ? " Your note is above the field, marked Queued until it's read." : ` This host can't list notes, so it won't show when ${who} reads it.`)}
      </p>
      {error && (
        <div data-delivery="blocked">
          <Failed error={new Error(`Blocked: ${error.message}`)} />
        </div>
      )}
    </>
  );
}
