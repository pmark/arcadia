/**
 * What an "Ask about this" message is about, read from the records rather
 * than from the page: the board step (its words, which line the operator is
 * on, its task), the card (question, options, answer) or the task (what done
 * means, how its last attempt ended). The coordinator gets these lines before
 * the operator's words.
 */
import { GENERAL_TOPIC } from "../src/contract/threads.ts";
import { OperatorError, type About, type Board, type BoardStep, type DecisionCard, type LoopProject } from "../src/contract/operator.ts";

export interface AboutRead {
  /** Plain lines for the coordinator. */
  lines: string[];
  /** A short name for the item, e.g. "PPN-2, step 2 of 4". */
  label: string;
  /** The board step in scope, which revise_step may rewrite this turn. */
  stepCode?: string;
}

const clip = (text: string, max = 400) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function readAbout(about: About, ctx: { slug: string; project: LoopProject; board: Board | null; cards: DecisionCard[] }): AboutRead {
  if (about.kind === "step") {
    const step = ctx.board?.steps.find((s) => s.code.toUpperCase() === about.code.toUpperCase());
    if (!step) throw new OperatorError("not_found", `${about.code} isn't on the Focus Board.`);
    if (step.project !== ctx.slug) throw new OperatorError("invalid", `${step.code} belongs to ${step.project}, not ${ctx.slug}.`);
    return stepLines(step, about.at, !!ctx.board?.preparedSteps);
  }
  if (about.kind === "card") {
    const card = ctx.cards.find((c) => c.id === about.id);
    if (!card) throw new OperatorError("not_found", "That card isn't in this Project.");
    const options = card.options.map((o) => `${o.label}: ${o.consequence} (option id ${o.id})`);
    const answer = card.answer ? `Answered: ${card.options.find((o) => o.id === card.answer!.optionId)?.label ?? "acknowledged"}${card.answer.note ? ` (note: ${card.answer.note})` : ""}.` : options.length ? "Still open." : "For information.";
    return {
      label: `the card “${clip(card.title, 60)}”`,
      lines: [
        `The operator is asking about the card "${card.title}" (card id ${card.id}, raised ${card.createdAt}${card.taskId ? ` by task ${card.taskId}` : ""}).`,
        ...(card.body ? [`It says: ${clip(card.body, 1200)}`] : []),
        ...(options.length ? [`Options: ${options.join(" / ")}`] : []),
        answer
      ]
    };
  }
  if (about.kind === "topic") {
    // A topic names a thread of the room, not a record: nothing to read but its name.
    return about.id === GENERAL_TOPIC ? { label: "the room", lines: [] } : { label: `the thread “${about.id}”`, lines: [`The operator is writing in the room's thread “${about.id}”.`] };
  }
  const task = ctx.project.tasks.find((t) => t.id === about.id);
  if (!task) throw new OperatorError("not_found", "That task isn't in this Project.");
  const last = task.attempts.at(-1);
  return {
    label: `the task “${clip(task.title, 60)}”`,
    lines: [
      `The operator is asking about the task "${task.title}" (task ${task.id}, ${task.persona}, ${task.status}).`,
      `Done when: ${task.acceptance.join("; ") || "(no criteria)"}.`,
      ...(task.ask ? [`It was asked for in these words: ${clip(task.ask)}`] : []),
      ...(last ? [`Last attempt ${last.outcome ?? "still running"}${last.summary ? `: ${clip(last.summary, 800)}` : "."}${last.links.length ? ` Links: ${last.links.join(", ")}` : ""}`] : ["It hasn't run yet."]),
      ...(task.openCardId ? [`It waits on card ${task.openCardId}.`] : [])
    ]
  };
}

function stepLines(step: BoardStep, at: number | undefined, prepared: boolean): AboutRead {
  const lines: string[] = [];
  const whose = step.kind === "you" ? "the operator's own step" : step.kind === "agent-mac" ? "an agent's step that runs on the operator's Mac" : "an agent's step";
  const state = step.doneAt ? "done" : step.task ? `its task is ${step.task.status}` : "not started";
  lines.push(`The operator is asking about Focus Board step ${step.code}, "${step.title}" (${whose}; ${state}).`);
  if (step.detail) lines.push(`Detail: ${clip(step.detail, 1200)}`);
  const list = step.instructions ?? [];
  const ticked = new Set(step.checked ?? []);
  const focus = at !== undefined && at < list.length ? at : list.findIndex((_, i) => !ticked.has(i));
  if (list.length) {
    lines.push("Its instructions:");
    list.forEach((line, i) => {
      const extra = [line.command ? `text to copy: ${line.command}` : "", line.link ? `link: ${line.link}` : "", prepared && line.message ? `message ready for ${line.message.to}: ${JSON.stringify(clip(line.message.body, 600))}` : ""].filter(Boolean).join("; ");
      const mark = ticked.has(i) ? " [ticked]" : "";
      const here = i === focus ? "  <- the operator is on this one" : "";
      lines.push(`${i + 1}. ${line.text}${extra ? ` (${extra})` : ""}${mark}${here}`);
      if (line.minutes) lines.push(`   About ${line.minutes} min.`);
      if (line.recommendation && line.reason) lines.push(`   Arcadia recommends ${line.recommendation}. ${line.reason}`);
    });
  }
  if (step.frees) lines.push(`Frees up “${step.frees}”.`);
  if (step.acceptance?.length) lines.push(`Done when: ${step.acceptance.join("; ")}.`);
  if (step.task?.last?.summary) lines.push(`Its task's last attempt: ${clip(step.task.last.summary, 800)}`);
  if (step.prs?.length) lines.push(`Its pull requests: ${step.prs.join(", ")}`);
  if (step.revisions?.length) lines.push(`It was rewritten ${step.revisions.length} time${step.revisions.length === 1 ? "" : "s"} before; the last reason: ${step.revisions.at(-1)!.why}`);
  const label = list.length && focus >= 0 ? `${step.code}, step ${focus + 1} of ${list.length}` : step.code;
  return { lines, label, stepCode: step.code };
}
