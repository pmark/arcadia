/**
 * Sample velocity for the fixture source (docs/design/velocity/README.md's
 * sketch numbers), shaped like src/loop/velocity.ts returns it. Points per
 * day, oldest first, ending on the fixture's today.
 */
import type { CompletedWork, PortfolioVelocity, VelocityDay, VelocityDelivery, VelocityView, VelocityWeek } from "../contract/operator.ts";

interface Sample {
  slug: string;
  title: string;
  planned: number[];
  merged: number[];
  last: { planned: number; merged: number };
  unsized: string[];
  /** Completions: title, points (null unsized), hours from request, agent hours, operator hours, attempts, tokens (null unmeasured). */
  done: [string, number | null, number, number, number, number, number | null][];
  retries: number;
  failures: number;
}

const SAMPLES: Sample[] = [
  {
    slug: "ppn", title: "Private Practice Now", planned: [5, 0, 8, 3, 0, 6, 4], merged: [3, 2, 5, 0, 3, 8, 0], last: { planned: 18, merged: 14 }, unsized: ["Fix the reminder email", "Booking page copy", "Clinic hours import"],
    done: [["Booking page", 5, 30, 4, 2, 1, 410_000], ["Reminder schedule", 3, 52, 6, 20, 2, 620_000], ["Clinic list", 2, 9, 2, 0, 1, null]],
    retries: 1, failures: 1
  },
  {
    slug: "arcadia", title: "Arcadia", planned: [4, 3, 3, 2, 2, 3, 3], merged: [3, 2, 4, 2, 0, 3, 1], last: { planned: 21, merged: 22 }, unsized: ["Velocity chart", "Size picker", "Unsized list", "Voice answer"],
    done: [["Activity rows", 3, 20, 5, 1, 1, 300_000], ["Focus link", 2, 6, 3, 0, 1, 180_000]],
    retries: 0, failures: 0
  },
  { slug: "numbertrek", title: "NumberTrek", planned: [2, 1, 2, 1, 0, 0, 0], merged: [0, 1, 0, 1, 0, 1, 1], last: { planned: 8, merged: 8 }, unsized: [], done: [], retries: 0, failures: 0 }
];

const HOUR = 3_600_000;

/** A sample's completions, finishing on today at noon Pacific, an hour apart. */
function completions(s: Sample, today: string): CompletedWork[] {
  return s.done.map(([title, points, lead, agent, operator, attempts, tokens], i) => {
    const completedAt = new Date(Date.parse(`${today}T20:00:00Z`) - i * HOUR);
    return {
      project: s.slug, taskId: `${s.slug}-done-${i + 1}`, title, points,
      requestedAt: new Date(completedAt.getTime() - lead * HOUR).toISOString(), completedAt: completedAt.toISOString(),
      leadMs: lead * HOUR, agentMs: agent * HOUR, operatorMs: operator * HOUR, otherMs: (lead - agent - operator) * HOUR,
      attempts, tokens
    };
  });
}

/** Delivery summed the way src/loop/velocity.ts sums it. */
function delivery(completed: CompletedWork[], retries: number, failures: number, week: VelocityWeek): VelocityDelivery {
  const leads = completed.map((c) => c.leadMs).sort((a, b) => a - b);
  const mid = Math.floor(leads.length / 2);
  const measured = completed.filter((c) => c.attempts > 0 && c.tokens !== null);
  const total = (key: "agentMs" | "operatorMs" | "otherMs") => sum(completed.map((c) => c[key]));
  return {
    completed: [...completed].sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)),
    queueChange: { tasks: week.plannedTasks - week.mergedTasks, points: week.planned - week.merged },
    leadMs: leads.length ? { median: leads.length % 2 ? leads[mid] : Math.round((leads[mid - 1] + leads[mid]) / 2), longest: leads.at(-1)! } : null,
    wait: completed.length ? { agentMs: total("agentMs"), operatorMs: total("operatorMs"), otherMs: total("otherMs") } : null,
    retries,
    failures,
    usage: {
      measured: measured.length,
      of: completed.filter((c) => c.attempts > 0).length,
      tokensPerCompletion: measured.length ? Math.round(sum(measured.map((c) => c.tokens!)) / measured.length) : null
    }
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function daysBefore(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}

