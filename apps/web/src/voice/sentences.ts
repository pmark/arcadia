/**
 * Plain sentences for every object the operator hears or reads aloud
 * (docs/design/UX-VISION.md §3.4 and §8.3): the spoken form, the caption and
 * the screen reader's summary are the same words. Lead with what needs the
 * operator, then what is moving, then the rest. Never describe pixels.
 */
import type { ConversationMessage, DecisionCard, LoopPlan, LoopProject, LoopTask, PlanStart, Portfolio, ProjectSummary, Status } from "../contract/operator.ts";
import { plainText } from "../components/Markdown.tsx";
import { THREAD_NEWEST, threadFold } from "../design/thread.ts";
import { STATUS_WORD, projectHealth } from "../design/status.ts";
import { nextStep, planState, STATE_WORD } from "../design/plans.ts";
import { inWorkOrder, needsYouNow, portfolioSteps, stepsNeedingYou } from "../design/attention.ts";
import { assignmentSpeech } from "../design/replyAssignments.ts";
import { personaName } from "../contract/personaNames.ts";

const PERSONA_NAME = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n === 0 ? "no" : n} ${n === 1 ? one : many}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * "Two things need you. First: … Four projects: one working, two waiting."
 * `ranked` is the host's shared work order: the stopped plan it puts first is
 * the one named, as in the brief and on Portfolio (attention.ts inWorkOrder).
 */
export function portfolioSummary(portfolio: Portfolio, open: DecisionCard[], ranked?: readonly { project: string; target: { kind: string; id: string } }[] | null): string {
  const asking = open.filter(needsYouNow);
  // Plans stopped at the operator count with the cards, once each (design/attention.ts).
  const steps = inWorkOrder(stepsNeedingYou(open, portfolioSteps(portfolio)), ranked);
  const n = asking.length + steps.length;
  const title = (slug: string) => portfolio.projects.find((p) => p.slug === slug)?.title ?? slug;
  const bare = (s: string) => s.replace(/[.!?]+$/, "");
  const parts: string[] = [];
  if (n === 0) parts.push("Nothing needs you.");
  else {
    parts.push(`${cap(plural(n, "thing"))} ${n === 1 ? "needs" : "need"} you.`);
    if (asking[0]) parts.push(`First, in ${title(asking[0].project)}: ${bare(asking[0].title)}.`);
    const stop = steps[0];
    if (stop) {
      parts.push(`${asking[0] ? "Stopped at you" : "First"}, in ${title(stop.project)}: “${bare(stop.plan.title)}” waits on your step “${bare(stop.title)}”.`);
      if (steps.length > 1) parts.push(`${cap(plural(steps.length - 1, "more plan"))} ${steps.length === 2 ? "has" : "have"} stopped at you.`);
    }
  }
  parts.push(projectsLine(portfolio.projects));
  const working = portfolio.projects.reduce((n, p) => n + (p.counts.running ?? 0), 0);
  if (working > 0) parts.push(`${cap(plural(working, "task"))} ${working === 1 ? "is" : "are"} being worked on.`);
  return parts.join(" ");
}

function projectsLine(projects: ProjectSummary[]): string {
  if (projects.length === 0) return "No projects yet.";
  const by = new Map<string, number>();
  for (const p of projects) {
    const word = p.paused ? "paused" : STATUS_WORD[p.health].toLowerCase();
    by.set(word, (by.get(word) ?? 0) + 1);
  }
  const order = ["needs you", "failed", "blocked", "working", "waiting", "idle", "paused", "done", "unknown"];
  const bits = [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([w, n]) => `${n} ${n > 1 && w === "needs you" ? "need you" : w}`);
  return `${cap(plural(projects.length, "project"))}: ${list(bits)}.`;
}

