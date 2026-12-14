/**
 * Sample velocity for the fixture source (docs/design/velocity/README.md's
 * sketch numbers), shaped like src/loop/velocity.ts returns it. Points per
 * day, oldest first, ending on the fixture's today.
 */
import type { PortfolioVelocity, VelocityDay, VelocityView, VelocityWeek } from "../contract/operator.ts";

interface Sample {
  slug: string;
  title: string;
  planned: number[];
  merged: number[];
  last: { planned: number; merged: number };
  unsized: string[];
}

const SAMPLES: Sample[] = [
  { slug: "ppn", title: "Private Practice Now", planned: [5, 0, 8, 3, 0, 6, 4], merged: [3, 2, 5, 0, 3, 8, 0], last: { planned: 18, merged: 14 }, unsized: ["Fix the reminder email", "Booking page copy", "Clinic hours import"] },
  { slug: "arcadia", title: "Arcadia", planned: [4, 3, 3, 2, 2, 3, 3], merged: [3, 2, 4, 2, 0, 3, 1], last: { planned: 21, merged: 22 }, unsized: ["Velocity chart", "Size picker", "Unsized list", "Voice answer"] },
  { slug: "numbertrek", title: "NumberTrek", planned: [2, 1, 2, 1, 0, 0, 0], merged: [0, 1, 0, 1, 0, 1, 1], last: { planned: 8, merged: 8 }, unsized: [] }
];

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function daysBefore(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}

function view(project: string | null, title: string, today: string, planned: number[], merged: number[], last: { planned: number; merged: number }, unsized: { project: string; taskId: string; title: string }[]): VelocityView {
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
    unsizedTasks: unsized
  };
}

const projectView = (s: Sample, today: string) =>
  view(s.slug, s.title, today, s.planned, s.merged, s.last, s.unsized.map((title, i) => ({ project: s.slug, taskId: `${s.slug}-unsized-${i + 1}`, title })));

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
    projects.flatMap((p) => p.unsizedTasks)
  );
  return { ...all, projects };
}
