/**
 * Setting aside a group of the operator's waiting steps: a launch or project
 * handled elsewhere, or a plan set aside or replaced.
 *
 * A step set aside leaves the operator's list together with its group and is
 * kept on the Focus Board, never marked done or deleted. It is parked on the
 * back burner as "someday", by the operator, with `parked.aside` naming the
 * group, so every reader that already leaves a parked step off the list (the
 * Focus badge, stoppedAtYou, the brief, help over time) does the same here and
 * nothing pings. Its plan step is untouched (still "ready" and the operator's),
 * so no agent step after it starts. One tap brings the whole group back.
 *
 * When Arcadia only suspects a group is out of date (its plan finished, paused
 * or withdrawn, or its project paused) it asks once for the whole group, with
 * a recommendation, and removes nothing until the operator answers. Age is
 * never a reason.
 *
 * Pure: no files, no clock. The loop (api.ts) and the Operator app's sample
 * source share these rules.
 */
import type { BoardParked } from "./backBurner.js";

/** Why the operator set the group aside. */
export type AsideReason = "handled-elsewhere" | "plan-set-aside" | "plan-replaced";
export const ASIDE_REASONS: readonly AsideReason[] = ["handled-elsewhere", "plan-set-aside", "plan-replaced"];

/** Which steps go together: a plan's, a launch's (a group heading on the board) or a whole project's. */
export type AsideScope =
  | { kind: "plan"; plan: string }
  | { kind: "launch"; group: string }
  | { kind: "project" };

/** The group a set-aside step left the list with, kept on its `parked`. */
export interface BoardAside {
  /** Stable for the group: `<project>:plan:<id>`, `<project>:launch:<group>` or `<project>:project`. */
  key: string;
  kind: AsideScope["kind"];
  /** The plan's title, the launch's group heading or the project's title. */
  label: string;
  reason: AsideReason;
}

/** The step fields these rules read and write. */
export interface AsideStep {
  code: string;
  project: string;
  group: string;
  kind: string;
  title: string;
  planTask?: string | null;
  doneAt?: string | null;
  parked?: (BoardParked & { aside?: BoardAside }) | null;
  cameBack?: unknown;
}

/** The project facts these rules read. */
export interface AsideProject {
  slug: string;
  title: string;
  settings: { paused?: boolean };
  plans: readonly { id: string; title: string; status: string; parked?: unknown }[];
  tasks: readonly { id: string; planId: string; status: string; withdrawn?: boolean }[];
}

/** The operator's answer to one suspicion, so it is asked once. */
export interface AsideAnswer {
  key: string;
  /** The codes it was asked about; a later ask about the same steps or fewer is already answered. */
  codes: string[];
  answer: "set-aside" | "keep";
  at: string;
}

/** A group that left the list, as the operator sees it. */
export interface AsideGroup {
  key: string;
  project: string;
  kind: AsideScope["kind"];
  label: string;
  reason: AsideReason;
  at: string;
  why?: string;
  codes: string[];
  titles: string[];
  /** One line: which left and why. */
  line: string;
  /** Set when the steps left with their plan, parked on the Plans page: Bring back brings the plan back (planBurner.ts). */
  planParked?: { plan: string };
}

/** Arcadia suspects a group is out of date: one question for the group, nothing removed until it is answered. */
export interface AsideAsk {
  key: string;
  project: string;
  scope: AsideScope;
  label: string;
  codes: string[];
  titles: string[];
  /** What Arcadia saw, never the steps' age. */
  because: string;
  question: string;
  /** Arcadia's recommendation, and what it would set them aside as. */
  recommend: "set-aside";
  reason: AsideReason;
  recommendation: string;
}

/** The key of the line for a plan parked on the back burner, whose operator steps leave Focus with it. */
export function parkedPlanKey(project: string, plan: string): string {
  return `${project}:parked-plan:${plan}`;
}

/** The one line for the operator steps of a plan on the back burner: they left with it. */
export function parkedPlanGroups(steps: readonly AsideStep[], project: AsideProject): AsideGroup[] {
  const tasks = new Map(project.tasks.map((task) => [task.id, task]));
  const groups = new Map<string, AsideGroup>();
  for (const step of steps) {
    if (step.project !== project.slug || step.kind !== "you" || step.doneAt || !step.planTask) continue;
    const plan = project.plans.find((entry) => entry.id === tasks.get(step.planTask!)?.planId);
    const parked = plan?.parked as { at?: string } | null | undefined;
    if (!plan || !parked) continue;
    const key = parkedPlanKey(project.slug, plan.id);
    const group = groups.get(key) ?? { key, project: project.slug, kind: "plan" as const, label: plan.title, reason: "plan-set-aside" as const, at: parked.at ?? "", codes: [], titles: [], line: "", planParked: { plan: plan.id } };
    group.codes.push(step.code);
    group.titles.push(step.title);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({ ...group, line: asideLine(group) }));
}

