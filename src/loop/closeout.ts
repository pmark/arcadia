/**
 * Planned against actual (after PAUL's UNIFY step and its finer task endings,
 * github.com/ChristopherKahler/paul).
 *
 * A worker may end with a short report: each "Done when" line checked fresh
 * with its evidence, doubts about finished work, deviations, decisions, and
 * ideas it set aside. A failed worker may say where the failure lives (code,
 * spec, intent or blocked), so a wrong plan isn't retried as if the code were
 * at fault. When a plan's last step settles, its close-out is built from those
 * reports with no model call, and each set-aside idea becomes an exploring
 * proposal, so nothing a worker noticed is lost.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { planNotBuilt, standingGaps } from "./notBuilt.js";
import { listProjectSkills } from "./skills.js";
import {
  FAILURE_CAUSES,
  type CardOption,
  type CloseoutStep,
  type CriterionCheck,
  type FailureCause,
  type LoopPlan,
  type LoopProject,
  type LoopTask,
  type NotBuiltItem,
  type PlanCloseout,
  type SkillChange,
  type WorkReport
} from "./types.js";

const MAX_ITEMS = 12;
const MAX_TEXT = 400;
const MET = ["yes", "partly", "no"] as const;
/** A skill folder name, as listProjectSkills would list it: one path part, no dots in front. */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const clip = (text: string, max = MAX_TEXT) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function lines(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((item): item is string => typeof item === "string").map((item) => clip(item.trim())).filter(Boolean).slice(0, MAX_ITEMS);
  return out.length > 0 ? out : undefined;
}

/** What a worker says it left unbuilt. What is missing is enough: a gap told without its source is shown as that, never dropped. */
function notBuiltItems(value: unknown): NotBuiltItem[] {
  if (!Array.isArray(value)) return [];
  const text = (item: Record<string, unknown>, key: string) => (typeof item[key] === "string" ? clip(item[key].trim()) : "");
  return value
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .map((item) => ({ asked: text(item, "asked"), askedSource: text(item, "askedSource"), built: text(item, "built"), missing: text(item, "missing"), share: text(item, "share") }))
    .filter((item) => item.missing)
    .map(({ share, ...item }) => ({ ...item, asked: item.asked || "not said", askedSource: item.askedSource || "no source given", built: item.built || "not said", ...(share ? { share } : {}) }))
    .slice(0, MAX_ITEMS);
}

/** A worker's report from its outcome line, keeping only well-formed parts; undefined when nothing usable is left. */
export function parseWorkReport(value: unknown): WorkReport | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const checks = Array.isArray(record.checks)
    ? record.checks
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .filter((item) => typeof item.criterion === "string" && item.criterion.trim() !== "" && MET.includes(item.met as CriterionCheck["met"]))
      .map((item) => ({ criterion: clip(String(item.criterion).trim()), met: item.met as CriterionCheck["met"], evidence: clip(typeof item.evidence === "string" ? item.evidence.trim() : "") }))
      .slice(0, MAX_ITEMS)
    : [];
  const skills = Array.isArray(record.skills)
    ? record.skills
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .filter((item) => typeof item.name === "string" && SKILL_NAME.test(item.name) && (item.action === "created" || item.action === "updated"))
      .map((item) => ({ name: String(item.name), action: item.action as SkillChange["action"], summary: clip(typeof item.summary === "string" ? item.summary.trim() : "", 200) }))
      .slice(0, MAX_ITEMS)
    : [];
  const notBuilt = notBuiltItems(record.notBuilt);
  const report: WorkReport = {
    // An empty list is kept: it says nothing is left out, where silence says nothing (notBuilt.ts, standingGaps).
    ...(notBuilt.length > 0 || (Array.isArray(record.notBuilt) && record.notBuilt.length === 0) ? { notBuilt } : {}),
    ...(skills.length > 0 ? { skills } : {}),
    ...(checks.length > 0 ? { checks } : {}),
    ...optional("concerns", lines(record.concerns)),
    ...optional("deviations", lines(record.deviations)),
    ...optional("decisions", lines(record.decisions)),
    ...optional("deferred", lines(record.deferred))
  };
  return Object.keys(report).length > 0 ? report : undefined;
}

function optional<K extends string>(key: K, value: string[] | undefined): Partial<Record<K, string[]>> {
  return value ? ({ [key]: value } as Record<K, string[]>) : {};
}

export function parseFailureCause(value: unknown): FailureCause | undefined {
  return FAILURE_CAUSES.includes(value as FailureCause) ? (value as FailureCause) : undefined;
}

/** Criteria a "done" worker said aren't fully met: done, but not as written. */
export function unmetChecks(report: WorkReport | undefined): CriterionCheck[] {
  return (report?.checks ?? []).filter((check) => check.met !== "yes");
}

/** Whether a finished attempt carries doubts worth the operator's eye: concerns, or a criterion it didn't fully meet. */
export function hasConcerns(report: WorkReport | undefined): boolean {
  return (report?.concerns?.length ?? 0) > 0 || unmetChecks(report).length > 0;
}

