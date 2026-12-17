/**
 * Activity's "In coding agents" section: sessions opened directly in Claude
 * Code, Codex or OpenCode (src/loop/directSessions.ts), beside the loop's own
 * workers. Each row names the Project, purpose, agent and role, phase, state
 * and last evidence, and the linked work when there is one. Below them, the
 * coverage gaps: which agents aren't watched or can't be found on this host,
 * and which sessions aren't linked, with the operator's two acts: watching
 * (consent) and linking. Neither grants a session anything.
 */
import { useState } from "react";
import type { ActivityQuery, AgentCoverage, DirectSessionView, ProjectSummary, SessionLink } from "../contract/operator.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Stale } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { SESSION_HEADING, SESSION_STATUS, earlierWords, evidenceWords, sessionStateWords, sessionsSentence, splitRecent } from "../design/directSessions.ts";

export function ActivitySessions({ projects, query, now }: { projects: ProjectSummary[]; query: ActivityQuery; now: number }) {
  const read = useRead("directSessions", (s) => s.directSessions?.() ?? Promise.resolve(null));
  const { run, busy, error } = useWrite();
  if (read.state === "ready" && read.data === null) return null; // An older host: nothing to show.
  const view = read.data;
  const sessions = (view?.sessions ?? []).filter((s) => (!query.project || s.project === query.project) && (!query.agent || s.name === query.agent));
  const { recent, earlier } = splitRecent(sessions, now);
  const link = (input: SessionLink) => void run((src) => src.linkSession!(input));
  return (
    <section className="stack" aria-labelledby="activity-sessions">
      <h2 id="activity-sessions" className="t-heading">In coding agents</h2>
      <Stale read={read} />
      {!view ? (
        read.state === "error" ? <Failed error={read.error} /> : <p className="panel t-small">Looking for sessions…</p>
      ) : (
        <>
          <p className="t-body">{sessionsSentence(sessions)}</p>
          {recent.length > 0 && (
            <ul className="activity-rows">
              {recent.map((s) => (
                <li key={s.key}>
                  <SessionRow session={s} projects={projects} now={now} busy={busy} link={link} />
                </li>
              ))}
            </ul>
          )}
          {earlier.length > 0 && (
            <details className="panel">
              <summary className="t-small">{earlierWords(earlier.length)}</summary>
              <ul className="activity-rows">
                {earlier.map((s) => (
                  <li key={s.key}>
                    <SessionRow session={s} projects={projects} now={now} busy={busy} link={link} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <section className="panel stack" aria-labelledby="activity-coverage">
            <h3 id="activity-coverage" className="t-heading">What Arcadia can't see</h3>
            {view.gaps.length ? (
              <ul className="t-small">{view.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
            ) : <p className="t-small">Every coding agent is watched, and every session is linked to work.</p>}
            <p className="t-small muted">
              Watching finds a session from its own files: its folder, Git branch and times, never its words. A session can report its purpose with <code>arcadia loop sessions report</code>. Neither watching nor linking lets a session run anything.
            </p>
            <ul className="row activity-watch" aria-label="Watching">
              {view.coverage.map((c) => (
                <li key={c.agent}><WatchButton coverage={c} busy={busy} onWatch={(on) => void run((src) => src.watchSessions!(c.agent, on))} /></li>
              ))}
            </ul>
            {error && <p className="t-small" role="alert">{error.message}</p>}
          </section>
        </>
      )}
    </section>
  );
}

function WatchButton({ coverage, busy, onWatch }: { coverage: AgentCoverage; busy: boolean; onWatch: (on: boolean) => void }) {
  const on = coverage.watch === "on";
  return (
    <button type="button" className="btn" disabled={busy} onClick={() => onWatch(!on)}>
      {on ? `Stop watching ${coverage.name}` : `Watch ${coverage.name} sessions`}
    </button>
  );
}

function SessionRow({ session: s, projects, now, busy, link }: {
  session: DirectSessionView;
  projects: ProjectSummary[];
  now: number;
  busy: boolean;
  link: (input: { key: string; project: string; taskId: string | null }) => void;
}) {
  const project = projects.find((p) => p.slug === s.project);
  const task = project && s.taskId ? [...(project.activeTasks ?? []), ...(project.recentTasks ?? [])].find((t) => t.id === s.taskId) : null;
  return (
    <article className="panel activity-row" data-state={s.state}>
      <h3 className="t-heading activity-row-head">
        <StatusGlyph status={SESSION_STATUS[s.state]} size="md" label={SESSION_HEADING[s.state]} />
        <span>
          <span className="activity-project t-small">{project?.title ?? s.project ?? "Outside any Project"}</span>
          <span className="activity-title">{s.purpose ?? "Purpose unknown"}</span>
        </span>
      </h3>
      <p className="t-small">
        {s.name} · {s.role ? `Role: ${s.role}` : "Role unknown"} · Opened directly{s.branch ? ` · Branch ${s.branch}` : ""}
      </p>
      <p className="t-small" data-unknown={s.state === "uncertain" ? "" : undefined}>
        {sessionStateWords(s, now)} · {s.phase ? `Phase: ${s.phase}` : "Phase unknown"}
      </p>
      <p className="t-small muted">{evidenceWords(s, now)}</p>
      {s.result && (
        <p className="t-small activity-output"><span className="muted">Result: </span><q>{s.result}</q></p>
      )}
      <p className="activity-links t-small">
        {s.project && s.taskId ? (
          <a href={href({ name: "project", slug: s.project, tab: "map", sheet: { kind: "task", id: s.taskId } })} aria-label={`Work: ${task?.title ?? s.taskId}`}>Work</a>
        ) : <span className="muted">Not linked to work</span>}
      </p>
      <LinkForm session={s} projects={projects} busy={busy} link={link} />
    </article>
  );
}

/** The operator's explicit link: a Project, and a task from its current or recent work. */
function LinkForm({ session, projects, busy, link }: {
  session: DirectSessionView;
  projects: ProjectSummary[];
  busy: boolean;
  link: (input: { key: string; project: string; taskId: string | null }) => void;
}) {
  const [slug, setSlug] = useState(session.project ?? "");
  const [taskId, setTaskId] = useState(session.taskId ?? "");
  const project = projects.find((p) => p.slug === slug);
  const tasks = project ? [...(project.activeTasks ?? []), ...(project.recentTasks ?? [])].filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i) : [];
  const id = `link-${session.key.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  return (
    <details>
      <summary className="t-small">{session.linkedBy === "operator" ? "Change link" : "Link to work"}</summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (slug) link({ key: session.key, project: slug, taskId: taskId || null });
        }}
      >
        <label htmlFor={`${id}-project`}>Project</label>
        <select id={`${id}-project`} value={slug} onChange={(e) => { setSlug(e.target.value); setTaskId(""); }}>
          <option value="">Choose a Project</option>
          {projects.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}
        </select>
        <label htmlFor={`${id}-task`}>Task</label>
        <select id={`${id}-task`} value={taskId} onChange={(e) => setTaskId(e.target.value)} disabled={!project}>
          <option value="">The Project only</option>
          {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
        <button type="submit" className="btn" disabled={busy || !slug}>Link this session</button>
      </form>
    </details>
  );
}
