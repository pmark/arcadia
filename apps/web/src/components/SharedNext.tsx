import { withoutCode } from "../design/titles.ts";
import { useState, type ReactNode } from "react";
import { useBump, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import type { WorkNext } from "../contract/operator.ts";
import type { FitEnergy } from "../../../../src/loop/dayFit.ts";
import { consequenceWords, controlWords, effortWords, sharedView, waitWords, whyFirst } from "../design/sharedNext.ts";
import { focusFacts, focusOrder } from "../design/focusAdvice.ts";
import { ProjectNext } from "./ProjectNext.tsx";
import { Failed, Reading } from "./Reading.tsx";
import { priorityHref, ROTATION_UNAVAILABLE, useWorkPriority } from "./WorkPriority.tsx";

/**
 * The one next step Project and Focus both show, from the host's shared
 * order and status (GET /work-priority). Focus passes no `project` and speaks
 * for the portfolio; a Project page passes its slug. Exactly one primary
 * control: the top action, or the permitted move for the precise idle cause.
 * Reading it writes nothing; stale evidence offers only a fresh read.
 */
export function SharedNext({ project = null, pause = true, rows, children, budget }: {
  project?: string | null;
  /** A Project page's own rows and read, among the panels this draws there (ProjectNext.tsx). */
  rows?: ReactNode;
  children?: ReactNode;
  pause?: boolean;
  budget?: {
    available: number | null;
    setAvailable: (minutes: number | null) => void;
    energy: FitEnergy | null;
    setEnergy: (energy: FitEnergy | null) => void;
  };
}) {
  const priority = useWorkPriority();
  const bump = useBump();
  const { run, busy, error } = useWrite();
  const choiceWrite = useWrite();
  const [selection, setSelection] = useState("");
  if (priority.state === "reading" && !priority.data) return <Reading what="the next step" />;
  const data = priority.data;
  // An older host, or none yet: the views' own notices say so.
  if (!data) return null;
  const stale = priority.state === "error";
  const focus = project === null && budget && !stale ? focusOrder(data, budget.available, budget.energy) : null;
  const { advice, choice, chosen } = focus ?? {};
  const facts = advice?.pick ? focusFacts(advice.pick) : [];
  const missing = facts.flatMap(([label, value]) => value ? [] : [label]);
  const selected = data.ranked.some(({ id }) => id === selection) ? selection : "";
  const view = sharedView(focus ? { ...data, ranked: focus.ranked } : data, project);
  // Times are as of the host's read, so every device says the same.
  const now = Date.parse(data.observedAt ?? "") || Date.now();
  const status = view.status;
  const scope = view.top?.project ?? status?.project ?? null;
  const title = status?.title ?? scope;
  const nextControl = (next: WorkNext) => {
    if (stale || next.kind === "refresh") return <button type="button" className="btn btn-primary btn-wrap" onClick={bump}>{stale ? "Check again" : next.label}</button>;
    if (next.kind === "resume") return <button type="button" className="btn btn-primary btn-wrap" disabled={busy} onClick={() => void run((s) => s.setPaused(status!.project, false))}>{next.label}</button>;
    if (next.kind === "open-link") return <a className="btn btn-primary btn-wrap" href={next.url} target="_blank" rel="noreferrer">{next.label}</a>;
    if (next.kind === "open-task") return <a className="btn btn-primary btn-wrap" href={href({ name: "project", slug: status!.project, tab: "map", sheet: { kind: "task", id: next.taskId } })}>{next.label}</a>;
    return <a className="btn btn-primary btn-wrap" href={href({ name: "project", slug: status!.project, tab: "map", sheet: null })}>{next.label}</a>;
  };
  if (project) {
    return (
      <>
        <ProjectNext view={view} data={data} stale={stale} now={now} rows={rows} control={status || stale ? nextControl(status?.next ?? { kind: "refresh", label: "Check again", consequence: "" }) : null}>{children}</ProjectNext>
        {error && <Failed error={error} />}
      </>
    );
  }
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
            {view.moving.length ? view.moving.map((m) => `${m.project}: ${m.title}`).join(" · ") : "Nothing is running."}
          </dd>
        </div>
      </dl>
      {top ? (
        <div className="stack shared-top">
          <p className="t-label">{chosen ? "Your choice" : "Top action"}{` · ${title}`}</p>
          <a className="btn btn-primary btn-wrap" href={priorityHref(top)}>{top.title}</a>
          <p className="t-small">{controlWords(top)}</p>
          {focus?.choiceExceedsBudget && <p className="t-small">Your choice's recorded estimate exceeds this time budget.</p>}
          <dl className="shared-facts">
            <div><dt className="t-label">Wait</dt><dd>{waitWords(top, now)}</dd></div>
            {effortWords(top) && <div><dt className="t-label">Effort</dt><dd>{effortWords(top)}</dd></div>}
            <div><dt className="t-label">Consequence</dt><dd>{consequenceWords(top, now)}</dd></div>
          </dl>
          {!focus && <details className="shared-why">
            <summary>Why first?</summary>
            <ul className="t-small">{whyFirst(top, view.batch[0] ?? data.ranked[1]).map((line) => <li key={line}>{line}</li>)}</ul>
          </details>}
          {status && status.cause !== "action" && <p className="t-small" data-status={status.cause}>Also: {status.text}</p>}
        </div>
      ) : (
        <div className="stack shared-idle">
          <p className="t-label">{advice && data.ranked.length ? "Nothing fits this time budget" : stale ? "Couldn't refresh" : `Why nothing is next${title ? ` · ${title}` : ""}`}</p>
          {(!advice || data.ranked.length === 0) && <>
          <p className="shared-cause" data-status={stale ? "stale" : status?.cause}>
            {stale ? `This is the last read, from ${new Date(data.observedAt ?? now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Arcadia offers nothing to start or restart until a fresh read.` :
              status?.text ?? "Nothing is ready, and no project reported a status."}
          </p>
          {status || stale ? nextControl(status?.next ?? { kind: "refresh", label: "Check again", consequence: "" }) : null}
          <p className="t-small">{stale ? "Reads the host again. Nothing starts or restarts." : status?.next.consequence}</p>
          </>}
        </div>
      )}
      {budget && advice && (data.ranked.length > 0 || choice) && (
        <details className="shared-why">
          <summary>Why first?</summary>
          <div className="stack">
            {advice.pick && <p className="t-small">Arcadia recommends <a href={priorityHref(advice.pick)}>{withoutCode(advice.pick.title)}</a>.</p>}
            <p role="status">{advice.reason} {advice.energyReason}</p>
            {advice.pick && <>
              {advice.pick.explanation && <p className="t-small">{advice.pick.explanation}</p>}
              {facts.some(([, value]) => value) && <dl className="shared-facts">
                {facts.map(([label, value]) => value && <div key={label}><dt className="t-label">{label}</dt><dd>{value}</dd></div>)}
              </dl>}
              {missing.length > 0 && <p className="t-small">No record for {missing.map((label) => label.toLowerCase()).join(", ")}.</p>}
            </>}
            <label>
              Available energy
              <select className="select" value={budget.energy ?? ""} onChange={(event) => {
                const value = event.target.value;
                budget.setEnergy(value === "usual" || value === "low" ? value : null);
              }}>
                <option value="">Unknown</option>
                <option value="usual">Usual</option>
                <option value="low">Low</option>
              </select>
            </label>
            <label>
              Time available for this block
              <select className="select" value={budget.available ?? ""} onChange={(event) => budget.setAvailable(event.target.value ? Number(event.target.value) : null)}>
                <option value="">No time limit</option>
                {[5, 15, 30, 60].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
              </select>
            </label>
            {choice && <p className="t-small" role="status">{chosen ? `Your choice, “${withoutCode(chosen.title)}”, stays first until you change it.` :
              `Your choice, “${withoutCode(choice.title)}”, is still saved. It isn't available in Focus right now.`}</p>}
            {data.ranked.length > 0 && (
              <form className="stack" onSubmit={(event) => {
                event.preventDefault();
                if (selected) void choiceWrite.run((source) => source.setFocusChoice!(selected));
              }}>
                <label>
                  Your first step
                  <select className="select" value={selected} onChange={(event) => setSelection(event.target.value)}>
                    <option value="">Choose work</option>
                    {data.ranked.map((work) => <option key={work.id} value={work.id}>{withoutCode(work.title)} · {data.statuses?.find(({ project }) => project === work.project)?.title ?? work.project}</option>)}
                  </select>
                </label>
                <button type="submit" className="btn" disabled={!selected || choiceWrite.busy}>Keep my choice first</button>
              </form>
            )}
            {choice && <button type="button" className="btn" disabled={choiceWrite.busy} onClick={() => void choiceWrite.run((source) => source.setFocusChoice!(null))}>Release my choice</button>}
          </div>
        </details>
      )}
      {choiceWrite.error && <Failed error={choiceWrite.error} />}
      {view.batch.length > 0 && !stale && (
        <div className="stack">
          <p className="t-label">Next steps</p>
          <ol className="shared-batch t-small" aria-label="Next steps">
            {view.batch.map((item) => <li key={item.id}><a href={priorityHref(item)}>{item.title}</a></li>)}
          </ol>
        </div>
      )}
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
