import { createHash } from "node:crypto";
import type { WorkItem } from "./workSnapshot.js";

export type ServedOutcome = { id: string; project: string; confirmedAt: string };
export type PriorityFacts = {
  impact: number | null;
  consequenceAt: string | null;
  actionableAt: string | null;
  effortMinutes: number | null;
};

/** What the shared item says about effort, waiting work and a pull request's change (workSnapshot.ts). */
export type RequestFacts = Pick<WorkItem, "effort" | "waitsOn" | "changes">;

const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`);

/**
 * What waits on it, by name. Null when nothing is named: either the plans behind it disagree, or no record
 * names anything, which is not proof that nothing waits (Issues 3876 to 3880). Nothing is then said.
 */
export function waitsOnWords(waitsOn: readonly string[] | null | undefined): string | null {
  if (!waitsOn || waitsOn.length === 0) return null;
  const shown = quoted(waitsOn.slice(0, 3));
  const rest = waitsOn.length - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length === 1 ? shown[0] :
    `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
  return `${list} ${waitsOn.length === 1 ? "waits" : "wait"} on it`;
}

/** The estimate and where it comes from, or null: with nothing to go on, say nothing. */
export function effortLine(effort: WorkItem["effort"]): string | null {
  if (!effort) return null;
  if (effort.from === "yes-no") return "under a minute";
  return `about ${effort.minutes} min, by its instructions`;
}

/** One plain sentence of facts from the shared item. Nothing is said that the records don't give. */
export function requestExplanation(facts: RequestFacts & Pick<PriorityFacts, "consequenceAt" | "actionableAt">): string {
  const parts = facts.waitsOn === null ? ["Its plan's records disagree, so what waits on it isn't counted"] :
    facts.waitsOn.length ? [waitsOnWords(facts.waitsOn)!] : [];
  if (facts.changes) parts.push(`the pull request: ${facts.changes.replace(/[.!?]$/, "")}`);
  if (facts.consequenceAt) parts.push(`consequence due ${facts.consequenceAt.slice(0, 10)} UTC`);
  if (facts.actionableAt) parts.push(`ready since ${facts.actionableAt.slice(0, 10)} UTC`);
  const effort = effortLine(facts.effort);
  if (effort) parts.push(effort);
  // Nothing on record to say: the line is left out, never "nothing waits".
  if (!parts.length) return "";
  const sentence = parts.join(", ");
  return `${sentence[0].toUpperCase()}${sentence.slice(1)}.`;
}

export type RankedWork = PriorityFacts & RequestFacts & {
  id: string;
  project: string;
  title: string;
  target: { kind: "card" | "step" | "task"; id: string };
  explanation: string;
  customerHarm?: string;
  outage?: string;
  waitingCost?: string;
  impactAt?: string;
  commitments?: string[];
  humanOnly?: boolean;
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
    const request: RequestFacts = { effort: item.effort ?? null, waitsOn: item.waitsOn ?? null, changes: item.changes ?? null };
    const work: RankedWork = {
      ...facts, ...request, id: item.id, project: item.project, title: item.title, target,
      explanation: item.outage ?? requestExplanation({ ...request, consequenceAt: facts.consequenceAt, actionableAt: facts.actionableAt }),
      ...(item.customerHarm ? { customerHarm: item.customerHarm } : {}),
      ...(item.outage ? { outage: item.outage } : {}),
      ...(item.waitingCost ? { waitingCost: item.waitingCost } : {}),
      ...(item.impactAt ? { impactAt: item.impactAt } : {}),
      ...(item.commitments?.length ? { commitments: item.commitments } : {}),
      ...(item.humanOnly !== undefined ? { humanOnly: item.humanOnly } : {}),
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