export function asideKey(project: string, scope: AsideScope): string {
  return scope.kind === "plan" ? `${project}:plan:${scope.plan}` : scope.kind === "launch" ? `${project}:launch:${scope.group}` : `${project}:project`;
}

/** Checks a scope's shape (it comes from a request body). Returns the reason it's wrong, or null. */
export function asideScopeRefusal(scope: unknown): string | null {
  if (typeof scope !== "object" || scope === null || Array.isArray(scope)) return "Say which steps: a plan's, a launch's or the whole project's.";
  const s = scope as Record<string, unknown>;
  if (s.kind === "plan") return typeof s.plan === "string" && s.plan.length > 0 && s.plan.length <= 80 ? null : "Name the plan.";
  if (s.kind === "launch") return typeof s.group === "string" && s.group.trim().length > 0 && s.group.length <= 200 ? null : "Name the launch.";
  if (s.kind === "project") return null;
  return "Say which steps: a plan's, a launch's or the whole project's.";
}

/**
 * The scope with its plan named by id. The app knows a plan step's task id
 * (BoardStep.planTask), so `plan` may also name one of the plan's steps.
 * Throws when it names neither.
 */
export function resolveAsideScope(project: AsideProject, scope: AsideScope): AsideScope {
  if (scope.kind !== "plan" || project.plans.some((plan) => plan.id === scope.plan)) return scope;
  const planId = project.tasks.find((task) => task.id === scope.plan)?.planId;
  if (!planId) throw new Error(`There's no plan ${scope.plan} in ${project.slug}.`);
  return { kind: "plan", plan: planId };
}

/** The operator's waiting steps in a scope: open "you" steps of the project, not already on the back burner. */
export function asideMembers<S extends AsideStep>(steps: readonly S[], project: AsideProject, scope: AsideScope): S[] {
  const planTasks = scope.kind === "plan" ? new Set(project.tasks.filter((task) => task.planId === scope.plan).map((task) => task.id)) : null;
  return steps.filter((step) => step.project === project.slug && step.kind === "you" && !step.doneAt && !step.parked &&
    (scope.kind === "project" || (scope.kind === "launch" ? step.group === scope.group : !!step.planTask && planTasks!.has(step.planTask))));
}

/** The scope's label: the plan's title, the launch's heading or the project's title. Throws when the plan isn't the project's. */
export function asideLabel(project: AsideProject, scope: AsideScope): string {
  if (scope.kind === "plan") {
    const plan = project.plans.find((entry) => entry.id === scope.plan);
    if (!plan) throw new Error(`There's no plan ${scope.plan} in ${project.slug}.`);
    return plan.title;
  }
  return scope.kind === "launch" ? scope.group : project.title;
}

const REASON_WORDS: Record<AsideReason, string> = {
  "handled-elsewhere": "it's handled elsewhere",
  "plan-set-aside": "its plan is set aside",
  "plan-replaced": "its plan was replaced"
};

function whereWords(kind: AsideScope["kind"], label: string): string {
  return kind === "plan" ? `the plan “${label}”` : kind === "launch" ? `the launch “${label}”` : label;
}

function listWords(titles: readonly string[]): string {
  const quoted = titles.map((title) => `“${title}”`);
  return quoted.length <= 1 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}

/** One line: which left the list and why. */
export function asideLine(group: Pick<AsideGroup, "kind" | "label" | "reason" | "titles" | "why">): string {
  const n = group.titles.length;
  const which = n === 1 ? `Your step ${listWords(group.titles)}` : `Your ${n} steps ${listWords(group.titles)}`;
  const why = group.why ? ` “${group.why}”` : "";
  return `${which} in ${whereWords(group.kind, group.label)} left your list because ${REASON_WORDS[group.reason]}.${why}`;
}

/**
 * Sets the group aside: each step is parked as someday by the operator, with
 * the group on it. Doesn't count as putting a step off. Mutates the steps.
 */
