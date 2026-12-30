import { withoutCode } from "../design/titles.ts";
import type { Board, BoardStep, ConversationMessage, DecisionCard, LoopTask, Persona } from "../contract/operator.ts";
import type { DraftItem } from "../contract/drafts.ts";
import type { FocusSubject } from "../../../../src/loop/focusFirewall.ts";
import { threadKey } from "../contract/threads.ts";
import type { LastLook } from "../../../../src/loop/lastLook.ts";

/**
 * The working record of the step the operator is on (F07 stop and resume).
 * It is derived on every read from records the host already keeps: the step,
 * its thread, its task's worker reports and the ideas kept beside it. Nothing
 * is written at exit, so an abrupt close loses nothing. What the operator last
 * saw (its time, time-less keys and next action) is kept on the host
 * (src/loop/lastLook.ts), so what changed since compares with the later look
 * on any device. The app also keeps the last derived record on this device
 * (client/workingRecord.ts) for when the host can't be reached. Each line says whether it is a recorded fact or Arcadia's
 * guess, and where it came from. A part with no line is shown as unknown.
 */

export type Basis = "fact" | "guess";

export interface RecordLine {
  text: string;
  basis: Basis;
  /** Where it came from, in plain words. */
  source: string;
}

export const RECORD_PARTS = ["intent", "evidence", "ruledOut", "openQuestion", "withoutYou"] as const;
export type RecordPart = (typeof RECORD_PARTS)[number];

export const PART_TITLE: Record<RecordPart | "nextAction", string> = {
  intent: "What it is for",
  evidence: "Evidence so far",
  ruledOut: "Paths ruled out",
  openQuestion: "Open question",
  nextAction: "Exact next action",
  withoutYou: "Going on without you"
};

export interface WorkingRecord extends Record<RecordPart, RecordLine[]> {
  nextAction: RecordLine | null;
}

export interface RecordInput {
  focus: FocusSubject;
  /** The board step, when the focus is one and the board was read. */
  step: BoardStep | null;
  /** The loop task behind it, when there is one. */
  task: LoopTask | null;
  /** The plan outcome it serves, when one is recorded. */
  serves: { plan: string; outcome: string } | null;
  /** The project's tasks; null when they couldn't be read. */
  tasks: LoopTask[] | null;
  /** The project's conversation (every thread); null when it couldn't be read. */
  messages: ConversationMessage[] | null;
  /** The project's kept drafts (ideas and the rest); null when they couldn't be read. */
  drafts: DraftItem[] | null;
  cards: DecisionCard[] | null;
  people: Persona[];
}

/** The thread keys that are this step's: its own, its task's and its task's open card. */
export function stepKeys(focus: FocusSubject, step: BoardStep | null, task: LoopTask | null): Set<string> {
  const keys = new Set<string>();
  if (focus.kind === "step") keys.add(threadKey({ kind: "step", code: focus.id }));
  if (task) keys.add(threadKey({ kind: "task", id: task.id }));
  if (task?.openCardId) keys.add(threadKey({ kind: "card", id: task.openCardId }));
  if (step?.task?.openCardId) keys.add(threadKey({ kind: "card", id: step.task.openCardId }));
  return keys;
}

export function textOf(message: ConversationMessage): string {
  return message.parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])).join(" ").replace(/\s+/g, " ").trim();
}

function clip(text: string, max = 160): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export function speakerName(message: ConversationMessage, people: Persona[]): string {
  if (message.from.kind === "operator") return "You";
  if (message.from.kind === "system") return "Arcadia";
  const id = message.from.persona;
  return people.find((person) => person.id === id)?.name ?? id;
}

const personName = (id: string, people: Persona[]) => people.find((person) => person.id === id)?.name ?? id;

/** The kept drafts that sit beside this step: an idea or note whose ref is the board step, its task or one of its pull requests. */
export function draftsBeside(drafts: DraftItem[], step: BoardStep | null, task: LoopTask | null): DraftItem[] {
  const refs = new Set<string>([...(step ? [`step:${step.code}`] : []), ...(task ? [task.id] : []), ...(step?.prs ?? []), ...(task?.pendingMerges ?? [])]);
  return drafts.filter((item) => !item.removed && item.ref !== undefined && refs.has(item.ref));
}

