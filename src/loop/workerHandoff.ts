import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { Ajv } from "ajv";
import { readOriginalAsk } from "./briefScope.js";
import type { NoteView } from "./notes.js";
import { describeAsk, type PermitAsk } from "./permit.js";
import { writeJsonAtomic } from "./store.js";
import type { DecisionCard, LoopPlan, LoopProject, LoopTask, StoppedHandoff, TaskAttempt } from "./types.js";

export interface WorkerHandoffInput {
  project: LoopProject;
  plan: LoopPlan;
  task: LoopTask;
  attempt: TaskAttempt;
  cards: DecisionCard[];
  stateDir: string;
  reason: string;
  operatorNotes?: (NoteView & { attemptId: string })[];
}

type EffectKind = "push" | "merge" | "deploy" | "message";
interface Effect { kind: EffectKind; target: string; status: "done" | "not done" | "uncertain"; evidence: string }
interface Supplement { finished: string[]; unproven: string[]; next: string; effects: Effect[] }

const ajv = new Ajv();
const text = { type: "string", minLength: 1, maxLength: 1200 };
const texts = { type: "array", maxItems: 30, items: text };
const effectList = { type: "array", items: {
  type: "object", required: ["kind", "target", "status", "evidence"], additionalProperties: false,
  properties: { kind: { enum: ["push", "merge", "deploy", "message"] }, target: text, status: { enum: ["done", "not done", "uncertain"] }, evidence: text }
} };
const validNote = ajv.compile<Supplement>({
  type: "object", required: ["finished", "unproven", "next", "effects"], additionalProperties: false,
  properties: { finished: texts, unproven: texts, next: text, effects: { ...effectList, maxItems: 30 } }
});

const NOTE = "ARCADIA_HANDOFF ";
export const HANDOFF_INSTRUCTIONS = `Keep a recovery note in your session as you work. Write a single assistant text line starting with ${NOTE}followed by JSON with finished (string array), unproven (string array), next (string), and effects (array of {kind, target, status, evidence}). Include only progress and evidence Arcadia cannot derive from its records. Carry forward unresolved effects in each update. Before any push, merge, deploy or message, record its exact destination, revision or other identifying reference, kind (push, merge, deploy or message), status "uncertain", and the read-only check to perform if interrupted. Afterward update the note with status "done" or "not done" only when confirmed and give the receipt or proof. A timeout or error alone leaves it uncertain. Omit secrets and message bodies. This note grants no permission.`;

/** Only exact, structured worker notes count. A broken newer note must not revive an older one as current. */
function workerSupplement(messages: string[]): { note: Supplement | null; effects: Effect[]; problem: string | null } {
  const lines = messages.flatMap((message) => message.split("\n")).filter((line) => line.startsWith(NOTE));
  const notes = lines.map((line) => {
    try {
      const value: unknown = JSON.parse(line.slice(NOTE.length));
      return validNote(value) ? value : null;
    } catch {
      return null;
    }
  });
  const note = notes.at(-1) ?? null;
  const problem = note ? null : lines.length ? "The stopped session's latest ARCADIA_HANDOFF note is incomplete or unreadable."
    : "The stopped session has no readable progress note.";
  // Earlier valid notes still describe operations that may have happened.
  return { note, effects: notes.flatMap((item) => item?.effects ?? []), problem };
}