export function setAside<S extends AsideStep>(members: readonly S[], aside: BoardAside, why: string | undefined, at: string): void {
  const line = why?.replace(/\s+/g, " ").trim().slice(0, 200);
  for (const step of members) {
    step.parked = { at, by: "operator", wake: { kind: "someday" }, ...(line ? { why: line } : {}), aside: { ...aside } };
    delete step.cameBack;
  }
}

/** Every step set aside with the group `key`. */
export function asideStepsOf<S extends AsideStep>(steps: readonly S[], key: string): S[] {
  return steps.filter((step) => step.parked?.aside?.key === key);
}

/** Brings a set-aside group back onto the list as it was. Mutates the steps; returns them. */
export function bringBackAside<S extends AsideStep>(steps: readonly S[], key: string): S[] {
  const back = asideStepsOf(steps, key);
  for (const step of back) delete step.parked;
  return back;
}

/** The groups set aside, newest first, each with its one line. */
export function asideGroups(steps: readonly AsideStep[]): AsideGroup[] {
  const groups = new Map<string, AsideGroup>();
  for (const step of steps) {
    const parked = step.parked;
    const aside = parked?.aside;
    if (!parked || !aside || step.doneAt) continue;
    const group = groups.get(aside.key) ?? {
      key: aside.key, project: step.project, kind: aside.kind, label: aside.label, reason: aside.reason, at: parked.at,
      ...(parked.why ? { why: parked.why } : {}), codes: [], titles: [], line: ""
    };
    group.codes.push(step.code);
    group.titles.push(step.title);
    groups.set(aside.key, group);
  }
  return [...groups.values()].map((group) => ({ ...group, line: asideLine(group) })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/**
 * The groups Arcadia suspects are out of date, one question each. A project
 * that is paused is one group; otherwise each plan whose steps behind its
 * waiting rows are finished, paused or withdrawn is one. Never the steps' age.
 * A group the operator already answered about (the same steps or fewer) isn't asked again.
 */
export function asideAsks(steps: readonly AsideStep[], projects: readonly AsideProject[], answers: readonly AsideAnswer[] = []): AsideAsk[] {
  const answered = (key: string, codes: string[]) => answers.some((entry) => entry.key === key && codes.every((code) => entry.codes.includes(code)));
  const asks: AsideAsk[] = [];
  const push = (project: AsideProject, scope: AsideScope, members: AsideStep[], because: string, reason: AsideReason) => {
    const key = asideKey(project.slug, scope);
    const codes = members.map((step) => step.code);
    if (!members.length || answered(key, codes)) return;
    const label = asideLabel(project, scope);
    const titles = members.map((step) => step.title);
    const many = members.length > 1;
    asks.push({
      key, project: project.slug, scope, label, codes, titles, because, reason, recommend: "set-aside",
      question: `${because} ${many ? `Are your ${members.length} steps ${listWords(titles)} still yours to do?` : `Is your step ${listWords(titles)} still yours to do?`}`,
      recommendation: `Arcadia recommends setting ${many ? "them" : "it"} aside: kept, not done, and one tap brings ${many ? "them" : "it"} back. Nothing leaves your list until you say.`
    });
  };
  for (const project of projects) {
    const open = asideMembers(steps, project, { kind: "project" });
    if (!open.length) continue;
    if (project.settings.paused) {
      push(project, { kind: "project" }, open, `${project.title} is paused.`, "handled-elsewhere");
      continue;
    }
    const tasks = new Map(project.tasks.map((task) => [task.id, task]));
    const byPlan = new Map<string, AsideStep[]>();
    for (const step of open) {
      const planId = step.planTask ? tasks.get(step.planTask)?.planId : undefined;
      if (planId) byPlan.set(planId, [...(byPlan.get(planId) ?? []), step]);
    }
    for (const [planId, members] of byPlan) {
      const plan = project.plans.find((entry) => entry.id === planId);
      // A plan on the back burner already takes its steps off the list until it comes back.
      if (!plan || plan.parked) continue;
      const gone = members.every((step) => {
        const task = tasks.get(step.planTask!);
        return !task || task.withdrawn === true || task.status === "skipped";
      });
      const because = plan.status === "done" ? `The plan “${plan.title}” is finished.`
        : plan.status === "paused" ? `The plan “${plan.title}” is paused.`
        : gone ? `The plan “${plan.title}” no longer has ${members.length > 1 ? "these steps" : "this step"}.` : null;
      if (because) push(project, { kind: "plan", plan: planId }, members, because, "plan-set-aside");
    }
  }
  return asks;
}
