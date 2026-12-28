import { useBump, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import type { WorkNext } from "../contract/operator.ts";
import { consequenceWords, controlWords, effortWords, sharedView, waitWords, whyFirst } from "../design/sharedNext.ts";
import { Failed, Reading } from "./Reading.tsx";
import { priorityHref, ROTATION_UNAVAILABLE, useWorkPriority } from "./WorkPriority.tsx";

/**
 * The one next step Project and Focus both show, from the host's shared
 * order and status (GET /work-priority). Focus passes no `project` and speaks
 * for the portfolio; a Project page passes its slug. Exactly one primary
 * control: the top action, or the permitted move for the precise idle cause.
 * Reading it writes nothing; stale evidence offers only a fresh read.
 */
export function SharedNext({ project = null, pause = true }: { project?: string | null; pause?: boolean }) {
  const priority = useWorkPriority();
  const bump = useBump();
  const { run, busy, error } = useWrite();
  if (priority.state === "reading" && !priority.data) return <Reading what="the next step" />;
  const data = priority.data;
  // An older host, or none yet: the views' own notices say so.
  if (!data) return null;
  const view = sharedView(data, project);
  const stale = priority.state === "error";
  // Times are as of the host's read, so every device says the same.
  const now = Date.parse(data.observedAt ?? "") || Date.now();
  const status = view.status;
  const scope = project ?? view.top?.project ?? status?.project ?? null;
  const title = status?.title ?? scope;
  const nextControl = (next: WorkNext) => {
    if (stale || next.kind === "refresh") return <button type="button" className="btn btn-primary btn-wrap" onClick={bump}>{stale ? "Check again" : next.label}</button>;
    if (next.kind === "resume") return <button type="button" className="btn btn-primary btn-wrap" disabled={busy} onClick={() => void run((s) => s.setPaused(status!.project, false))}>{next.label}</button>;
    if (next.kind === "open-link") return <a className="btn btn-primary btn-wrap" href={next.url} target="_blank" rel="noreferrer">{next.label}</a>;
    if (next.kind === "open-task") return <a className="btn btn-primary btn-wrap" href={href({ name: "project", slug: status!.project, tab: "map", sheet: { kind: "task", id: next.taskId } })}>{next.label}</a>;
    return <a className="btn btn-primary btn-wrap" href={href({ name: "project", slug: status!.project, tab: "map", sheet: null })}>{next.label}</a>;
  };
  const top = stale ? null : view.top;
  return (
    <section className="panel next-up stack shared-next" aria-label="Do this next" data-work-revision={view.revision} data-cause={stale ? "stale" : status?.cause}>
      <dl className="shared-facts">
        <div>
          <dt className="t-label">Milestone</dt>
          <dd>{status?.milestone ? `${status.milestone.title} · ${status.milestone.done} of ${status.milestone.total} steps` : "No milestone in motion"}</dd>
        </div>
        <div>
          <dt className="t-label">Moving</dt>
          <dd>
            {view.moving.length ? view.moving.map((m) => project ? m.title : `${m.project}: ${m.title}`).join(" · ") : project ? "Nothing is running here." : "Nothing is running."}
            {view.movingElsewhere.length > 0 && <span className="t-small"> Elsewhere: {view.movingElsewhere.map((m) => `${m.project}: ${m.title}`).join(" · ")}</span>}
          </dd>
        </div>
      </dl>
      {top ? (
        <div className="stack shared-top">
          <p className="t-label">Top action{project ? "" : ` · ${title}`}</p>
          <a className="btn btn-primary btn-wrap" href={priorityHref(top)}>{top.title}</a>
          <p className="t-small">{controlWords(top)}</p>
          <dl className="shared-facts">
            <div><dt className="t-label">Wait</dt><dd>{waitWords(top, now)}</dd></div>
            {effortWords(top) && <div><dt className="t-label">Effort</dt><dd>{effortWords(top)}</dd></div>}
            <div><dt className="t-label">Consequence</dt><dd>{consequenceWords(top, now)}</dd></div>
          </dl>
          <details className="shared-why">
            <summary>Why first?</summary>
            <ul className="t-small">{whyFirst(top, view.batch[0] ?? (project ? undefined : data.ranked[1])).map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
          {status && status.cause !== "action" && <p className="t-small" data-status={status.cause}>Also: {status.text}</p>}
        </div>
      ) : (
        <div className="stack shared-idle">
          <p className="t-label">{stale ? "Couldn't refresh" : `Why nothing is next${project || !title ? "" : ` · ${title}`}`}</p>
          <p className="shared-cause" data-status={stale ? "stale" : status?.cause}>
            {stale ? `This is the last read, from ${new Date(data.observedAt ?? now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Arcadia offers nothing to start or restart until a fresh read.` :
              status?.text ?? "Nothing is ready, and no project reported a status."}
          </p>
          {status || stale ? nextControl(status?.next ?? { kind: "refresh", label: "Check again", consequence: "" }) : null}
          <p className="t-small">{stale ? "Reads the host again. Nothing starts or restarts." : status?.next.consequence}</p>
        </div>
      )}
      {view.batch.length > 0 && !stale && (
        <div className="stack">
          <p className="t-label">Next steps</p>
          <ol className="shared-batch t-small" aria-label="Next steps">
            {view.batch.map((item) => <li key={item.id}><a href={priorityHref(item)}>{item.title}</a></li>)}
          </ol>
        </div>
      )}
      {view.elsewhere && !stale && <p className="t-small">Unblock more work elsewhere · <a href={priorityHref(view.elsewhere)}>{view.elsewhere.title}</a></p>}
      {!stale && view.alerts.map((a) => <p key={a.project} className="t-small" data-alert={a.cause}>{a.title}: {a.text}</p>)}
      {!view.rotationAvailable && <p className="t-small">{ROTATION_UNAVAILABLE}</p>}
      <nav className="row shared-also t-small" aria-label="Also here">
        {scope && <a href={href({ name: "project", slug: scope, tab: "history", sheet: null })}>Conversation</a>}
        <a href={href(scope ? { name: "vision", project: scope } : { name: "vision" })}>Vision</a>
        {pause && status && (
          // Resume waits for a fresh read on stale evidence (a failed refresh or the host's own stale status). Pause only stops starts, so it stays.
          <button type="button" className="btn btn-quiet" aria-pressed={status.paused} disabled={busy || (status.paused && (stale || status.cause === "stale"))} onClick={() => void run((s) => s.setPaused(status.project, !status.paused))}>
            {status.paused ? `Resume ${status.title}` : `Pause ${status.title}`}
          </button>
        )}
      </nav>
      {error && <Failed error={error} />}
    </section>
  );
}
