/**
 * Which news may reach the operator's phone (docs/loop.md, "Pings"). The
 * operator, 2027-01-01: "My Discord notifications are out of control." In the
 * week before, 337 pings came; about ten needed them. So a ping is for what
 * only they can move, each once. Everything else waits in the app, where
 * nothing is lost. Every kind has its own switch (Settings, "What pings me").
 */
import type { LoopStore } from "./store.js";
import type { DecisionCard, LoopProject } from "./types.js";

export const PING_KINDS = ["merge", "stopped", "broken", "setup", "dates", "questions", "permission", "reminders", "done", "agents"] as const;
export type PingKind = (typeof PING_KINDS)[number];
export type PingChoices = Record<PingKind, boolean>;

/** On: what only the operator can move, or what harms customers. Off: what waits well in the app. */
export const DEFAULT_PINGS: PingChoices = {
  merge: true, stopped: true, broken: true, setup: true, dates: true,
  questions: false, permission: false, reminders: false, done: false, agents: false
};

/** The choices in force: what was saved, over the defaults. */
export function pingChoices(config: { pings?: Partial<PingChoices> }): PingChoices {
  const saved = config.pings ?? {};
  return Object.fromEntries(PING_KINDS.map((kind) => [kind, typeof saved[kind] === "boolean" ? saved[kind] : DEFAULT_PINGS[kind]])) as PingChoices;
}

/** Approved work is left, and none of it runs or can start: an open question there holds all of it. A project with nothing under way isn't stopped. */
export function projectStopped(project: LoopProject | null): boolean {
  if (!project) return true;
  const moving = new Set(project.plans.filter((plan) => plan.status === "approved" && !plan.parked).map((plan) => plan.id));
  const left = project.tasks.filter((task) => task.status !== "done" && task.status !== "skipped" && (!task.planId || moving.has(task.planId)));
  const held = (task: LoopProject["tasks"][number]) => task.dependsOn.some((id) => left.some((other) => other.id === id));
  return left.length > 0 && !left.some((task) => task.status === "running" || (task.status === "ready" && !task.onHold && !held(task)));
}

/** The kind of news a card is, were it to ping now. */
export function cardPing(card: DecisionCard, stopped: (slug: string) => boolean): PingKind {
  if (card.kind === "product-outage") return "broken";
  if (card.kind === "fix-it") return "setup";
  if (card.kind === "done") return "done";
  if (card.questionKey.startsWith("permit:")) return "permission";
  return stopped(card.project) ? "stopped" : "questions";
}

/** Never delivered, by the operator's own choice: it is in the app, and turning its kind on later doesn't bring old ones back. */
export const KEPT_IN_APP = "kept-in-app";

/** Sorts undelivered cards: which may ping now, and which never will. The rest (a question in a project still moving) is asked about again at the next check. */
export function pingsFor(store: Pick<LoopStore, "readConfig" | "readProject">): { may: (card: DecisionCard) => boolean; never: (card: DecisionCard) => boolean } {
  const choices = pingChoices(store.readConfig());
  const known = new Map<string, boolean>();
  const stopped = (slug: string): boolean => {
    if (!known.has(slug)) {
      try {
        known.set(slug, projectStopped(store.readProject(slug)));
      } catch {
        // A project that can't be read moves nothing, and never keeps the others' news from going out.
        known.set(slug, true);
      }
    }
    return known.get(slug)!;
  };
  return {
    may: (card) => {
      const kind = cardPing(card, stopped);
      return choices[kind] || (kind === "stopped" && choices.questions);
    },
    never: (card) => (card.kind === "done" && !choices.done) || (card.kind === "needs-you" && card.questionKey.startsWith("permit:") && !choices.permission)
  };
}
