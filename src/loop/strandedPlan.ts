import { raiseCard } from "./cards.js";
import { activeAgentTasks, setPlanStatus } from "./model.js";
import { bringBackPlan } from "./planBurner.js";
import type { LoopStore } from "./store.js";
import type { DecisionCard } from "./types.js";

const KEY = "stranded-plan:";

/** Flags legacy done plans without changing the plan or its tasks. */
export function flagStrandedPlans(store: LoopStore, slug: string, at: Date): void {
  const project = store.requireProject(slug);
  const stranded = project.plans.flatMap((plan) => {
    if (plan.status !== "done") return [];
    const tasks = activeAgentTasks(project, plan.id);
    return tasks.length ? [{ plan, tasks }] : [];
  });
  const cards = store.readCards().cards.filter((card) => card.project === slug && card.questionKey.startsWith(KEY));
  if (!stranded.length && !cards.length) return;

  store.updateCards((file) => {
    const keys = new Set(stranded.map(({ plan }) => KEY + plan.id));
    for (const card of file.cards) {
      if (card.project !== slug || !card.questionKey.startsWith(KEY) || keys.has(card.questionKey)) continue;
      if (!card.answer) {
        card.answer = { optionId: null, note: "The plan no longer has stranded agent tasks.", answeredAt: at.toISOString(), by: "arcadia" };
      }
      card.questionKey = `closed:${card.questionKey}`;
    }
    for (const { plan, tasks } of stranded) {
      const body = tasks.map((task) => `- ${task.title} (${task.status})`).join("\n");
      const result = raiseCard(file, {
        project: slug, taskId: null, kind: "needs-you", questionKey: KEY + plan.id,
        title: `"${plan.title}" is marked done with agent tasks left`,
        body,
        options: [
          { id: "reopen", label: "Reopen plan", consequence: "The plan returns to the queue and its ready tasks can run." },
          { id: "keep-closed", label: "Keep closed", consequence: "The ready tasks stay out of the queue." }
        ],
        recommended: "reopen"
      }, at);
      if (result.kind === "reused-open") result.card.body = body;
    }
  });
}

/** Recheck the plan before applying an answer to a card that may be stale. */
export function reopenStrandedPlan(store: LoopStore, card: DecisionCard, at: Date): void {
  if (!card.questionKey.startsWith(KEY) || card.answer?.optionId !== "reopen") return;
  const id = card.questionKey.slice(KEY.length);
  store.updateProject(card.project, (project) => {
    const plan = project.plans.find((item) => item.id === id);
    if (plan?.status !== "done" || !activeAgentTasks(project, id).length) return;
    if (plan.parked) bringBackPlan(plan, at);
    setPlanStatus(project, id, "approved", at);
  }, at);
}