/** The plain lines a done card and Rowan's report add for a worker's doubts. Empty when it had none. */
export function concernLines(report: WorkReport | undefined): string[] {
  const out: string[] = [];
  for (const check of unmetChecks(report)) out.push(`Not fully met (${check.met}): ${check.criterion}${check.evidence ? ` (${check.evidence})` : ""}`);
  for (const concern of report?.concerns ?? []) out.push(`Concern: ${concern}`);
  return out;
}

/** The plain lines a done card adds for skills the worker kept. Empty when it kept none. */
export function skillLines(report: WorkReport | undefined): string[] {
  return (report?.skills ?? []).map((skill) => `Skill ${skill.action}: ${skill.name}${skill.summary ? ` (${skill.summary})` : ""}`);
}

export function blockedOptions(resumeConsequence: string, recovers = false): CardOption[] {
  return [
    { id: "escalate", label: "Escalate the blocker", consequence: recovers ? "Arcadia puts a fresh worker on the blocker itself, and comes back only with a step that is really yours." : "Save a proposal to fix the blocker. This task and its dependents wait until you restart it." },
    { id: "unblocked", label: "Try again", consequence: `You confirm the blocker is fixed. ${resumeConsequence}` },
    { id: "skip", label: "Skip it", consequence: "The task is set aside and the plan moves on without it." }
  ];
}

/** The card title and the first body line for a failure, by where it lives. */
export function causeWords(cause: FailureCause | undefined, title: string): { title: string; line: string } {
  switch (cause) {
    case "spec":
      return { title: `Step needs changing: ${title}`, line: "The worker says this step's \"Done when\" is wrong or missing something, so another try wouldn't help. Revise the step first, then try again." };
    case "intent":
      return { title: `Rethink: ${title}`, line: "The worker says this step asks for the wrong thing. The plan needs rethinking before more work goes in." };
    case "blocked":
      return { title: `Blocked: ${title}`, line: "Work is on hold. Escalate the problem or confirm it’s fixed before resuming." };
    default:
      return { title: `Failed: ${title}`, line: "" };
  }
}

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").replace(/[.;:,]+$/, "").trim();

/** The latest attempt's report on a task, from its last finished attempt. */
function lastReport(task: LoopTask): { report: WorkReport | undefined; links: string[] } {
  const attempt = [...task.attempts].reverse().find((item) => item.outcome === "done") ?? task.attempts.at(-1);
  return { report: attempt?.report, links: attempt?.links ?? [] };
}

const WORST = { no: 0, partly: 1, yes: 2 } as const;

export function reportedChecks(report?: WorkReport): CriterionCheck[] {
  return (report?.checks ?? []).map((check) => ({ ...check, criterion: check.criterion.replace(/^\d+[.)]\s+/, "") }));
}

export function checksFor(criteria: string[], reported: CriterionCheck[]): CloseoutStep["checks"] {
  return criteria.map((criterion) => {
    // Several steps may check the same line: the worst result stands, so a later "no" is never hidden by an earlier "yes".
    const found = reported.filter((check) => norm(check.criterion) === norm(criterion)).sort((a, b) => WORST[a.met] - WORST[b.met])[0];
    return found ? { criterion, met: found.met, evidence: found.evidence } : { criterion, met: "unchecked" as const, evidence: "" };
  });
}

/**
 * The plan's close-out, built from its steps' reports. A worker that numbered
 * its checks ("1. …") or reworded them still counts where the text matches
 * after trimming; anything else stays "unchecked" rather than guessed.
 */
