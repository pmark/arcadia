import { useRead, useRefreshEvery, useWrite } from "../client/data.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { threadHref } from "../contract/names.ts";
import type { ScheduledWork } from "../contract/operator.ts";

export function ScheduledPage() {
  const jobs = useRead("scheduled", (source) => source.scheduledWork?.() ?? Promise.reject(new Error("Scheduled work needs a connected host.")));
  useRefreshEvery(15_000, true);
  return <div className="stack">
    <header className="row panel"><h1 className="t-title grow">Scheduled work</h1></header>
    {!jobs.data ? jobs.state === "error" ? <Failed error={jobs.error} /> : <Reading what="scheduled work" /> : <>
      <Stale read={jobs} />
      {jobs.data.length ? jobs.data.map((job) => <ScheduleRow job={job} key={`${job.project}/${job.id}`} />) : <p className="panel">No scheduled work yet.</p>}
    </>}
  </div>;
}

function ScheduleRow({ job }: { job: ScheduledWork }) {
  const stop = useWrite();
  const next = job.nextAt && new Intl.DateTimeFormat("en-US", {
    timeZone: job.timeZone, weekday: "long", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
  }).format(new Date(job.nextAt));
  return <section className="panel stack" style={{ overflowWrap: "anywhere" }}>
    <h2 className="t-heading">{job.title}</h2>
    <p className="t-small muted">{job.projectTitle} · {job.cadence === "daily" ? "Daily" : job.cadence === "weekly" ? "Weekly" : "Once"}{job.reminder ? " reminder" : ""}</p>
    <p>Next: {job.stopped ? "Stopped" : next ?? "No further runs"}</p>
    <p>Last: {job.last ? <a href={threadHref(job.project, { kind: "task", id: job.last.id })}>{job.last.summary ?? job.last.status.replaceAll("-", " ")}</a> : "Hasn't run yet"}</p>
    {!job.stopped && job.nextAt && <div><button className="btn" type="button" aria-label={`Stop future runs of ${job.title}`} disabled={stop.busy} onClick={() => void stop.run(async (source) => {
      if (!source.stopSchedule) throw new Error("Scheduled work needs a connected host.");
      await source.stopSchedule(job.project, job.id);
    })}>Stop</button></div>}
    {stop.error && <Failed error={stop.error} />}
  </section>;
}