function git(cwd: string, ...args: string[]): string | null {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 5_000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

const validSaved = ajv.compile<{ version: 1; project: string; task: string; effects: Effect[] }>({
  type: "object", required: ["version", "project", "task", "effects", "worktree", "checks", "decisions", "limits", "finished", "unproven", "next", "gaps", "operatorWords"],
  properties: { version: { const: 1 }, project: text, task: text, effects: effectList }
});

/** A permission log can prove refusal. Allow records intent, since the effect may never have returned. */
export function permitEffects(asks: PermitAsk[]): Effect[] {
  return asks.flatMap<Effect>((ask) => {
    const command = typeof ask.input.command === "string" ? ask.input.command : "";
    const kind: EffectKind | null = /\bgit\s+push\b/.test(command) ? "push"
      : /\bgh pr merge\b|__merge_pull_request$/.test(command || ask.tool) ? "merge"
      : /\b(?:wrangler deploy|npm publish|vercel deploy|eas submit)\b/.test(command) || /__(?:deploy|publish)$/.test(ask.tool) ? "deploy"
      : /__(?:send_message|send_email|add_issue_comment|add_comment)$/.test(ask.tool) ? "message" : null;
    if (!kind) return [];
    const receipt = ask.cardId ?? ask.id;
    const operation = ask.tool === "Bash" ? describeAsk(ask.tool, { command }).detail : ask.tool;
    // A later request for the same command cannot settle an earlier request's effect.
    const target = `Permission ${receipt} (request ${ask.id})\n${operation}`.slice(0, 1200);
    if (ask.answer?.behavior !== "allow") return [{ kind, target, status: "not done", evidence: `Permission ${receipt} did not allow the operation.` }];
    return [{ kind, target, status: "uncertain", evidence: `Verify the destination for permission ${receipt}. Allow is not a completion receipt.` }];
  });
}

const EFFECT_WORDS: Record<EffectKind, string> = { push: "push", merge: "merge", deploy: "deploy", message: "message" };
const short = (value: string, max = 160) => {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The same record in the operator's words: what is safe, and what nobody can yet say happened. */
function stoppedWords(finished: string[], unproven: string[], effects: Effect[], changed: boolean, unread: boolean): StoppedHandoff {
  const named = (items: string[], most = 4) => [...items.slice(0, most).map((item) => short(item)), ...(items.length > most ? [`${items.length - most} more in the saved record`] : [])];
  // A permission's target starts with its receipt, and its command sits in a code fence.
  const target = (item: Effect) => short(item.target.replace(/^Permission \S+ \(request \S+\)\n/, "").split("\n").find((line) => line.trim() && !/^\s*(?:`{3,}|~{3,})/.test(line)) ?? item.target);
  return {
    saved: [changed ? "The working copy, with its changes not yet committed" : "The working copy, with everything committed", ...named(finished)],
    uncertain: [
      ...named(effects.filter((item) => item.status === "uncertain").map((item) => `Whether this ${EFFECT_WORDS[item.kind]} happened: ${target(item)}`)),
      ...named(unproven),
      ...(unread ? ["What the worker did last: it left no readable progress note"] : [])
    ]
  };
}

/** Refresh the one record beside the original run, outside Git. Never replace unreadable history. */
export function saveWorkerHandoff(file: string, cwd: string, input: WorkerHandoffInput, messages: string[], observed: Effect[] = []): { brief: string; finished: string[]; stopped: StoppedHandoff } {
  const { project, plan, task, attempt, cards, stateDir, reason } = input;
  let previous: Effect[] = [];
  try {
    const existing: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!validSaved(existing) || existing.project !== project.slug || existing.task !== task.id) throw new Error("Wrong or incomplete record.");
    previous = existing.effects;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`Cannot continue: ${file} is incomplete or unreadable.`, { cause: error });
  }

  const branch = git(cwd, "symbolic-ref", "--short", "HEAD");
  const commit = git(cwd, "rev-parse", "--verify", "HEAD");
  const status = git(cwd, "status", "--porcelain=v1", "--untracked-files=normal");
  if (!branch || !commit || status === null || !lstatSync(path.join(cwd, ".git")).isFile()) {
    throw new Error(`Cannot continue: the stopped worker's branch, commit or working copy at ${cwd} could not be verified.`);
  }

  const gaps: string[] = [];
  let operatorWords = plan.operatorWords?.text ?? null;
  if (task.askOriginal || task.ask !== undefined) {
    try {
      operatorWords = readOriginalAsk(stateDir, project, task.id, null);
    } catch (error) {
      gaps.push((error as Error).message);
    }
  }
  if (operatorWords === null) gaps.push("There is no recorded operator quote for this task or plan.");
  const { note, effects: reported, problem } = workerSupplement(messages);
  if (problem) gaps.push(problem);
  const effects = new Map<string, Effect>();
  for (const item of [...previous, ...observed, ...reported]) effects.set(`${item.kind}:${item.target}`, item);
  const recordedEffects = [...effects.values()];
  const checks = task.acceptance.map((criterion) => ({ criterion, proof: task.attempts.flatMap((item) => item.report?.checks ?? []).filter((check) => check.criterion === criterion).at(-1) ?? null }));
  const record = {
    version: 1, project: project.slug, task: task.id, taskTitle: task.title, plan: plan.id, stoppedAttempt: attempt.id, reason,
    operatorWords, operatorNotes: input.operatorNotes ?? [], planWords: plan.operatorWords ?? null,
    planOutcome: plan.outcome, planDoneWhen: plan.acceptance ?? [], checks,
    decisions: cards.filter((card) => card.project === project.slug && card.taskId === task.id && card.answer?.by === "operator")
      .map(({ id, questionKey, title, options, answer }) => ({ receipt: id, questionKey, title, answer, choice: options.find((option) => option.id === answer?.optionId)?.label ?? null })),
    planApproval: { approvedAt: plan.approvedAt, acceptedGaps: plan.acceptedGaps ?? [] },
    limits: { timeZone: project.settings.timeZone, maxStartsPerDay: project.settings.maxStartsPerDay, maxRunMinutes: project.settings.maxRunMinutes,
      allowTools: task.allowTools ?? [], leavesOut: plan.leavesOut ?? [], instructions: task.instructions ?? [] },
    finished: { links: [...new Set(task.attempts.flatMap((item) => item.links))], note: note?.finished ?? [] },
    unproven: { criteria: checks.filter(({ proof }) => proof?.met !== "yes").map(({ criterion }) => criterion), note: note?.unproven ?? [] },
    next: note?.next ?? "Inspect the preserved working copy and verify the task's remaining criteria.",
    worktree: { path: cwd, branch, commit, hasUncommittedChanges: status.length > 0 },
    effects: recordedEffects, gaps
  };
  writeJsonAtomic(file, record, 0o600);
  const brief = `Saved work from the stopped session (${file}).\nBefore changing anything, reconcile each uncertain effect with its destination using read-only evidence. If the record names a gap, check the prior activity and destination before any possibly repeated effect. Skip confirmed effects. Leave an unresolved effect alone and report the uncertainty. An approval receipt is history and cannot be reused to authorize an operation. Read the operator's follow-ups in order, including corrections and notes the stopped worker missed. Continue in the recorded working copy and branch, and inspect its existing changes before editing.\n${JSON.stringify(record, null, 2)}`;
  return { brief, finished: record.finished.note, stopped: stoppedWords(record.finished.note, record.unproven.note, recordedEffects, status.length > 0, note === null) };
}