/** The operator's own next step, said in a kept draft: "Next: …". */
const NEXT = /^\s*next(?:\s+(?:step|action))?\s*[:,-]\s*(.+)$/is;
/** A sentence that says a path was ruled out. Said, not checked: a guess. */
const RULED_OUT = /\b(?:ruled out|rules out|rule out|isn['’]t the cause|is not the cause|not the cause|didn['’]t help|did not help|doesn['’]t fix|does not fix)\b/i;

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

function prWords(url: string): string {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? `PR #${m[1]}` : url;
}

/** Fill the working record from the records. Facts and guesses stay apart; nothing is invented. */
export function workingRecord(input: RecordInput): WorkingRecord {
  const { focus, step, task, serves, tasks, messages, drafts, cards, people } = input;
  const keys = stepKeys(focus, step, task);
  const thread = (messages ?? []).filter((message) => message.thread?.key !== undefined && keys.has(message.thread.key));
  const beside = drafts ? draftsBeside(drafts, step, task) : [];
  const attempts = task?.attempts ?? [];
  const ended = attempts.filter((attempt) => attempt.endedAt);
  const lastReport = [...ended].reverse().find((attempt) => attempt.report);

  const intent: RecordLine[] = [];
  intent.push({ text: withoutCode(step?.title ?? task?.title ?? focus.title), basis: "fact", source: focus.kind === "creative" ? "your creative block" : step ? "the step" : task ? "the task" : "the step or task you opened" });
  if (serves) intent.push({ text: `${serves.plan}: ${serves.outcome}`, basis: "fact", source: "its plan's outcome" });
  if (task?.ask) intent.push({ text: clip(task.ask), basis: "fact", source: "your words that asked for it" });
  for (const done of step?.acceptance ?? task?.acceptance ?? []) intent.push({ text: `Done when: ${done}`, basis: "fact", source: step ? "the step" : "the task" });

  const evidence: RecordLine[] = [];
  const instructions = step?.instructions ?? task?.instructions ?? [];
  if (instructions.length > 0) {
    const checked = step?.checked?.length ?? 0;
    evidence.push({ text: `${checked} of ${instructions.length} instructions checked`, basis: "fact", source: "the step" });
  }
  for (const pr of step?.live?.prs ?? []) {
    evidence.push({ text: `${prWords(pr.url)} · ${pr.state} · checks ${pr.checks}${pr.mergeable === "conflicts" ? " · conflicts with its base" : ""}`, basis: "fact", source: `the pull request as read ${pr.mergedAt ? "after it merged" : "at the last refresh"}` });
  }
  if (lastReport) {
    const who = personName(lastReport.persona, people);
    for (const check of lastReport.report?.checks ?? []) {
      evidence.push({ text: `${check.criterion}: met ${check.met}. ${clip(check.evidence)}`, basis: "fact", source: `${who}'s report` });
    }
  }
  const lastEnded = ended[ended.length - 1];
  if (lastEnded?.summary) evidence.push({ text: clip(lastEnded.summary), basis: "fact", source: `${personName(lastEnded.persona, people)}'s report, ${lastEnded.outcome ?? "ended"}` });

  const ruledOut: RecordLine[] = [];
  ended.forEach((attempt, index) => {
    if (attempt.outcome !== "failed") return;
    const why = attempt.cause ? ` (where the problem lives: ${attempt.cause})` : "";
    ruledOut.push({ text: `Attempt ${index + 1} didn't work${why}${attempt.summary ? `: ${clip(attempt.summary)}` : ""}`, basis: "fact", source: `${personName(attempt.persona, people)}'s report` });
  });
  for (const deviation of lastReport?.report?.deviations ?? []) {
    ruledOut.push({ text: `Not done as written: ${clip(deviation)}`, basis: "fact", source: `${personName(lastReport!.persona, people)}'s report` });
  }
  for (const message of thread) {
    for (const sentence of sentences(textOf(message))) {
      if (RULED_OUT.test(sentence)) ruledOut.push({ text: clip(sentence), basis: "guess", source: `${speakerName(message, people)} in the thread; said, not checked` });
    }
  }
  for (const item of beside) {
    for (const sentence of sentences(item.text)) {
      if (RULED_OUT.test(sentence)) ruledOut.push({ text: clip(sentence), basis: "guess", source: "an idea you kept; said, not checked" });
    }
  }

  const openQuestion: RecordLine[] = [];
  const openCardId = task?.openCardId ?? step?.task?.openCardId ?? null;
  const card = openCardId ? cards?.find((entry) => entry.id === openCardId) ?? null : null;
  if (card) openQuestion.push({ text: card.plain?.sentence ?? card.title, basis: "fact", source: "an open decision waiting on you" });
  else if (openCardId) openQuestion.push({ text: "A decision is open on this step; its words couldn't be read", basis: "fact", source: "the task" });
  for (const concern of lastReport?.report?.concerns ?? []) {
    openQuestion.push({ text: clip(concern), basis: "fact", source: `${personName(lastReport!.persona, people)}'s doubt in the report` });
  }
  const lastAsked = [...thread].reverse().find((message) => message.from.kind === "operator" && /\?\s*$/.test(textOf(message)));
  if (lastAsked) {
    const answered = thread.some((message) => message.from.kind !== "operator" && Date.parse(message.at) > Date.parse(lastAsked.at));
    const question = sentences(textOf(lastAsked)).filter((sentence) => sentence.endsWith("?")).pop() ?? textOf(lastAsked);
    openQuestion.push({ text: clip(question), basis: "guess", source: answered ? "your last question in the thread; it got a reply, whether that answered it isn't known" : "your last question in the thread; no reply is recorded" });
  }

  const nextAction = focus.kind === "creative"
    ? { text: focus.title, basis: "fact" as const, source: "your creative block" }
    : nextActionOf({ step, task, card, openCardId, instructions, beside, people });

  const withoutYou: RecordLine[] = [];
  if (task && task.owner !== "operator" && task.status === "running") {
    withoutYou.push({ text: `${task.title} · ${personName(task.persona, people)} is working on it`, basis: "fact", source: "the task" });
  }
  if (tasks && task) {
    for (const other of tasks) {
      if (other.id === task.id || other.planId !== task.planId || other.owner === "operator" || other.withdrawn || other.onHold) continue;
      if (other.status !== "running" && other.status !== "ready") continue;
      const blocked = other.dependsOn.some((id) => tasks.find((entry) => entry.id === id)?.status !== "done");
      if (blocked) continue;
      withoutYou.push({ text: `${other.title} · ${personName(other.persona, people)} · ${other.status === "running" ? "working now" : "ready to start"}`, basis: "fact", source: "its plan" });
    }
  }
  for (const pr of task?.pendingMerges ?? []) {
    if (!(step?.live?.prs ?? []).some((live) => live.url === pr)) withoutYou.push({ text: `${prWords(pr)} waits for review and merge`, basis: "guess", source: "the task's open pull requests; what review it needs isn't recorded" });
  }

  return { intent, evidence, ruledOut, openQuestion, nextAction, withoutYou };
}

function nextActionOf(facts: {
  step: BoardStep | null;
  task: LoopTask | null;
  card: DecisionCard | null;
  openCardId: string | null;
  instructions: { text: string }[];
  beside: DraftItem[];
  people: Persona[];
}): RecordLine | null {
  const { step, task, card, openCardId, instructions, beside, people } = facts;
  // The operator's own words win: the newest kept "Next: …" beside the step.
  const own = [...beside].sort((a, b) => b.createdRevision - a.createdRevision).map((item) => NEXT.exec(item.text)).find(Boolean);
  if (own) return { text: own[1].trim(), basis: "fact", source: "your own words, kept beside the step" };
  if (card) return { text: `Answer: ${card.plain?.sentence ?? card.title}`, basis: "fact", source: "an open decision waiting on you" };
  if (openCardId) return { text: "Answer the decision open on this step", basis: "fact", source: "the task" };
  if (instructions.length > 0) {
    const checked = new Set(step?.checked ?? []);
    const index = instructions.findIndex((_, i) => !checked.has(i));
    if (index >= 0) return { text: `Instruction ${index + 1}: ${instructions[index].text}`, basis: "fact", source: "the step's first unchecked instruction" };
  }
  if (task && task.owner !== "operator" && task.status === "running") {
    return { text: `Nothing of yours yet: ${personName(task.persona, people)} is working on it`, basis: "fact", source: "the task" };
  }
  const failing = (step?.live?.prs ?? []).find((pr) => pr.state !== "merged" && pr.state !== "closed" && (pr.checks === "failing" || pr.mergeable === "conflicts"));
  if (failing) return { text: `Look at why ${prWords(failing.url)} ${failing.mergeable === "conflicts" ? "conflicts with its base" : "fails its checks"}`, basis: "guess", source: "the pull request as last read" };
  const ready = (step?.live?.prs ?? []).find((pr) => (pr.state === "open") && pr.checks === "passing" && pr.mergeable === "clean");
  if (ready) return { text: `Review and merge ${prWords(ready.url)}`, basis: "guess", source: "the pull request as last read" };
  if (task?.status === "failed") return { text: "Decide whether to try it again or change the step", basis: "guess", source: "its last attempt failed" };
  return null;
}

/** One thing that changed while the operator was away. */
export interface Change {
  /** ISO time, when the record holds one. */
  at: string | null;
  text: string;
  /** It touches the step the operator was on. */
  touches: boolean;
}

/** What the operator last saw: enough to say what changed since, kept on the host (src/loop/lastLook.ts). */
export type Look = Pick<LastLook, "at" | "seen" | "nextAction">;

/** The look a kept snapshot holds. */
export function lookOf(kept: KeptRecord, focus: KeptRecord["focus"] = kept.focus): LastLook {
  return { focus, at: kept.at, seen: kept.seen, nextAction: kept.record.nextAction?.text ?? null };
}

/** The later of two looks; the host's wins a tie. */
export function laterLook<T extends Look>(host: T | null, device: T | null): T | null {
  if (!host || !Number.isFinite(Date.parse(host.at))) return device;
  if (!device || !Number.isFinite(Date.parse(device.at))) return host;
  return Date.parse(device.at) > Date.parse(host.at) ? device : host;
}

/** "3 minutes old", "16 hours old", "2 days old": how old a snapshot is. */
export function ageWords(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(minutes)) return "of unknown age";
  if (minutes < 1) return "less than a minute old";
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} old`;
  if (minutes < 60) return count(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? count(hours, "hour") : count(Math.floor(hours / 24), "day");
}

/** The last record the app drew, kept on this device for when the host can't be reached (client/workingRecord.ts). */
export interface KeptRecord {
  /** The protected focus it belongs to. */
  focus: Pick<FocusSubject, "kind" | "id" | "project">;
  /** When the operator last had it on screen. */
  at: string;
  record: WorkingRecord;
  /** Keys of things that carry no time of their own: kept drafts and pull request states. */
  seen: string[];
}

function prKey(pr: { url: string; state: string; checks: string; mergeable: string }): string {
  return `pr:${pr.url}:${pr.state}:${pr.checks}:${pr.mergeable}`;
}

/** The time-less keys a kept record remembers. */
export function seenKeys(input: Pick<RecordInput, "step" | "drafts"> & { board: Board | null }): string[] {
  const keys: string[] = [];
  for (const item of input.drafts ?? []) if (!item.removed) keys.push(`draft:${item.id}`);
  for (const step of input.board?.steps ?? []) for (const pr of step.live?.prs ?? []) keys.push(prKey(pr));
  return keys;
}

const after = (iso: string | null | undefined, since: number) => !!iso && Number.isFinite(Date.parse(iso)) && Date.parse(iso) > since;

/**
 * What changed since the operator was last on the step, oldest first, with the
 * changes that touch it marked. `unknown` names the sources that couldn't be read.
 */
export function changesSince(kept: Look, now: WorkingRecord, input: RecordInput & { board: Board | null }): { changes: Change[]; unknown: string[] } {
  const since = Date.parse(kept.at);
  const seen = new Set(kept.seen);
  const keys = stepKeys(input.focus, input.step, input.task);
  const changes: Change[] = [];
  const unknown: string[] = [];

  if (input.messages) {
    for (const message of input.messages) {
      if (!after(message.at, since)) continue;
      const words = textOf(message);
      const thread = message.thread?.title ? ` in “${message.thread.title}”` : "";
      changes.push({ at: message.at, text: `${speakerName(message, input.people)}${thread}: ${words ? clip(words, 120) : "a message with no words"}`, touches: !!message.thread && keys.has(message.thread.key) });
    }
  } else unknown.push("The project's conversation couldn't be read, so what was said since is unknown.");

  for (const task of input.tasks ?? []) {
    task.attempts.forEach((attempt) => {
      if (!after(attempt.endedAt, since)) return;
      const who = personName(attempt.persona, input.people);
      changes.push({ at: attempt.endedAt, text: `${who} ${attempt.outcome === "done" ? "finished" : attempt.outcome === "failed" ? "stopped, unfinished," : "asked for you on"} “${task.title}”${attempt.summary ? `: ${clip(attempt.summary, 120)}` : ""}`, touches: task.id === input.task?.id });
    });
  }
  if (!input.tasks) unknown.push("The project's tasks couldn't be read, so worker reports since are unknown.");

  for (const step of input.board?.steps ?? []) {
    const own = input.focus.kind === "step" && step.code === input.focus.id;
    if (after(step.doneAt, since)) changes.push({ at: step.doneAt!, text: `${step.code} “${step.title}” was marked done`, touches: own });
    if (after(step.cameBack?.at, since)) changes.push({ at: step.cameBack!.at, text: `${step.code} “${step.title}” came back from the back burner`, touches: own });
    for (const pr of step.live?.prs ?? []) {
      if (seen.has(prKey(pr))) continue;
      const known = kept.seen.some((key) => key.startsWith(`pr:${pr.url}:`));
      if (!known && !after(pr.mergedAt, since)) continue;
      changes.push({ at: pr.mergedAt, text: `${prWords(pr.url)} (${step.code}) is now ${pr.state}, checks ${pr.checks}${pr.mergeable === "conflicts" ? ", conflicts with its base" : ""}`, touches: own || (input.step?.prs ?? []).includes(pr.url) });
    }
  }
  if (!input.board) unknown.push("The Focus Board couldn't be read, so step changes since are unknown.");

  for (const card of input.cards ?? []) {
    if (!after(card.createdAt, since)) continue;
    const touches = card.id === (input.task?.openCardId ?? input.step?.task?.openCardId) || (!!input.task && card.taskId === input.task.id);
    changes.push({ at: card.createdAt, text: `A decision opened: ${card.plain?.sentence ?? card.title}`, touches });
  }
  if (!input.cards) unknown.push("Open decisions couldn't be read, so new ones are unknown.");

  if (input.drafts) {
    const beside = new Set(draftsBeside(input.drafts, input.step, input.task).map((item) => item.id));
    for (const item of input.drafts) {
      if (item.removed || seen.has(`draft:${item.id}`)) continue;
      changes.push({ at: null, text: `Kept ${item.kind === "idea" ? "an idea" : `a ${item.kind}`}: ${clip(item.text, 120)}`, touches: beside.has(item.id) });
    }
  } else unknown.push("Kept drafts couldn't be read, so ideas kept since are unknown.");

  const was = kept.nextAction;
  const is = now.nextAction?.text ?? null;
  if (was !== is) changes.push({ at: null, text: `The next action changed. It was: ${was ?? "unknown"}`, touches: true });

  changes.sort((a, b) => (a.at && b.at ? Date.parse(a.at) - Date.parse(b.at) : a.at ? -1 : b.at ? 1 : 0));
  return { changes, unknown };
}

/** A return is a fresh opening after this long away. */
export const RETURN_AFTER_MS = 15 * 60_000;

export function isReturn(kept: Look | null, now: number): boolean {
  return !!kept && Number.isFinite(Date.parse(kept.at)) && now - Date.parse(kept.at) >= RETURN_AFTER_MS;
}