function view(project: string | null, title: string, today: string, planned: number[], merged: number[], last: { planned: number; merged: number }, unsized: { project: string; taskId: string; title: string }[], done: { completed: CompletedWork[]; retries: number; failures: number } = { completed: [], retries: 0, failures: 0 }): VelocityView {
  const days: VelocityDay[] = planned.map((p, i) => ({
    day: daysBefore(today, planned.length - 1 - i),
    planned: p,
    merged: merged[i],
    // Roughly a task per 3 points, at least one where any points are.
    plannedTasks: p ? Math.max(1, Math.round(p / 3)) : 0,
    mergedTasks: merged[i] ? Math.max(1, Math.round(merged[i] / 3)) : 0,
    unsizedPlanned: 0,
    unsizedMerged: 0
  }));
  const thisWeek: VelocityWeek = { planned: sum(planned), merged: sum(merged), plannedTasks: sum(days.map((d) => d.plannedTasks)), mergedTasks: sum(days.map((d) => d.mergedTasks)), unsized: unsized.length };
  const lastWeek: VelocityWeek = { planned: last.planned, merged: last.merged, plannedTasks: Math.round(last.planned / 3), mergedTasks: Math.round(last.merged / 3), unsized: 0 };
  return {
    project, title, timeZone: "America/Los_Angeles", today, days, thisWeek, lastWeek,
    change: { planned: thisWeek.planned - lastWeek.planned, merged: thisWeek.merged - lastWeek.merged },
    sized: true,
    unsizedTasks: unsized,
    delivery: delivery(done.completed, done.retries, done.failures, thisWeek)
  };
}

const projectView = (s: Sample, today: string) =>
  view(s.slug, s.title, today, s.planned, s.merged, s.last, s.unsized.map((title, i) => ({ project: s.slug, taskId: `${s.slug}-unsized-${i + 1}`, title })), { completed: completions(s, today), retries: s.retries, failures: s.failures });

/** One Project's sample velocity; a Project with no sample has had nothing planned or merged. */
export function fixtureVelocity(slug: string, title: string, today: string): VelocityView {
  const sample = SAMPLES.find((s) => s.slug === slug);
  if (sample) return projectView({ ...sample, title }, today);
  const none = [0, 0, 0, 0, 0, 0, 0];
  return { ...view(slug, title, today, none, none, { planned: 0, merged: 0 }, []), sized: false };
}

/** The portfolio: every sample summed, Projects busiest first. */
export function fixturePortfolioVelocity(today: string, title = "Portfolio"): PortfolioVelocity {
  const projects = SAMPLES.map((s) => projectView(s, today)).sort((a, b) => b.thisWeek.merged - a.thisWeek.merged || (a.project ?? "").localeCompare(b.project ?? ""));
  const at = (i: number, key: "planned" | "merged") => sum(SAMPLES.map((s) => s[key][i]));
  const all = view(
    null,
    title,
    today,
    SAMPLES[0].planned.map((_, i) => at(i, "planned")),
    SAMPLES[0].merged.map((_, i) => at(i, "merged")),
    { planned: sum(SAMPLES.map((s) => s.last.planned)), merged: sum(SAMPLES.map((s) => s.last.merged)) },
    projects.flatMap((p) => p.unsizedTasks),
    { completed: SAMPLES.flatMap((s) => completions(s, today)), retries: sum(SAMPLES.map((s) => s.retries)), failures: sum(SAMPLES.map((s) => s.failures)) }
  );
  return { ...all, projects };
}