/** A Card read aloud: where, the question, each option by number with its consequence, the recommendation. */
export function cardSentence(card: DecisionCard, projectTitle?: string): string {
  const where = projectTitle ? `${projectTitle}. ` : "";
  // A card with everyday words (card.plain) is read by its sentence, never by the technical title.
  // Only with the exact request, as on screen, so voice and screen always agree.
  const plain = card.plain?.request ? card.plain : undefined;
  const head = plain
    ? `${where}${plain.sentence.replace(/[.?!]?$/, (end) => end || ".")}`
    : `${where}${card.title.replace(/[.?!]?$/, card.options.length ? "?" : ".")}`.replace(/\?\?$/, "?");
  if (card.answer?.by === "arcadia") return `${head} Closed by Arcadia${card.answer.note ? `: ${card.answer.note.replace(/\.?$/, "")}` : ""}.`;
  if (card.answer) {
    const chosen = card.options.find((o) => o.id === card.answer!.optionId);
    return `${head} Already answered${chosen ? `: ${chosen.label}` : ""}.`;
  }
  if (card.kind === "product-outage") return `${head} ${card.body} This request closes when the product recovers.`;
  if (card.options.length === 0) {
    const body = card.body ? ` ${firstSentence(card.body)}` : "";
    return `${head}${body} Say seen to clear it.`;
  }
  const options = card.options.map((o, i) => `Option ${i + 1}, ${o.label}: ${o.consequence.replace(/\.?$/, ".")}`);
  if (plain) {
    // The technical title names the programs, so a listener knows what they are approving.
    const facts = `It happens: ${dot(plain.happens)} Undo: ${dot(plain.undo)} Costs: ${dot(plain.cost)} Seen by: ${dot(plain.seenBy)}${plain.risk ? ` Risk: ${dot(plain.risk)}` : ""}${plain.why ? ` Why you're asked: ${dot(plain.why)}` : ""} In technical words: ${dot(card.title)}${plain.tier === "always-ask" || plain.tier === "never-routine" ? " Rule: always ask." : ""}`;
    const safe = card.options.findIndex((o) => o.id === plain.safe.optionId);
    const tail = ` Safe pick: ${plain.safe.label}${safe >= 0 ? `, option ${safe + 1}` : ""}.`;
    return `${head} ${facts} ${options.join(" ")}${tail}`;
  }
  const rec = card.options.findIndex((o) => o.id === card.recommended);
  const tail = rec >= 0 ? ` Recommended: option ${rec + 1}.` : "";
  return `${head} ${options.join(" ")}${tail}`;
}

/** What a chosen option will do, before "yes". */
export function confirmSentence(card: DecisionCard, optionIndex: number): string {
  const o = card.options[optionIndex];
  return `Option ${optionIndex + 1}, ${o.label}. ${o.consequence.replace(/\.?$/, ".")} Say yes to answer, or cancel.`;
}

/**
 * What "start the <plan> plan" will do, before "yes": the plan and Project,
 * whether it approves a draft, the step that starts now and who works it, and
 * how many steps it has.
 */
export function planStartSentence(plan: LoopPlan, tasks: LoopTask[], projectTitle: string): string {
  const steps = tasks.filter((t) => t.planId === plan.id && t.status !== "skipped" && !t.withdrawn);
  const next = nextStep(plan.id, tasks);
  const first = !steps.some((t) => t.status !== "ready");
  const approves = plan.status === "draft" ? "This approves it" : "";
  const starts = next ? `starts its ${first ? "first" : "next"} step, ${next.title}, now. ${PERSONA_NAME(next.persona)} will work on it.` : "";
  const what = approves && starts ? `${approves} and ${starts}` : approves ? `${approves}. No step is ready to start yet, so nothing starts now.` : starts ? `This ${starts}` : "No step is ready to start yet, so nothing starts now.";
  return `Start ${plan.title} in ${projectTitle}. ${what} ${cap(plural(steps.length, "step"))}. Say yes to start it, or cancel.`;
}

/** What starting a plan did: who is on which step, or the loop's reason nothing started. */
export function planStartResult(result: PlanStart, tasks: LoopTask[]): string {
  const task = result.taskId ? tasks.find((t) => t.id === result.taskId) : undefined;
  if (task) return `Started ${result.plan.title}. ${PERSONA_NAME(task.persona)} is on ${task.title}.`;
  const why = result.note ? ` ${dot(result.note)}` : "";
  return `${result.plan.title} is ${result.plan.status === "approved" ? "approved" : result.plan.status}, but nothing started.${why}`;
}

function dot(text: string): string {
  return text.replace(/[.?!]?$/, (end) => end || ".");
}

function firstSentence(text: string): string {
  const m = /^[\s\S]*?[.!?](\s|$)/.exec(text.trim());
  return (m ? m[0] : text).trim();
}

