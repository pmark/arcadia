import type { Board, BoardStep, DecisionCard, FocusView, LoopProject, Persona, Portfolio, ProjectWorkStatus, RankedWork } from "../contract/operator.ts";
import type { ProtectedFocus } from "../client/protectedFocus.ts";
import type { FocusTarget } from "../../../../src/loop/focusFirewall.ts";
import { isStepDone } from "../design/status.ts";
import { wakeSentence } from "../components/BackBurner.tsx";

/**
 * The words of the protected view (F01), from the records only. Anything the
 * records don't hold is said to be unknown, never guessed.
 */

/** The loop task behind a protected step or task (the same match src/loop/board.ts uses). */
function taskFor(focus: FocusTarget, step: BoardStep | null, project: LoopProject | null) {
  if (!project) return null;
  if (focus.kind === "task") return project.tasks.find((task) => task.id === focus.id) ?? null;
  const id = step?.planTask ?? step?.taskId ?? step?.task?.id ?? null;
  return project.tasks.find((task) => (id ? task.id === id : task.boardCode === focus.id)) ?? null;
}

export type Serves = { kind: "plan"; plan: string; outcome: string } | { kind: "unknown"; why: string };

/** The outcome the plan holding this work serves. The Focus Board's own holding plan is not a plan the operator wrote. */
export function servesOutcome(focus: FocusTarget, step: BoardStep | null, project: LoopProject | null): Serves {
  if (!project) return { kind: "unknown", why: "The project's plans couldn't be read, so the outcome this serves is unknown." };
  const task = taskFor(focus, step, project);
  const plan = task ? project.plans.find((entry) => entry.id === task.planId) : undefined;
  if (!plan || plan.source?.kind === "board" || !plan.outcome.trim()) {
    return { kind: "unknown", why: "No plan outcome is recorded for this step." };
  }
  return { kind: "plan", plan: plan.title, outcome: plan.outcome.trim() };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export interface RestFacts {
  /** Other open steps on the board, parked ones included. */
  steps: number;
  /** Those with a recorded way back (back-burner wake). */
  returns: number;
  /** Open decisions; null when they couldn't be read. */
  decisions: number | null;
  /** The earliest recorded deadline among the other work, from the host's order. No title: names stay behind Check status. */
  earliestAt: string | null;
  /** The host's order couldn't be read, so deadlines are unknown. */
  deadlinesUnknown: boolean;
  /** The host's own firewall verdict, when the host keeps the focus (src/loop/focusFirewall.ts). */
  firewall?: { alert: boolean; held: number };
}

/** What the host keeps of a focus: its alert and the date-only decisions it held. */
export interface HostFocus {
  alert: FocusView["alert"];
  held: NonNullable<FocusView["held"]>;
}

export function restFacts(focus: ProtectedFocus, board: Board | null, cards: DecisionCard[] | null, ranked: RankedWork[] | null, host?: HostFocus): RestFacts {
  const others = (board?.steps ?? []).filter((step) => !isStepDone(step) && !(focus.kind === "step" && step.code === focus.id));
  const dated = (ranked ?? [])
    .filter((work) => !(work.target.kind === focus.kind && work.target.id === focus.id) && work.consequenceAt && Number.isFinite(Date.parse(work.consequenceAt)))
    .sort((a, b) => Date.parse(a.consequenceAt!) - Date.parse(b.consequenceAt!));
  return {
    steps: others.length,
    returns: others.filter((step) => wakeSentence(step) !== "").length,
    decisions: cards ? cards.length : null,
    earliestAt: dated[0]?.consequenceAt ?? null,
    deadlinesUnknown: ranked === null,
    ...(host ? { firewall: { alert: host.alert !== null, held: host.held.length } } : {})
  };
}

export function whenWords(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

/** One line on why the rest can wait, or plainly what isn't known. It names no project or item. */
export function restLine(facts: RestFacts, boardRead = true): string {
  const steps = !boardRead ? "the other steps couldn't be read"
    : facts.steps === 0 ? "no other step is open"
    : `${plural(facts.steps, "other open step", "other open steps")} ${facts.steps === 1 ? "waits" : "wait"}, ${facts.returns === facts.steps ? (facts.steps === 1 ? "with its" : "all with a") : `${facts.returns} with a`} recorded return`;
  const decisions = facts.decisions === null ? "open decisions couldn't be read" : facts.decisions === 0 ? "no decision is open" : `${plural(facts.decisions, "decision is", "decisions are")} open`;
  const wall = facts.firewall;
  const when = wall?.alert ? "only what's shown above can't wait; the rest is held"
    : wall && wall.held > 0 ? `${plural(wall.held, "decision is", "decisions are")} dated before your return with no cost of waiting recorded, so ${wall.held === 1 ? "it is" : "they are"} held`
    : wall ? "nothing open records customer harm now or a cost of waiting before your return"
    : facts.earliestAt ? `the earliest recorded deadline is ${whenWords(facts.earliestAt)}`
    : facts.deadlinesUnknown || facts.decisions === null ? "whether any of it is due before you're back is unknown"
    : "nothing records a deadline, so none is known to land before you're back";
  const line = `${steps}; ${decisions}; ${when}.`;
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** One row per other project, including known projects whose status couldn't be read. */
export function otherCommitments(focus: ProtectedFocus, board: Board | null, portfolio: Portfolio | null, statuses: ProjectWorkStatus[], people: Persona[], failedRead: boolean) {
  const titles = new Map(statuses.map((status) => [status.project, status.title]));
  for (const entry of [...(board?.projects ?? []), ...(portfolio?.projects ?? [])]) titles.set(entry.slug, entry.title);
  titles.delete(focus.project);
  const byProject = new Map(statuses.map((status) => [status.project, status.focus]));
  return [...titles].map(([slug, title]) => {
    const status = byProject.get(slug);
    const work = status?.commitment;
    const owner = work?.owner;
    const who = owner === "operator" ? "You" : people.find((person) => person.id === owner)?.name ?? owner;
    const stale = failedRead || status?.state === "stale";
    return {
      slug, title, change: status?.lastChange,
      commitment: stale ? "Stale evidence · Current commitment unknown" : work ? `${work.blocked ? "Blocked · " : ""}${work.title}`
        : status ? (status.hasSteps ? "No current commitment recorded" : "No steps recorded") : "Current commitment unknown",
      who: (!stale && who) || "Owner unknown",
      checkpoint: (!stale && work?.checkpoint) || "Next checkpoint unknown"
    };
  });
}
