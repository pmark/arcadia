import { raiseCard } from "./cards.js";
import { addPlan, addTask, newId, settlePlanIfComplete } from "./model.js";
import { DAYS, nextOccurrence, readSchedule, scheduleMoment, type ScheduleTime } from "./recurringTime.js";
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
  paused?: true;
  failures?: number;
  pauseQuestion?: string;
  revision?: number;
  latestTask?: string;
}

export function saveSchedule(store: LoopStore, slug: string, requestId: string, words: string, now: Date, clarification?: string): string | null {
  const project = store.requireProject(slug);
  const parsed = readSchedule(words, now, project.settings.timeZone, clarification);
  if (!parsed) return null;
  if ("question" in parsed) return parsed.question;
  const same = (job: Schedule) => !job.stopped && (!!job.nextAt || !!job.paused) && job.reminder === parsed.reminder && job.title.toLowerCase() === parsed.title.toLowerCase()
    && (["cadence", "hour", "minute", "timeZone"] as const).every((key) => job.time[key] === parsed.time[key])
    // A one-off is the same on the same day; a weekly job on the same weekday; a daily job any day.
    && (job.time.cadence === "daily" || (job.time.cadence === "weekly" ? new Date(job.time.day).getUTCDay() === new Date(parsed.time.day).getUTCDay() : job.time.day === parsed.time.day));
  let again = false;
  const saved = store.updateProject(slug, (fresh) => {
    const jobs = fresh.schedules ??= [];
    // The same request is saved once: replayed by its message, or said again (the router and the model, or a repeat).
    const existing = jobs.find((job) => job.requestId === requestId) ?? jobs.find(same);
    if (existing) {
      again = existing.requestId !== requestId;
      return existing;
    }
    const job = { ...parsed, id: newId("schedule"), words, clarification, requestId };
    jobs.push(job);
    return job;
  }, now);
  const when = saved.nextAt ? scheduleMoment(saved.nextAt, saved.time.timeZone) : null;
  const rhythm = saved.time.cadence === "daily" ? " every day" : saved.time.cadence === "weekly" ? " every week" : "";
  const what = `${saved.reminder ? "a reminder" : "a job"}${rhythm} for “${saved.title}”`;
  return when ? `${again ? "Already saved" : "Saved"} ${what}. Next: ${when} (${saved.time.timeZone}). [Scheduled work](#/scheduled)`
    : `“${saved.title}” is already in [Scheduled work](#/scheduled).`;
}

export function scheduledWork(project: LoopProject) {
  return (project.schedules ?? []).map((job) => {
    const runs = project.tasks.filter((task) => task.scheduleId === job.id).reverse();
    const task = runs.find((run) => run.attempts.some(({ endedAt }) => endedAt !== null));
    const attempt = task?.attempts.slice().reverse().find(({ endedAt }) => endedAt !== null);
    return {
      id: job.id, project: project.slug, projectTitle: project.title, title: job.title, reminder: job.reminder,
      cadence: job.time.cadence, timeZone: job.time.timeZone, nextAt: job.nextAt, stopped: !!job.stopped,
      paused: !!job.paused, revision: job.revision ?? 0, failures: job.failures ?? 0,
      time: job.time, running: runs[0]?.status === "running",
      last: task && attempt ? { id: task.id, status: attempt.outcome, quiet: !!attempt.quietSchedule, summary: attempt.summary } : null
    };
  });
}

export type ScheduledWork = ReturnType<typeof scheduledWork>[number];

export type ScheduleChange = { revision: number } & (
  | { action: "pause" | "resume" }
  | { action: "change"; day: string; clock: string }
);

function resume(job: Schedule, now: Date) {
  const next = nextOccurrence(job.time, now);
  if (!next) throw new Error("Change the reminder to a future date before resuming.");
  job.nextAt = next;
  delete job.paused;
  delete job.pauseQuestion;
  job.failures = 0;
}