/** "Billing: stop 3 of 5. Ellis is working on PDF export." */
export function routeSentence(plan: LoopPlan, tasks: LoopTask[]): string {
  const mine = tasks.filter((t) => t.planId === plan.id && t.status !== "skipped").sort((a, b) => a.order - b.order);
  if (plan.status === "draft") return `${plan.title}: a draft, waiting for your approval.`;
  if (plan.status === "paused") return `${plan.title}: paused.`;
  if (mine.length === 0) return `${plan.title}: no tasks yet.`;
  const done = mine.filter((t) => t.status === "done").length;
  if (done === mine.length) return `${plan.title}: all ${mine.length} stops done.`;
  const asking = mine.find((t) => t.status === "needs-you");
  const running = mine.find((t) => t.status === "running");
  const failed = mine.find((t) => t.status === "failed");
  const next = mine.find((t) => t.status === "ready");
  const at = `${plan.title}: stop ${Math.min(done + 1, mine.length)} of ${mine.length}.`;
  if (asking) return `${at} ${asking.title} needs you.`;
  if (failed) return `${at} ${failed.title} failed.`;
  if (running) return `${at} ${PERSONA_NAME(running.persona)} is working on ${running.title}.`;
  return next ? `${at} ${next.title} is next.` : at;
}

/** A Project room in words: state, cards, then each live plan's route. */
export function projectSentence(project: LoopProject, openCards: number): string {
  const health: Status = projectHealth(project);
  const state = project.settings.paused ? "paused" : STATUS_WORD[health].toLowerCase();
  const parts = [`${project.title}: ${state}.`];
  if (openCards > 0) parts.push(`${cap(plural(openCards, "card"))} ${openCards === 1 ? "needs" : "need"} you.`);
  const live = project.plans
    .filter((p) => p.status === "approved")
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 2);
  for (const plan of live) parts.push(routeSentence(plan, project.tasks));
  const drafts = project.plans.filter((p) => p.status === "draft").length;
  if (drafts > 0) parts.push(`${cap(plural(drafts, "draft plan"))} ${drafts === 1 ? "waits" : "wait"} for approval.`);
  if (live.length === 0 && drafts === 0) parts.push("No plans yet.");
  return parts.join(" ");
}

/* ---------- Threads, by voice: the same order the thread view draws ---------- */

/** "Ellis: the build is green." Who said it, then the words. */
export function lineSentence(m: ConversationMessage, nameOf: (id: string) => string = PERSONA_NAME): string {
  const who = m.from.kind === "operator" ? "You" : m.from.kind === "system" ? "Arcadia" : nameOf(m.from.persona);
  const said = replyReadBack(m, 400, nameOf) || "a card or a link, on screen";
  return `${who}: ${said.replace(/[.!?]+$/, "")}.`;
}

export function replyReadBack(message: ConversationMessage, limit = Infinity, nameOf = personaName): string {
  const words = plainText(message.parts.flatMap((part) => part.kind === "text" ? [part.text] : []).join(" ")).trim();
  const assignments = assignmentSpeech(message, nameOf);
  // A handoff is part of the reply text. Keep it and every branch in the read-back.
  if (assignments) return [words, assignments].filter(Boolean).join(" ");
  return words.length > limit ? `${words.slice(0, limit).replace(/\s\S*$/, "")}. The rest is on screen.` : words;
}

/**
 * A thread read aloud: its title, the first message, how many are folded,
 * then the newest five. `before` is where "earlier" picks up (0: nothing is
 * left to hear).
 */
export function threadSentence(title: string, messages: ConversationMessage[], nameOf?: (id: string) => string): { text: string; before: number } {
  if (messages.length === 0) return { text: `${title}. Nothing has been said in it yet.`, before: 0 };
  const fold = threadFold(messages, false);
  const parts = [`${title}. ${cap(plural(messages.length, "message"))}.`, lineSentence(fold.first!, nameOf)];
  if (fold.folded > 0) parts.push(`${cap(plural(fold.folded, "earlier message"))}; say earlier to hear them.`);
  parts.push(...fold.rest.map((m) => lineSentence(m, nameOf)));
  return { text: parts.join(" "), before: fold.folded > 0 ? 1 + fold.folded : 0 };
}

/** Up to five of the messages folded before `before`, newest of them last, and where "earlier" picks up next. */
export function earlierSentence(messages: ConversationMessage[], before: number, nameOf?: (id: string) => string): { text: string; before: number } {
  const from = Math.max(1, before - THREAD_NEWEST);
  if (before <= 1) return { text: "That's the start of the thread.", before: 0 };
  const lines = messages.slice(from, before).map((m) => lineSentence(m, nameOf));
  const left = from - 1;
  return { text: [...lines, left > 0 ? `${cap(plural(left, "more earlier message"))}; say earlier again.` : "That's everything in the thread."].join(" "), before: left > 0 ? from : 0 };
}

/** Status of a plan as a word, for captions next to its glyph. */
export function planWord(plan: LoopPlan, tasks: LoopTask[]): string {
  return STATE_WORD[planState(plan, tasks)];
}