export function buildCloseout(project: LoopProject, plan: LoopPlan, at: Date, savedBefore: string[] = []): Omit<PlanCloseout, "proposalIds"> {
  const tasks = project.tasks.filter((task) => task.planId === plan.id).sort((a, b) => a.order - b.order);
  const allChecks: CriterionCheck[] = [];
  const steps: CloseoutStep[] = tasks.map((task) => {
    const { report, links } = task.status === "skipped" ? { report: undefined, links: [] } : lastReport(task);
    const reported = reportedChecks(report);
    allChecks.push(...reported);
    return {
      taskId: task.id,
      title: task.title,
      status: task.status === "skipped" ? "skipped" : "done",
      checks: checksFor(task.acceptance, reported),
      // A check the worker reworded matches no criterion; if it wasn't fully met it is still a concern, as on the done card.
      concerns: [...new Map([
        ...(report?.concerns ?? []),
        ...reported
          // A check of a plan-level "Done when" line is shown on the plan's own checks, not repeated here.
          .filter((check) => check.met !== "yes" && ![...task.acceptance, ...(plan.acceptance ?? [])].some((criterion) => norm(criterion) === norm(check.criterion)))
          .map((check) => `"${check.criterion}" ${check.met === "no" ? "not met" : "partly met"}`)
      ].map((concern) => [norm(concern), concern] as const)).values()], // one line per doubt, however the worker repeated it
      deviations: report?.deviations ?? [],
      links
    };
  });
  const reports = tasks.filter((task) => task.status !== "skipped").map((task) => lastReport(task).report);
  const unique = (items: string[]) => [...new Set(items)];
  const concerns = unique(steps.flatMap((step) => [
    ...step.concerns.map((concern) => `${step.title}: ${concern}`),
    ...step.checks.filter((check) => check.met === "partly" || check.met === "no").map((check) => `${step.title}: "${check.criterion}" ${check.met === "no" ? "not met" : "partly met"}`)
  ]));
  const decisions = unique(reports.flatMap((report) => report?.decisions ?? []));
  // Ideas an earlier close of this plan saved stay listed, so the headline and the list agree.
  const seenIdeas = new Set<string>();
  const deferred = [...savedBefore, ...reports.flatMap((report) => report?.deferred ?? [])].filter((idea) => !seenIdeas.has(norm(idea)) && Boolean(seenIdeas.add(norm(idea))));
  // One line per skill, across every finished attempt (a resumed step that kept no skill doesn't erase one),
  // in the order they finished: the latest change wins, and a skill created then updated still reads as created.
  const skillsByName = new Map<string, SkillChange>();
  // An attempt with no end time keeps its place after the one before it, rather than sorting first.
  let lastEnd = "";
  const finished = tasks
    .filter((task) => task.status !== "skipped")
    .flatMap((task) => task.attempts.filter((attempt) => attempt.outcome === "done"))
    .map((attempt) => ({ attempt, end: (lastEnd = attempt.endedAt ?? lastEnd) }))
    .sort((a, b) => a.end.localeCompare(b.end))
    .map((item) => item.attempt);
  for (const change of finished.flatMap((attempt) => attempt.report?.skills ?? [])) {
    const before = skillsByName.get(change.name);
    skillsByName.set(change.name, before?.action === "created" ? { ...change, action: "created" } : change);
  }
  // A skill whose SKILL.md isn't in the Project's checkout yet (its PR unmerged, or the checkout behind) is still listed, marked so.
  const onDisk = project.repoPath && existsSync(project.repoPath) ? new Set(listProjectSkills(project.repoPath).map((skill) => skill.name)) : null;
  const skills = [...skillsByName.values()].map((change) =>
    !onDisk || onDisk.has(change.name) ? change : { ...change, summary: [change.summary, "not in the checkout yet"].filter(Boolean).join("; ") }
  );
  const done = steps.filter((step) => step.status === "done").length;
  const skipped = steps.length - done;
  const notBuilt = planNotBuilt(plan, tasks.filter((task) => task.status !== "skipped").map((task) => ({ notBuilt: standingGaps(task), deferred: lastReport(task).report?.deferred })));
  const parts = [
    // First, so "all steps done" is never read as "all of it is built".
    ...(notBuilt.length > 0 ? [`${notBuilt.length} thing${notBuilt.length === 1 ? "" : "s"} you asked for ${notBuilt.length === 1 ? "isn't" : "aren't"} built`] : []),
    `${done} of ${steps.length} step${steps.length === 1 ? "" : "s"} done${skipped > 0 ? `, ${skipped} skipped` : ""}`,
    concerns.length > 0 ? `${concerns.length} concern${concerns.length === 1 ? "" : "s"}` : "no concerns",
    ...(skills.length > 0 ? [`${skills.length} skill${skills.length === 1 ? "" : "s"} learned`] : []),
    ...(deferred.length > 0 ? [`${deferred.length} idea${deferred.length === 1 ? "" : "s"} saved for later`] : [])
  ];
  return {
    closedAt: at.toISOString(),
    headline: `${parts.join("; ")}.`,
    checks: checksFor(plan.acceptance ?? [], allChecks),
    steps,
    concerns,
    decisions,
    deferred,
    ...(notBuilt.length > 0 ? { notBuilt } : {}),
    ...(skills.length > 0 ? { skills } : {})
  };
}

/**
 * Writes the plan's close-out, and opens one exploring proposal per deferred
 * idea in the plan's module. A plan that closes again (a step resumed after
 * it closed) gets a fresh close-out; ideas it already saved aren't saved twice.
 */
export function closePlan(project: LoopProject, plan: LoopPlan, at: Date): PlanCloseout {
  const earlier = plan.closeout;
  const built = buildCloseout(project, plan, at, earlier?.deferred ?? []);
  const stamp = at.toISOString();
  const proposalIds = [...(earlier?.proposalIds ?? [])];
  // Matched loosely (case, spacing, end punctuation), so a retried step's reworded idea isn't saved twice.
  const known = new Set((earlier?.deferred ?? []).map(norm));
  for (const idea of built.deferred) {
    if (known.has(norm(idea))) continue;
    known.add(norm(idea));
    const id = `prop_${randomBytes(5).toString("hex")}`; // model.ts newId; not imported, as model.ts imports this file
    project.proposals.push({
      id,
      moduleId: plan.moduleId,
      title: clip(idea.split("\n")[0] ?? idea, 200),
      body: `Set aside while working on the plan "${plan.title}".\n\n${idea}`,
      status: "exploring",
      planId: null,
      createdAt: stamp,
      updatedAt: stamp
    });
    proposalIds.push(id);
  }
  plan.closeout = { ...built, proposalIds };
  return plan.closeout;
}