export function changeSchedule(store: LoopStore, slug: string, id: string, change: ScheduleChange | { action: "stop" }, now: Date): void {
  const question = store.updateProject(slug, (project) => {
    const job = project.schedules?.find((item) => item.id === id);
    if (!job) throw new Error("That schedule doesn't exist.");
    if (change.action === "stop" && job.stopped) return;
    if (job.stopped || (!job.paused && !job.nextAt)) throw new Error("That schedule has ended.");
    const previous = job.pauseQuestion;
    if (change.action !== "stop" && change.revision !== (job.revision ?? 0)) throw new Error("The schedule changed. Refresh and try again.");
    if (change.action === "stop") {
      job.stopped = true;
      delete job.paused;
      delete job.pauseQuestion;
      job.nextAt = null;
    } else if (change.action === "pause") {
      job.paused = true;
      job.nextAt = null;
    } else if (change.action === "resume" && job.paused) {
      resume(job, now);
    } else if (change.action === "change") {
      const { day, clock } = change;
      const once = job.time.cadence === "once";
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock) ||
          !(once ? /^\d{4}-\d{2}-\d{2}$/.test(day) : day === "day" || DAYS.includes(day))) {
        throw new Error("Choose a valid day and time.");
      }
      const when = `${once ? "Remind me" : "Every"} ${day} at ${clock}`;
      const parsed = readSchedule(`${when}, check`, now, job.time.timeZone);
      if (!parsed || "question" in parsed) throw new Error("Choose a future date and time.");
      job.time = parsed.time;
      job.nextAt = job.paused ? null : parsed.nextAt;
      job.words = `${job.reminder && !once ? "Remind me " : ""}${when}, ${job.title}`;
      delete job.clarification;
    } else throw new Error("Invalid schedule change.");
    job.revision = (job.revision ?? 0) + 1;
    // A deferred claim must not run on the old clock after an edit.
    const task = project.tasks.find((item) => item.id === job.latestTask);
    if (task?.status === "ready" && !task.attempts.length) {
      task.status = "skipped";
      settlePlanIfComplete(project, task.planId, now);
    }
    return previous && !job.pauseQuestion ? previous : undefined;
  }, now);
  if (question) store.updateCards((file) => {
    const card = file.cards.find((c) => c.project === slug && c.questionKey === question && !c.answer);
    if (card) card.answer = { by: "arcadia", optionId: null, answeredAt: now.toISOString(), note: "Changed in Scheduled work." };
  });
}

export function stopSchedule(store: LoopStore, slug: string, id: string, now: Date): void {
  changeSchedule(store, slug, id, { action: "stop" }, now);
}

/** A durable key per failure streak. Reconcile on restart between the project and card writes. */
export function reconcileScheduleQuestions(store: LoopStore, project: LoopProject, now: Date) {
  for (const job of project.schedules ?? []) {
    const key = job.pauseQuestion;
    if (!key) continue;
    const task = project.tasks.find((t) => t.id === job.latestTask);
    if (!task) continue;
    const existing = store.readCards().cards.find((c) => c.project === project.slug && c.questionKey === key);
    if (!existing) {
      store.updateCards((file) => raiseCard(file, {
        project: project.slug, taskId: task.id, kind: "needs-you", questionKey: key,
        title: `Resume “${job.title}”?`,
        body: `Paused after three failures in a row. ${task.attempts.at(-1)?.summary ?? ""}`,
        recommended: "pause", options: [
          { id: "pause", label: "Keep paused", consequence: "No more runs until you resume in Scheduled work." },
          { id: "resume", label: "Resume", consequence: "Run at the next scheduled time." }
        ]
      }, now));
    } else if (existing.answer) {
      store.updateProject(project.slug, (fresh) => {
        const current = fresh.schedules?.find((j) => j.pauseQuestion === key);
        if (!current) return;
        if (existing.answer?.by === "operator" && existing.answer.optionId === "resume") resume(current, now);
        delete current.pauseQuestion;
        current.revision = (current.revision ?? 0) + 1;
      }, now);
    }
  }
}

/** Materialize one occurrence. Its durable task id is reused until its first claim. */
export function queueScheduled(project: LoopProject, at: Date): string | null {
  const now = at.toISOString();
  const jobs = (project.schedules ?? []).filter((job) => !job.stopped && !job.paused);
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
