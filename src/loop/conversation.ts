/**
 * Work the operator asks for in a Project's conversation. The coordinator
 * (apps/web, the start_task verb) turns the operator's ask into one task with
 * acceptance criteria and starts it at once, under every hand-launch rail.
 *
 * The tasks live in the Project's paused "From the conversation" plan, so the
 * loop's own ticks never start them; only the operator's word does.
 * Design: docs/design/project-coordinator/README.md.
 */
import { addPlan, addTask, isPersona } from "./model.js";
import type { LoopPlan, LoopProject, PersonaId } from "./types.js";

export const CONVERSATION_PLAN_TITLE = "From the conversation";

/** What the coordinator asks for: one task, in plain words. */
export interface ConversationTaskInput {
  title: string;
  /** Observable criteria; at least one. */
  acceptance: string[];
  /** Who does it; omitted, the loop picks by the words. */
  persona?: PersonaId | null;
  /** The operator's own words that asked for it, passed to the worker as they are. */
  ask: string;
}

const MAX_TITLE = 200;
const MAX_CRITERIA = 8;
const MAX_ASK = 4000;

/** The Project's paused plan for conversation tasks, created on first use. */
export function ensureConversationPlan(project: LoopProject, now: Date): LoopPlan {
  let plan = project.plans.find((item) => item.source?.kind === "conversation");
  if (!plan) {
    plan = addPlan(project, { title: CONVERSATION_PLAN_TITLE, outcome: `Work the operator asked for in ${project.title}'s conversation.` }, now);
    plan.source = { kind: "conversation" };
    plan.priority = 0;
  }
  plan.status = "paused";
  plan.updatedAt = now.toISOString();
  return plan;
}

/** Checks the input and adds the ready task. Returns its id. Mutates the project; the caller writes it. */
export function prepareConversationTask(project: LoopProject, input: ConversationTaskInput, now: Date): string {
  const title = input.title.trim().replace(/\s+/g, " ");
  if (!title) throw new Error("A task needs a title.");
  if (title.length > MAX_TITLE) throw new Error(`Keep the title under ${MAX_TITLE} characters.`);
  const acceptance = input.acceptance.map((line) => line.trim()).filter(Boolean);
  if (acceptance.length === 0) throw new Error("A task needs at least one observable acceptance criterion.");
  if (acceptance.length > MAX_CRITERIA) throw new Error(`Keep it to ${MAX_CRITERIA} acceptance criteria or fewer; split bigger work into more tasks.`);
  if (input.persona && !isPersona(input.persona)) throw new Error(`Unknown persona ${String(input.persona)}.`);
  const ask = input.ask.trim();
  if (!ask) throw new Error("The operator's words that asked for this are required.");
  const plan = ensureConversationPlan(project, now);
  const task = addTask(project, { planId: plan.id, title, acceptance, persona: input.persona ?? undefined }, now);
  task.ask = ask.slice(0, MAX_ASK);
  return task.id;
}
