/**
 * Work the operator asks for in a Project's conversation. The coordinator
 * (apps/web, the start_task verb) turns the operator's ask into one task with
 * acceptance criteria and starts it at once, under every hand-launch rail.
 *
 * The tasks live in the Project's paused "From the conversation" plan, so the
 * loop's own ticks never start them; only the operator's word does.
 * Design: docs/design/project-coordinator/README.md.
 */
import { ASK_CLIP } from "./briefScope.js";
import { choiceFromWords, cleanChoice } from "./harness/models.js";
import { addPlan, addTask, isPersona } from "./model.js";
import type { LoopPlan, LoopProject, LoopTask, ModelChoice, PersonaId } from "./types.js";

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
  /** The saved idea that the operator chose to start, and its original thread context. */
  conversationIdea?: NonNullable<LoopTask["conversationIdea"]>;
  /** The model and effort their words ask for ("with a smaller model"); absent, read from `ask` itself. */
  modelChoice?: ModelChoice | null;
  /** Extra tools its worker may use without asking. Set only from a plugin the operator turned on (plugins.ts), never from a request. */
  allowTools?: string[];
  /** The plugin start this came from (LoopTask.plugin). */
  plugin?: LoopTask["plugin"];
}

const MAX_TITLE = 200;
const MAX_CRITERIA = 8;
// The brief quotes this much; the whole request is kept beside the task (briefScope.ts).
const MAX_ASK = ASK_CLIP;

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
  // The same ask sent twice (a re-sent message, a repeated verb) starts one worker, not two.
  const same = project.tasks.find((item) => item.planId === plan.id && LIVE.has(item.status) && item.title.toLowerCase() === title.toLowerCase());
  if (same) throw new Error(`"${same.title}" is already ${same.status === "running" ? "being worked on" : "waiting"} as task ${same.id}.`);
  const task = addTask(project, { planId: plan.id, title, acceptance, persona: input.persona ?? undefined }, now);
  task.ask = ask.slice(0, MAX_ASK);
  if (input.conversationIdea) task.conversationIdea = input.conversationIdea;
  // Only what their words ask for: nothing said leaves the agent's default in Settings, else its own.
  const choice = cleanChoice(input.modelChoice ?? undefined) ?? choiceFromWords(ask);
  if (choice) task.modelChoice = choice;
  if (input.allowTools?.length) task.allowTools = input.allowTools;
  if (input.plugin) task.plugin = input.plugin;
  return task.id;
}

const LIVE = new Set<LoopTask["status"]>(["ready", "running", "needs-you"]);

/** True when the task belongs to the Project's conversation plan. */
export function isConversationTask(project: LoopProject, task: LoopTask): boolean {
  return project.plans.some((plan) => plan.id === task.planId && plan.source?.kind === "conversation");
}

/** Why this task can't be started again from the conversation, or null. Only a ready conversation task can. */
export function restartRefusal(project: LoopProject, task: LoopTask): string | null {
  if (!isConversationTask(project, task)) return `"${task.title}" wasn't started from the conversation; start it from its own plan or board step.`;
  if (task.status !== "ready") return `"${task.title}" can't start again while it is ${task.status === "needs-you" ? "waiting on a card; answer the card first" : task.status === "running" ? "running" : task.status === "done" ? "done" : "set aside"}.`;
  return null;
}

/** Why this task can't be stopped from the conversation, or null. Only a conversation task that is running or queued can. */
export function stopRefusal(project: LoopProject, task: LoopTask): string | null {
  if (!isConversationTask(project, task)) return `"${task.title}" wasn't started from the conversation, so the conversation can't stop it.`;
  if (task.status === "needs-you") return `"${task.title}" is waiting on a card; answer the card (Skip sets it aside).`;
  if (task.status !== "running" && task.status !== "ready") return `"${task.title}" is already ${task.status === "done" ? "done" : "set aside"}.`;
  if (task.status === "running" && !task.attempts.at(-1)?.workerId) return `"${task.title}" is still starting its worker; try again in a moment.`;
  return null;
}
