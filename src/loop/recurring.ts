import { addPlan, addTask, newId } from "./model.js";
import { readSchedule, scheduleMoment, type ScheduleTime } from "./recurringTime.js";
import type { LoopStore } from "./store.js";
import type { LoopProject } from "./types.js";

export interface Schedule {
  id: string;
  requestId: string;
  words: string;
  clarification?: string;
  title: string;
  reminder: boolean;
  time: ScheduleTime;
  nextAt: string | null;
  stopped?: true;
  latestTask?: string;
}

export function saveSchedule(store: LoopStore, slug: string, requestId: string, words: string, now: Date, clarification?: string): string | null {
  const project = store.requireProject(slug);
  const parsed = readSchedule(words, now, project.settings.timeZone, clarification);
  if (!parsed) return null;
  if ("question" in parsed) return parsed.question;
  const saved = store.updateProject(slug, (fresh) => {
    const jobs = fresh.schedules ??= [];
    const existing = jobs.find((job) => job.requestId === requestId);
    if (existing) return existing;
    const job = { ...parsed, id: newId("schedule"), words, clarification, requestId };
    jobs.push(job);
    return job;
  }, now);
  const when = saved.nextAt ? scheduleMoment(saved.nextAt, saved.time.timeZone) : null;
  const rhythm = saved.time.cadence === "daily" ? " every day" : saved.time.cadence === "weekly" ? " every week" : "";
  return when ? `Saved ${saved.reminder ? "a reminder" : "a job"}${rhythm} for “${saved.title}”. Next: ${when} (${saved.time.timeZone}). [Scheduled work](#/scheduled)`
    : `“${saved.title}” is already in [Scheduled work](#/scheduled).`;
}

export function scheduledWork(project: LoopProject) {
  return (project.schedules ?? []).map((job) => {
    const runs = project.tasks.filter((task) => task.scheduleId === job.id).reverse();
    const task = runs.find((run) => run.attempts.some(({ endedAt }) => endedAt !== null)) ?? runs[0];
    const attempt = task?.attempts.slice().reverse().find(({ endedAt }) => endedAt !== null);
    return {
      id: job.id, project: project.slug, projectTitle: project.title, title: job.title, reminder: job.reminder,
      cadence: job.time.cadence, timeZone: job.time.timeZone, nextAt: job.nextAt, stopped: !!job.stopped,
      last: task ? { id: task.id, status: task.status, summary: attempt?.summary ?? null } : null
    };
  });
}

export type ScheduledWork = ReturnType<typeof scheduledWork>[number];

export function stopSchedule(store: LoopStore, slug: string, id: string, now: Date): void {
  store.updateProject(slug, (project) => {
    const job = project.schedules?.find((item) => item.id === id);
    if (!job) throw new Error("That schedule doesn't exist.");
    job.stopped = true;
    job.nextAt = null;
    const task = project.tasks.find((item) => item.id === job.latestTask);
    if (task?.status === "ready" && !task.attempts.length) task.status = "skipped";
  }, now);
}

/** Materialize one occurrence. Its durable task id is reused until its first claim. */
export function queueScheduled(project: LoopProject, at: Date): string | null {
  const now = at.toISOString();
  const jobs = (project.schedules ?? []).filter((job) => !job.stopped);
  const runnable = (task: LoopProject["tasks"][number]) => project.plans.some((plan) => plan.id === task.planId && plan.status === "approved" && !plan.parked);
  const ready = project.tasks.find((task) => jobs.some((job) => job.id === task.scheduleId) && task.status === "ready" && !task.onHold && !task.withdrawn && runnable(task));
  if (ready) return ready.id;
  const due = jobs.filter((job) => job.nextAt && job.nextAt <= now && !project.tasks.some((task) =>
    task.id === job.latestTask && (task.status === "running" || task.status === "needs-you" || task.status === "ready" || !!task.pendingMerges?.length)))
    .sort((a, b) => (a.nextAt ?? "").localeCompare(b.nextAt ?? ""))[0];
  if (!due) return null;
  const plan = addPlan(project, { title: due.title, outcome: due.words }, at);
  plan.source = { kind: "conversation" };
  plan.status = "approved";
  plan.approvedAt = now;
  const task = addTask(project, { planId: plan.id, title: due.title, acceptance: [due.reminder ? "Show the reminder to the operator." : `Check or carry out the requested work and report the result: ${due.title}`] }, at);
  task.scheduleId = due.id;
  task.ask = due.words;
  due.latestTask = task.id;
  return task.id;
}
