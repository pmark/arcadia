/**
 * Activity's "In coding agents" section: sessions opened directly in Claude
 * Code, Codex or OpenCode (src/loop/directSessions.ts), beside the loop's own
 * workers. Each row names the Project, purpose, agent and role, phase, state
 * and last evidence, and the linked work when there is one. Below them, the
 * coverage gaps: which agents aren't watched or can't be found on this host,
 * and which sessions aren't linked, with the operator's two acts: watching
 * (consent) and linking. Neither grants a session anything.
 */
import { withoutCode } from "../design/titles.ts";
import { useState } from "react";
import type { ActivityQuery, AgentCoverage, DirectSessionView, ProjectSummary, SessionLink } from "../contract/operator.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Clamp } from "../components/Clamp.tsx";
import { Failed, Stale } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { SESSION_HEADING, SESSION_STATUS, earlierWords, evidenceWords, sessionStateWords, sessionsSentence, splitRecent } from "../design/directSessions.ts";
import { glanceSpan } from "../design/activity.ts";
import { ActivityItem } from "../components/ActivityItem.tsx";

export function ActivitySessions({ projects, query, now }: { projects: ProjectSummary[]; query: ActivityQuery; now: number }) {
  const read = useRead("directSessions", (s) => s.directSessions?.() ?? Promise.resolve(null));
  const { run, busy, error } = useWrite();
  if (read.state === "ready" && read.data === null) return null; // An older host: nothing to show.
  const view = read.data;
  const sessions = (view?.sessions ?? []).filter((s) => (!query.project || s.project === query.project) && (!query.agent || s.name === query.agent));
  const { recent, earlier } = splitRecent(sessions, now);
  const link = (input: SessionLink) => void run((src) => src.linkSession!(input));
  const open = sessions.filter((s) => s.state !== "ended").length;
  const row = (s: DirectSessionView) => (
    <li key={s.key}>
      <SessionRow session={s} projects={projects} now={now} busy={busy} link={link} />
    </li>
  );
  return (
    <section className="panel stack activity-section" aria-labelledby="activity-sessions">
      <div className="row activity-section-head">
        <h2 id="activity-sessions" className="t-heading grow">In coding agents</h2>
        {open > 0 && <span className="count" data-tone="quiet" aria-hidden="true">{open}</span>}
      </div>
      <Stale read={read} />
      {!view ? (
        read.state === "error" ? <Failed error={read.error} /> : <p className="t-small muted">Looking for sessions…</p>
      ) : (
        <>
          {/* The count is in the head; the sentence says it whole to a screen reader, or stands alone when nothing is listed. */}
          <p className={recent.length ? "sr-only" : "t-small muted"}>{sessionsSentence(sessions)}</p>
          {recent.length > 0 && <ul className="activity-rows">{recent.map(row)}</ul>}
          {earlier.length > 0 && (
            <>
              {/* Folded, never removed: a screen reader and find-in-page still reach the earlier sessions. */}
              <details className="activity-earlier">
                <summary className="node plans-fold activity-fold">
                  <StatusGlyph status="idle" size="md" label="Earlier" still />
                  <span className="grow t-small">{earlierWords(earlier.length)}</span>
                  <span className="chevron" aria-hidden="true" />
                </summary>
                <ul className="activity-rows">{earlier.map(row)}</ul>
              </details>
            </>
          )}
          <details className="activity-item activity-coverage">
            <summary className="activity-item-line">
              <StatusGlyph status={view.gaps.length ? "unknown" : "done"} size="md" label={view.gaps.length ? "Gaps" : "All visible"} still />
              <span className="step-line">
                <h3 id="activity-coverage" className="step-title">What Arcadia can't see</h3>
              </span>
              {view.gaps.length ? <span className="count" data-tone="quiet" aria-hidden="true">{view.gaps.length}</span> : <span aria-hidden="true" />}
              <span className="chevron" aria-hidden="true" />
            </summary>
            <div className="stack activity-detail t-small">
              {view.gaps.length ? (
                <ul className="activity-gaps">{view.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
              ) : <p>Every coding agent is watched, and every session is linked to work.</p>}
              <p className="muted">
                Watching finds a session from its own files: its folder, Git branch and times, never its words. A session can report its purpose with <code>arcadia loop sessions report</code>. Neither watching nor linking lets a session run anything.
              </p>
            </div>
          </details>
          {/* The operator's consent stays in sight, never folded away. */}
          <ul className="row activity-watch" aria-label="Watching">
            {view.coverage.map((c) => (
              <li key={c.agent}><WatchButton coverage={c} busy={busy} onWatch={(on) => void run((src) => src.watchSessions!(c.agent, on))} /></li>
            ))}
          </ul>
          {error && <p className="t-small" role="alert">{error.message}</p>}
        </>
      )}
    </section>
  );
}

function WatchButton({ coverage, busy, onWatch }: { coverage: AgentCoverage; busy: boolean; onWatch: (on: boolean) => void }) {
  const on = coverage.watch === "on";
  return (
    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onWatch(!on)}>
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
  const project = projects.find((p) => p.slug === s.project) ?? null;
  const task = project && s.taskId ? [...(project.activeTasks ?? []), ...(project.recentTasks ?? [])].find((t) => t.id === s.taskId) : null;
  const quiet = glanceSpan(s.lastEvidenceAt, now);
  return (
    <ActivityItem
      group="activity-sessions"
      state={s.state}
      status={SESSION_STATUS[s.state]}
      statusWord={SESSION_HEADING[s.state]}
      project={project}
      projectTitle={`${project?.title ?? s.project ?? "Outside any Project"} · ${s.name}`}
      title={s.purpose ?? "Purpose unknown"}
      glance={quiet && quiet !== "now" ? quiet : null}
    >
      <p>
        {s.name} · {s.role ? `Role: ${s.role}` : "Role unknown"} · Opened directly{s.branch ? ` · Branch ${s.branch}` : ""}
      </p>
      <p>
        {sessionStateWords(s, now)} · {s.phase ? `Phase: ${s.phase}` : "Phase unknown"}
      </p>
      <p className="muted">{evidenceWords(s, now)}</p>
      {s.result && (
        <div className="activity-output">
          <span className="t-label">Result</span>
          <Clamp lines={2}><q>{s.result}</q></Clamp>
        </div>
      )}
      <div className="activity-links">
        {s.project && s.taskId ? (
          <a className="btn btn-quiet btn-sm" href={href({ name: "project", slug: s.project, tab: "map", sheet: { kind: "task", id: s.taskId } })} aria-label={`Work: ${withoutCode(task?.title ?? s.taskId)}`}>Work</a>
        ) : <span className="muted">Not linked to work</span>}
        {/* Keyed by the stored link, so a link changed elsewhere resets the form instead of being overwritten. */}
        <LinkForm key={`${s.project ?? ""}|${s.taskId ?? ""}`} session={s} projects={projects} busy={busy} link={link} />
      </div>
    </ActivityItem>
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
    <details className="activity-link-form">
      <summary className="btn btn-quiet btn-sm">{session.linkedBy === "operator" ? "Change link" : "Link to work"}</summary>
      <form
        className="activity-filters"
        onSubmit={(e) => {
          e.preventDefault();
          if (slug) link({ key: session.key, project: slug, taskId: taskId || null });
        }}
      >
        <label className="activity-filter" htmlFor={`${id}-project`}>
          <span className="t-label">Project</span>
          <select className="select" id={`${id}-project`} value={slug} onChange={(e) => { setSlug(e.target.value); setTaskId(""); }}>
            <option value="">Choose a Project</option>
            {projects.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}
          </select>
        </label>
        <label className="activity-filter" htmlFor={`${id}-task`}>
          <span className="t-label">Task</span>
          <select className="select" id={`${id}-task`} value={taskId} onChange={(e) => setTaskId(e.target.value)} disabled={!project}>
            <option value="">The Project only</option>
            {tasks.map((t) => <option key={t.id} value={t.id}>{withoutCode(t.title)}</option>)}
          </select>
        </label>
        <button type="submit" className="btn btn-primary activity-link-submit" disabled={busy || !slug}>Link this session</button>
      </form>
    </details>
  );
}
