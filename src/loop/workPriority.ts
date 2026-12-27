import { createHash } from "node:crypto";
import type { WorkItem } from "./workSnapshot.js";

export type ServedOutcome = { id: string; project: string; confirmedAt: string };
export type PriorityFacts = {
  impact: number | null;
  consequenceAt: string | null;
  actionableAt: string | null;
  effortMinutes: number | null;
};

export type RankedWork = PriorityFacts & {
  id: string;
  project: string;
  title: string;
  target: { kind: "card" | "step" | "task"; id: string };
  explanation: string;
  /** Importance from the triage pass (triage.ts): 1 most, 4 least, null not established. Absent when triage is off. */
  level?: 1 | 2 | 3 | 4 | null;
};

const stable = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const time = (at: string | null) => at === null ? Infinity : Date.parse(at);
const knownFirst = (a: number, b: number) => a === b ? 0 : a < b ? -1 : 1;

/** Callers give aliases of an outcome the same durable id. A later echo cannot move it. */
export function reconstructTurns(outcomes: readonly ServedOutcome[]): ServedOutcome[] {
  const distinct = new Map<string, ServedOutcome>();
  const chronological = outcomes.filter(({ confirmedAt }) => Number.isFinite(time(confirmedAt))).sort((a, b) =>
    time(a.confirmedAt) - time(b.confirmedAt) || stable(a.id, b.id) || stable(a.project, b.project));
  for (const outcome of chronological) if (!distinct.has(outcome.id)) distinct.set(outcome.id, outcome);
  return [...distinct.values()];
}

/** One advisory order. The scheduler and the launch path never consume it. */
export function rankReadyWork(items: readonly WorkItem[], outcomes: readonly ServedOutcome[], historyReadable = true,
  levels?: ReadonlyMap<string, 1 | 2 | 3 | 4 | null>) {
  // With triage on, importance leads the order. An unknown level sits between "stops other work" and "would be good".
  const importance = (id: string) => levels ? levels.get(id) ?? 3.5 : 0;
  const turns = historyReadable ? reconstructTurns(outcomes) : [];
  const lastServed = new Map(turns.map(({ project }, index) => [project, index]));
  const ranked = items.flatMap((item) => {
    if (item.freshness !== "fresh" || !item.recommendable) return [];
    const target = item.cardId ? { kind: "card", id: item.cardId } as const :
      item.steps[0] ? { kind: "step", id: item.steps[0].code } as const :
      item.tasks[0] ? { kind: "task", id: item.tasks[0].id } as const : null;
    if (!target) return [];
    const facts: PriorityFacts = {
      impact: item.heldTaskIds?.length ?? null,
      consequenceAt: item.consequenceAt,
      actionableAt: item.firstActionableAt,
      effortMinutes: item.effortMinutes
    };
    const parts = [facts.impact === null ? "Blocking impact is unknown" : facts.impact === 0 ? "No dependent work is waiting" :
      `Unblocks ${facts.impact} ${facts.impact === 1 ? "step" : "steps"}`];
    if (facts.consequenceAt) parts.push(`consequence due ${facts.consequenceAt.slice(0, 10)} UTC`);
    if (facts.actionableAt) parts.push(`ready since ${facts.actionableAt.slice(0, 10)} UTC`);
    parts.push(facts.effortMinutes === null ? "effort is unknown" : `about ${facts.effortMinutes} min`);
    const work: RankedWork = {
      ...facts, id: item.id, project: item.project, title: item.title, target, explanation: `${parts.join(", ")}.`,
      ...(levels ? { level: levels.get(item.id) ?? null } : {})
    };
    return [{ work, readiness: item.move === "check-launch" ? 1 : 0 }];
  }).sort(({ work: a, readiness: ar }, { work: b, readiness: br }) =>
    importance(a.id) - importance(b.id) || (b.impact ?? 0) - (a.impact ?? 0) || knownFirst(time(a.consequenceAt), time(b.consequenceAt)) ||
    knownFirst(time(a.actionableAt), time(b.actionableAt)) || knownFirst(a.effortMinutes ?? Infinity, b.effortMinutes ?? Infinity) ||
    ar - br || (lastServed.get(a.project) ?? -1) - (lastServed.get(b.project) ?? -1) || stable(a.id, b.id)
  ).map(({ work }) => work);
  const rotationAvailable = turns.length > 0;
  const revision = createHash("sha256").update(JSON.stringify([ranked, turns])).digest("hex");
  return { revision, ranked, rotationAvailable };
}

export type WorkPriority = ReturnType<typeof rankReadyWork>;
