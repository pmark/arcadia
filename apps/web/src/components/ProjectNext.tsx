import type { ReactNode } from "react";
import { href } from "../client/router.ts";
import type { RankedWork, WorkPriority } from "../contract/operator.ts";
import { dueWords, plainReason, effortWords, consequenceWords, controlWords, type SharedView, waitWords, whyFirst } from "../design/sharedNext.ts";
import { plainTitle } from "../views/one.ts";
import { withoutCode } from "../design/titles.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { TapFold, TapRow } from "./TapRow.tsx";
import { priorityHref, ROTATION_UNAVAILABLE } from "./WorkPriority.tsx";

/** A title longer than this is set a size smaller, so it stays a few lines. */
const LONG_TITLE = 48;
const titleSize = (title: string) => (title.length > LONG_TITLE ? "t-title" : "t-display");

/**
 * A Project page's top (docs/design/project-compass.md, "How it looks"): one
 * step set large with one press, then the goal and what is moving, then what
 * is rarely needed, a row each. The facts are the ones Focus shows
 * (components/SharedNext.tsx): same read, same order, same cause.
 */
export function ProjectNext({ project, view, data, stale, now, control, rows, children }: {
  /** The Project this page shows, whatever the read says about it. */
  project: string;
  view: SharedView;
  data: WorkPriority;
  /** The last read failed: nothing here can be acted on but a fresh one. */
  stale: boolean;
  now: number;
  /** The one permitted move while nothing is next. */
  control: ReactNode;
  /** More ways on, after the conversation and the vision. */
  rows?: ReactNode;
  /** Arcadia's read and its other moves. */
  children?: ReactNode;
}) {
  const { status } = view;
  const top = stale ? null : view.top;
  const milestone = status?.milestone;
  return (
    <section className="shared-next project-next" aria-label="Do this next" data-work-revision={view.revision} data-cause={stale ? "stale" : status?.cause}>
      <div className="panel project-card">{top ? <Top top={top} view={view} now={now} /> : (
        <>
          <h2 className="t-title shared-cause" data-status={stale ? "stale" : status?.cause}>
            {stale ? `This is the last read, from ${new Date(data.observedAt ?? now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Arcadia offers nothing to start or restart until a fresh read.` :
              status?.text ?? "Nothing is ready, and this project reported no status."}
          </h2>
          <p className="project-why">{stale ? "Reads the host again. Nothing starts or restarts." : status?.next.consequence}</p>
          {control}
          <Around view={view} stale={stale} />
        </>
      )}</div>
      <div className="panel project-card">
        <div className="project-goal">
          <h2 className={milestone ? "t-title" : "t-heading"}><span className="sr-only">Milestone: </span>{milestone ? milestone.title : "No milestone in motion"}</h2>
          {milestone && milestone.total > 0 && (
            <div className="row compass-progress">
              <span className="compass-bar grow" role="progressbar" aria-label="Steps finished" aria-valuemin={0} aria-valuemax={milestone.total} aria-valuenow={milestone.done}><span style={{ width: `${Math.round((milestone.done / milestone.total) * 100)}%` }} /></span>
              <span className="t-heading">{milestone.done} of {milestone.total} steps</span>
            </div>
          )}
        </div>
        <div className="project-moving">
          <p className="sr-only">Moving</p>
          {view.moving.length ? view.moving.map((m) => <p key={m.taskId} className="row"><StatusGlyph status="working" size="md" /><a className="grow" href={href({ name: "project", slug: project, tab: "map", sheet: { kind: "task", id: m.taskId } })}>{withoutCode(m.title)}</a></p>) : <p>Nothing is running here.</p>}
        </div>
      </div>
      <nav className="panel tap-rows" aria-label="Also here">
        {rows}
        {children}
        <TapRow to={href({ name: "project", slug: project, tab: "history", sheet: null })}>Conversation so far</TapRow>
        <TapRow to={href({ name: "vision", project })}>Vision</TapRow>
      </nav>
    </section>
  );
}

/** What Focus says around a project's own step, said whether or not it has one. */
function Around({ view, stale }: { view: SharedView; stale: boolean }) {
  return (
    <>
      {view.elsewhere && !stale && <p>Another project's step frees more work: <a href={priorityHref(view.elsewhere)}>{withoutCode(view.elsewhere.title)}</a></p>}
      {!view.rotationAvailable && <p>{ROTATION_UNAVAILABLE}</p>}
    </>
  );
}

/** The step, why it is here in one line, and its press. The record behind it is one row away. */
function Top({ top, view, now }: { top: RankedWork; view: SharedView; now: number }) {
  const { status } = view;
  const title = plainTitle(top.title);
  const effort = effortWords(top);
  const why = [view.why ?? plainReason(top.explanation), view.why ? null : dueWords(top, now)].filter(Boolean).join(" ");
  return (
    <div className="shared-top">
      <h2 className={`${titleSize(title)} shared-title`}>{title}</h2>
      {why && <p className="project-why">{why}</p>}
      {effort && <p className="t-heading">{effort.replace(/, by its instructions$/, "")}</p>}
      <a className="btn btn-primary btn-large" href={priorityHref(top)}>{top.target.kind === "card" ? "Answer it" : "Do this now"}</a>
      <TapFold title="Why this, and what comes next" className="shared-why">
        <dl className="shared-facts">
          <div><dt>Wait</dt><dd>{waitWords(top, now)}</dd></div>
          {effort && <div><dt>Effort</dt><dd>{effort}</dd></div>}
          <div><dt>Consequence</dt><dd>{consequenceWords(top, now)}</dd></div>
        </dl>
        <ul>{whyFirst(top, view.passed).map((line) => <li key={line}>{line}</li>)}</ul>
        <p>{controlWords(top)}</p>
        {view.batch.length > 0 && (
          <div>
            <h3 className="t-heading">Next steps</h3>
            <ol className="tap-list" aria-label="Next steps">{view.batch.map((item) => <li key={item.id}><TapRow to={priorityHref(item)}>{withoutCode(item.title)}</TapRow></li>)}</ol>
          </div>
        )}
        {status && status.cause !== "action" && <p data-status={status.cause}>Also: {status.text}</p>}
        {view.movingElsewhere.length > 0 && <p>Running in other projects: {view.movingElsewhere.map((m) => `${m.project}: ${m.title}`).join(" · ")}</p>}
        <Around view={view} stale={false} />
      </TapFold>
    </div>
  );
}
