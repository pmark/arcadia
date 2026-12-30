import { useEffect, useRef, useState } from "react";
import { useRead, useRefreshEvery, useWrite } from "../client/data.tsx";
import { ProjectMark } from "../components/ActivityItem.tsx";
import { StatusPair } from "../components/StatusGlyph.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { threadHref } from "../contract/names.ts";
import type { ProjectSummary, ScheduleChange, ScheduledWork } from "../contract/operator.ts";

const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (value: number) => String(value).padStart(2, "0");
const unavailable = "Scheduled work needs a connected host.";

export function ScheduledPage() {
  const jobs = useRead("scheduled", (source) => source.scheduledWork?.() ?? Promise.reject(new Error(unavailable)));
  const portfolio = useRead("portfolio", (source) => source.portfolio());
  const [editing, edit] = useState<string | null>(null);
  useRefreshEvery(15_000, true);
  const order = (job: ScheduledWork) => job.nextAt ? 0 : job.paused ? 1 : 2;
  const rows = [...(jobs.data ?? [])].sort((a, b) => order(a) - order(b) || (a.nextAt ?? "").localeCompare(b.nextAt ?? ""));
  return <div className="panel stack">
    <h1 className="t-title">Scheduled work</h1>
    {!jobs.data ? jobs.state === "error" ? <Failed error={jobs.error} /> : <Reading what="scheduled work" /> : <>
      <Stale read={jobs} />
      {rows.length ? rows.map((job) => {
        const key = `${job.project}/${job.id}`;
        return <ScheduleRow job={job} key={key} project={portfolio.data?.projects.find((p) => p.slug === job.project)}
          editing={editing === key} edit={(open) => edit(open ? key : null)} />;
      }) : <p className="muted">No scheduled work yet.</p>}
    </>}
  </div>;
}

function ScheduleRow({ job, project, editing, edit }: {
  job: ScheduledWork; project?: ProjectSummary; editing: boolean; edit: (open: boolean) => void;
}) {
  const write = useWrite();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (editing) form.current?.scrollIntoView({ block: "nearest" });
  }, [editing]);
  const { time, last, paused, revision } = job;
  const once = job.cadence === "once";
  const day = once ? time.day : job.cadence === "daily" ? "day" : days[new Date(time.day).getUTCDay()];
  const clock = `${pad(time.hour)}:${pad(time.minute)}`;
  const next = job.nextAt ? new Date(job.nextAt) : null;
  const zone = { timeZone: job.timeZone };
  const active = !job.stopped && (paused || !!next);
  const label = job.stopped ? "Stopped" : paused ? "Paused" : job.running ? (next ? "Running · Next" : "Running") : next ? "Next" : "Finished";
  const status = job.stopped || paused ? "idle" : job.running ? "working" : next ? "waiting" : "done";
  const change = (input: ScheduleChange | { action: "stop" }) => void write.run(async (source) => {
    if (input.action === "stop") {
      if (!source.stopSchedule) throw new Error(unavailable);
      await source.stopSchedule(job.project, job.id);
    } else {
      if (!source.changeSchedule) throw new Error(unavailable);
      await source.changeSchedule(job.project, job.id, input);
    }
    edit(false);
  });
  return <article className="panel-sunken stack" aria-label={`${job.projectTitle} · ${job.title}`}
    style={{ overflowWrap: "anywhere", gap: "var(--space-gap-tight)" }}>
    <div className="spread">
      <div className="row">
        {project && <ProjectMark project={project} />}
        <div>
          <div className="t-small muted">{job.projectTitle} · {once ? "One-time" : day === "day" ? "Daily" : `Every ${day}`}{job.reminder ? " reminder" : ""}</div>
          <h2 className="t-heading">{job.title}</h2>
        </div>
      </div>
      <div className="row row-wrap t-label" role="status">
        <StatusPair status={status} word={label} />
        {next && <time dateTime={next.toISOString()} title={next.toLocaleString("en-US", { ...zone, dateStyle: "full", timeStyle: "long" })}>
          {next.toLocaleString("en-US", { ...zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
        </time>}
      </div>
    </div>
    <div className="spread">
      <div className="t-small">
        {last ? <><span className="muted">{last.status === "failed" ? `Failed${job.failures > 1 ? ` × ${job.failures}` : ""}` : last.status === "needs-you" ? "Waiting" : "Last"} · </span>{last.summary || last.status}</> :
          <span className="muted">{job.running ? "First run" : "Hasn’t run yet"}</span>}
      </div>
      <div className="row-tight">
        {last && !last.quiet && <a className="btn btn-quiet" aria-label={`Thread for ${job.title}`} href={threadHref(job.project, { kind: "task", id: last.id })}>Thread</a>}
        {active && <>
          <button className="btn" disabled={write.busy} onClick={() => change({ action: paused ? "resume" : "pause", revision })}>{paused ? "Resume" : "Pause"}</button>
          <button className="btn" disabled={write.busy} aria-expanded={editing} onClick={() => edit(!editing)}>Change</button>
          <button className="btn btn-quiet" aria-label={`Stop future runs of ${job.title}`} disabled={write.busy} onClick={() => change({ action: "stop" })}>Stop</button>
        </>}
      </div>
    </div>
    {active && editing && <form ref={form} className="row row-wrap" key={revision} style={{ alignItems: "end" }} onSubmit={(e) => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      change({ action: "change", day: String(values.get("day")), clock: String(values.get("clock")), revision });
    }}>
      <label className="stack t-label">{once ? "Date" : "Repeat"}
        {once ? <input className="select" type="date" name="day" defaultValue={day} required /> :
          <select className="select" name="day" defaultValue={day}>
            <option value="day">Daily</option>
            {days.map((d) => <option key={d} value={d}>Every {d}</option>)}
          </select>}
      </label>
      <label className="stack t-label">Time · {job.timeZone}
        <input className="select" type="time" name="clock" defaultValue={clock} required />
      </label>
      <button className="btn btn-primary" disabled={write.busy}>{paused ? "Save paused" : "Save"}</button>
      <button className="btn btn-quiet" type="button" onClick={() => edit(false)}>Cancel</button>
    </form>}
    {write.error && <Failed error={write.error} />}
  </article>;
}
