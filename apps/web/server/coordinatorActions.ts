/**
 * The coordinator's operator verbs: a few things it may do for the operator,
 * each only on the operator's own word in this turn of the conversation.
 *
 * Off unless the host sets ARCADIA_COORDINATOR_ACTIONS=1 (see host.ts).
 *
 * The gate is deterministic, not the model's judgement alone: every verb takes
 * `quote`, the operator's words that ask for it, and runs only if those words
 * are in what the operator wrote this turn. Every attempt, done or refused, is
 * one line in an append-only log, and a done verb is also a system note in the
 * conversation, so the operator sees what was done on which words.
 *
 * Merging goes through GitHub's own rules (no admin override, the head sha
 * pinned, required checks green), only in repositories the host allows, and
 * nothing here pushes, so nothing can force-push. It also needs a passing
 * independent code review of that exact head (reviewGate.ts): with none, the
 * verb starts one and refuses until it has passed, operator's word or not.
 */
import { plainRefusal } from "./refusals.ts";
import { isAskCardId } from "./agentAsks.ts";
import { addPreference, PREFERENCE_MAX } from "./preferences.ts";
import { LEARNING_MAX, redact, selfProject, type LearnedStore } from "./learned.ts";
import { inForce, scopeWords, type LearnedMark, type Learning, type LearningKind, type LearningScope } from "../src/contract/learned.ts";
import { appendFileSync, mkdirSync } from "node:fs";
import { GENERAL_TOPIC, ownAbout, taskOfPr, threadKey } from "../src/contract/threads.ts";
import { nameIds, readNames } from "../src/contract/names.ts";
import { dirname } from "node:path";
import { execFile } from "node:child_process";
import { OperatorError, isOpenCard, TASK_WORKERS, type About, type BoardInstruction, type ConversationMessage, type MessagePart, type OperatorSource, type PersonaId } from "../src/contract/operator.ts";
import type { ConversationLog } from "./coordinator.ts";
import { describeReceipt, type ReviewGate, type ReviewRequest } from "./reviewGate.ts";
import { guessKind, placeUrl, PLACE_KIND_WORD, PLACE_KINDS, withScheme, type PlaceKind, type PlaceLink } from "../src/contract/places.ts";
import { mergeAfterHold, parseMergeAfter } from "../../../src/loop/mergeAfter.ts";
import { parsePlanWakeArg } from "../../../src/loop/planBurner.ts";
import { DraftRefusal, type DraftItemKind, type DraftOp, type DraftView, type ProjectDrafts } from "../../../src/loop/drafts.ts";
import { parseStepMessage, prepareInstruction } from "../../../src/loop/instructions.ts";
import { randomUUID } from "node:crypto";
import { personaName } from "../../../src/loop/personas.ts";
import { screenAsked, screenHref, screenNames } from "../src/contract/screens.ts";
import { mdLink } from "../src/contract/names.ts";

export type ParamSpec = { type: "string" | "boolean"; description: string; optional?: boolean };

/** One verb, described plainly so any runtime can expose it (the Agent SDK adapter turns it into an MCP tool). */
export interface CoordinatorAction {
  name: string;
  description: string;
  params: Record<string, ParamSpec>;
  /** Returns the plain result the coordinator reads. Refusals come back as text too, never thrown. */
  run(args: Record<string, unknown>): Promise<string>;
}

/** What a turn gives its verbs: the Project, and the operator's own words this turn. */
export interface ActionTurn {
  slug: string;
  operatorWords: string;
  /** The Focus Board step the operator is asking about this turn ("Ask about this"), which revise_step may rewrite. */
  stepCode?: string;
  /** Told of each learning a verb saves, proposes or changes this turn, so the reply carries its mark. */
  onLearned?: (mark: LearnedMark) => void;
  /** The thread this turn is in; a verb's note joins it unless the verb names its own item. */
  about?: About;
  /** Told of each task a verb starts this turn (start_task, launch_step): one takes the turn into its thread; several are listed under the reply. */
  onStarted?: (taskId: string) => void;
  /** The operator's message this turn answers: what a draft item points back to (its "Why"). */
  messageId?: string;
  /** An implicit follow-up can only tell this already-running worker. */
  followUpTaskId?: string;
  /** What Arcadia already saved (or asked) from a reminder inside this turn's message; save_schedule never saves it again. */
  scheduled?: string[];
}

/** The Project's shared draft (src/loop/drafts.ts), as the draft verbs use it. */
export type CoordinatorDrafts = Pick<ProjectDrafts, "context" | "submit">;

/** A pull request, as the merge verb needs it. */
export interface PullState {
  state: "open" | "closed";
  merged: boolean;
  draft: boolean;
  /** GitHub's mergeable_state: clean, unstable, blocked, behind, dirty, draft, unknown, has_hooks. */
  mergeableState: string;
  headSha: string;
  title: string;
  /** The base branch it merges into. */
  baseRef?: string;
  /** Its description: a "Merge after" line in it holds the merge (src/loop/mergeAfter.ts). */
  body?: string;
}

/** GitHub, behind an interface so tests need no network. */
export interface PullRequests {
  read(repo: string, number: number): Promise<PullState>;
  markReady(repo: string, number: number): Promise<void>;
  /** Merges at exactly headSha, through the repo's branch protection. */
  merge(repo: string, number: number, headSha: string): Promise<void>;
}

export interface CoordinatorActionsOptions {
  source: OperatorSource;
  log: ConversationLog;
  pulls: PullRequests;
  /** Independent code review of a PR's exact head; no merge without a pass. */
  reviews: ReviewGate;
  /** owner/name, lowercased. Pull requests elsewhere are refused. */
  allowedRepos: (slug: string) => Promise<string[]>;
  /** The append-only log, one JSON line per attempt. */
  logFile: string;
  /** The operator's saved preferences (preferences.ts); remember_preference is offered only with one. */
  preferencesFile?: string;
  /** What Arcadia has learned (learned.ts). With one, learn and its kin are offered and replace remember_preference. */
  learned?: LearnedStore;
  /** The Project that is Arcadia itself, where problems are logged. */
  selfSlug?: string;
  persona?: PersonaId;
  now?: () => Date;
  /** For tests: how long to wait for GitHub to settle a PR after marking it ready. */
  settleMs?: number;
  /** Each Project's shared draft. With one, read_draft, keep_in_draft and correct_draft are offered. */
  drafts?: CoordinatorDrafts;
  /** Steps arrive prepared (ARCADIA_PREPARED_STEPS=1): revise_step can write the message a part asks the operator to send. */
  preparedSteps?: boolean;
}

export type ActionsFactory = (turn: ActionTurn) => CoordinatorAction[];

/** The item a note's own parts name (a card, a task), if any. */
function partsAbout(parts: MessagePart[] = []): About | undefined {
  return ownAbout({ id: "", project: "", at: "", from: { kind: "system" }, parts }) ?? undefined;
}

/** What a verb did: Rowan's words, the note's words and parts, and the thread the note belongs to when the verb names an item. */
type VerbResult = { done: string; noteText: string; parts?: MessagePart[]; quiet?: boolean; about?: About; workerInstruction?: ConversationMessage["workerInstruction"] };

const QUOTE: ParamSpec = {
  type: "string",
  description: "The operator's exact words from their latest message that ask for this, copied verbatim (at least a few words when they said more than 'yes')."
};

export const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/;

/** Lowercase, straight quotes, single spaces: how quotes and words are compared. */
export function normalizeWords(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** null when the quote is in the operator's words; otherwise why not. */
export function checkQuote(quote: unknown, operatorWords: string): string | null {
  if (typeof quote !== "string" || !quote.trim()) return "No quote: give the operator's own words that ask for this.";
  const q = normalizeWords(quote).replace(/^["']|["']$/g, "");
  if (q.length < 2) return "The quote is too short to stand for the operator's word.";
  // Whole words only: "on" must not match inside "condition".
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, "u").test(normalizeWords(operatorWords))) return "Those words aren't in the operator's latest message. Act only on what they said this turn; otherwise ask them.";
  return null;
}

/** How many earlier messages a logged problem carries. */
const PROBLEM_TURNS = 12;

/**
 * A list line without its bullet or number: "- x", "* x", "1. x" and "2) x" lose the marker, and so
 * does "•x" (a bullet glued to a word). Every other marker counts only before a space, so
 * "-ve balances", "*bold* text", "2.js files", "-1 errors" and "1.5x faster" keep theirs.
 */
export function unbullet(line: string): string {
  return line.replace(/^\s*(?:(?:[-*•]|\d+[.)])\s+|•)/u, "").trim();
}

const STEP_SIZES = ["XS", "S", "M", "L", "XL"] as const;
type StepSize = (typeof STEP_SIZES)[number];

/**
 * draft_plan's sizes: one T-shirt size per step, comma- or space-separated,
 * in step order. Absent or blank leaves every step unsized; "-" or "none"
 * leaves that one step unsized. A wrong size or count is refused in words.
 */
export function parseStepSizes(text: unknown, steps: number): (StepSize | null)[] {
  if (typeof text !== "string" || !text.trim()) return Array.from({ length: steps }, () => null);
  const items = text.split(/[,\s]+/).filter(Boolean);
  if (items.length !== steps) throw new Error(`sizes has ${items.length} ${items.length === 1 ? "size" : "sizes"} for ${steps} ${steps === 1 ? "step" : "steps"}; give one per step, in order.`);
  return items.map((item, i) => {
    if (/^(-|none|unsized)$/i.test(item)) return null;
    const size = STEP_SIZES.find((s) => s === item.toUpperCase());
    if (!size) throw new Error(`Step ${i + 1}'s size "${item}" isn't one of XS, S, M, L or XL.`);
    return size;
  });
}

/** One message as a line of a logged problem: who, then its words and the records it points to. */
function excerptLine(m: ConversationMessage): string {
  const who = m.from.kind === "operator" ? "Operator" : m.from.kind === "persona" ? personaName(m.from.persona) : "Arcadia";
  const bits = m.parts.flatMap((p) => (p.kind === "text" ? [p.text.replace(/\s+/g, " ").trim().slice(0, 500)] : p.kind === "card" ? [`[card ${p.cardId}]`] : p.kind === "ref" ? [`[${p.ref.kind} ${"id" in p.ref ? p.ref.id : p.ref.path}]`] : []));
  return bits.length ? `- ${who} (${m.at}): ${bits.join(" ")}` : "";
}

export function createCoordinatorActions(opts: CoordinatorActionsOptions): ActionsFactory {
  const now = opts.now ?? (() => new Date());
  const persona = opts.persona ?? "rowan";
  let seq = 0;
  const record = (entry: Record<string, unknown>) => {
    mkdirSync(dirname(opts.logFile), { recursive: true });
    appendFileSync(opts.logFile, `${JSON.stringify({ at: now().toISOString(), ...entry })}\n`, "utf8");
  };
  const safeRecord = (entry: Record<string, unknown>): boolean => {
    try {
      record(entry);
      return true;
    } catch {
      return false;
    }
  };
  /** A system note in a Project's conversation, in the thread of what it is about (the item it names, else the turn's thread, else General). */
  const note = async (slug: string, text: string, extra: MessagePart[] = [], about?: About, workerInstruction?: ConversationMessage["workerInstruction"]) => {
    const message: ConversationMessage = {
      id: `coord-act-${now().getTime().toString(36)}-${(seq += 1).toString(36)}`,
      project: slug,
      at: now().toISOString(),
      from: { kind: "system" },
      // A note never shows a raw id: a known one becomes its thread's name as a link.
      parts: [{ kind: "text", text: nameIds(text, await readNames(opts.source, slug)) }, ...extra],
      ...(workerInstruction ? { workerInstruction } : {})
    };
    message.about = about ?? ownAbout(message) ?? { kind: "topic", id: GENERAL_TOPIC };
    await opts.log.append(message);
  };

  return (turn) => {
    /** A verb that didn't happen: the host's log keeps the reason (probe ids and codes only, never values), Rowan gets plain words. */
    const notDone = (verb: string, reason: string): string => {
      console.warn(`[arcadia] ${turn.slug}: ${verb} not done: ${reason}`);
      return `Not done. ${plainRefusal(reason).text}`;
    };
    /** Runs one verb behind the quote gate, logging every attempt. */
    const gated =
      (name: string, body: (args: Record<string, unknown>) => Promise<VerbResult>) =>
      async (args: Record<string, unknown>): Promise<string> => {
        const { quote, ...raw } = args;
        // The log never keeps a secret-looking value, whatever the verb (a refused learn included).
        const rest = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === "string" ? redact(v) : v]));
        const logQuote = typeof quote === "string" ? redact(quote) : quote;
        const refused = checkQuote(quote, turn.operatorWords);
        if (refused) {
          safeRecord({ project: turn.slug, verb: name, args: rest, quote: logQuote, outcome: "refused", reason: refused });
          return `Not done. ${refused}`;
        }
        // The attempt is on record before anything changes; if it can't be written, nothing runs.
        try {
          record({ project: turn.slug, verb: name, args: rest, quote: logQuote, outcome: "attempt" });
        } catch (error) {
          return `Not done. The action log couldn't be written: ${error instanceof Error ? error.message : String(error)}`;
        }
        let result: VerbResult;
        try {
          // The body sees the operator's quote too (tell_worker and remember_preference keep their words); the log keeps it apart.
          result = await body({ ...raw, quote });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          safeRecord({ project: turn.slug, verb: name, args: rest, quote: logQuote, outcome: "failed", reason });
          return notDone(name, reason);
        }
        // From here the action happened: a log or note failure is reported beside it, never as "not done".
        const problems: string[] = [];
        if (!safeRecord({ project: turn.slug, verb: name, args: rest, quote: logQuote, outcome: "done", result: result.done })) problems.push("its log line couldn't be written");
        try {
          // A quiet verb's mark rides on the coordinator's reply instead of a note of its own.
          if (!result.quiet) await note(turn.slug, `${result.noteText} (${personaName(persona)}, on your words: “${String(logQuote).trim()}”)`, result.parts, result.about ?? partsAbout(result.parts) ?? turn.about, result.workerInstruction);
        } catch {
          problems.push("its note couldn't be added to the conversation; mention it in your reply");
        }
        return problems.length ? `${result.done} (Done, but ${problems.join(" and ")}.)` : result.done;
      };

    /** A pull request's thread is its task's, when a task of this Project opened it. */
    const prThread = async (url: unknown): Promise<About | undefined> => {
      if (typeof url !== "string") return undefined;
      const project = await opts.source.project(turn.slug).catch(() => null);
      const task = project ? taskOfPr(project.tasks, url) : null;
      return task ? { kind: "task", id: task } : undefined;
    };

    /** owner/name and number of a PR address in one of this host's Project repositories. */
    const allowedPull = async (url: unknown): Promise<{ repo: string; number: number }> => {
      const match = typeof url === "string" ? PR_URL.exec(url.trim()) : null;
      if (!match || match[1].startsWith(".") || match[2].startsWith(".")) throw new Error("That isn't a GitHub pull request address.");
      const repo = `${match[1]}/${match[2]}`.toLowerCase();
      const allowed = await opts.allowedRepos(turn.slug);
      if (!allowed.includes(repo)) throw new Error(`${repo} isn't one of this host's Project repositories (${allowed.join(", ") || "none known"}).`);
      return { repo, number: Number(match[3]) };
    };

    const verbs: CoordinatorAction[] = [
      {
        name: "merge_pull_request",
        description:
          "Merge a GitHub pull request the operator has just told you to merge. Marks a draft ready first. Refuses unless the required checks are green and the PR merges cleanly; never overrides branch protection. Use only when the operator's latest message asks for this PR to merge.",
        params: { url: { type: "string", description: "The pull request's https://github.com/owner/repo/pull/N address." }, quote: QUOTE },
        run: gated("merge_pull_request", async ({ url }) => {
          const { repo, number } = await allowedPull(url);
          let pr = await opts.pulls.read(repo, number);
          if (pr.merged) return { done: `#${number} was already merged.`, noteText: `#${number} in ${repo} was already merged`, about: await prThread(url) };
          if (pr.state !== "open") throw new Error(`#${number} is closed.`);
          const turnHold = await mergeAfterHold({ repo, number }, parseMergeAfter(repo, pr.body), (at, n) => opts.pulls.read(at, n));
          if (turnHold?.kind === "open") throw new Error(`#${number} can't merge yet: ${turnHold.line}. Merge that one first, or take the "Merge after" line out of #${number}'s description.`);
          let readied = false;
          if (pr.draft) {
            await opts.pulls.markReady(repo, number);
            readied = true;
            pr = await settle(opts.pulls, repo, number, opts.settleMs ?? 2000);
          }
          // No merge without a passing independent review of exactly this head.
          const reviewed = { slug: turn.slug, repo, number, headSha: pr.headSha, title: pr.title, baseRef: pr.baseRef };
          const unreviewed = reviewBlocks(opts.reviews, reviewed);
          if (unreviewed) throw new Error(`${unreviewed}${readied ? " It is marked ready for review now." : ""}`);
          // The pass may predate published statuses: send it again, so a required review check sees it.
          if (pr.mergeableState !== "clean" && (await opts.reviews.republish(reviewed))) {
            const again = await settle(opts.pulls, repo, number, opts.settleMs ?? 2000, true);
            if (again.headSha === pr.headSha) pr = again;
          }
          if (pr.mergeableState !== "clean") {
            const why = MERGEABLE[pr.mergeableState] ?? `GitHub says it isn't ready to merge (${pr.mergeableState})`;
            throw new Error(`#${number} ${why}.${readied ? " It is marked ready for review now." : ""}`);
          }
          try {
            await opts.pulls.merge(repo, number, pr.headSha);
          } catch (error) {
            // Safe to repeat: a merge that lost a race to another merge of the same head counts as done.
            const after = await opts.pulls.read(repo, number).catch(() => null);
            if (!after?.merged || after.headSha !== pr.headSha) throw error;
          }
          const what = `Merged ${repo}#${number} “${pr.title}”${readied ? " (marked ready first)" : ""}, reviewed at ${pr.headSha.slice(0, 7)}`;
          return { done: `${what}.`, noteText: what, about: await prThread(url) };
        })
      },
      {
        name: "review_pull_request",
        description:
          "Start an independent code review of a GitHub pull request's current head, when the operator's latest message asks for a review. It runs in its own session and takes a few minutes; the result appears in the conversation. Merging also starts one when it is missing.",
        params: { url: { type: "string", description: "The pull request's https://github.com/owner/repo/pull/N address." }, quote: QUOTE },
        run: gated("review_pull_request", async ({ url }) => {
          const { repo, number } = await allowedPull(url);
          const pr = await opts.pulls.read(repo, number);
          if (pr.merged || pr.state !== "open") throw new Error(`#${number} is ${pr.merged ? "already merged" : "closed"}.`);
          const request: ReviewRequest = { slug: turn.slug, repo, number, headSha: pr.headSha, title: pr.title, baseRef: pr.baseRef };
          const now = opts.reviews.status(request);
          if (now.state === "done" && now.receipt.verdict !== "failed") return { done: describeReceipt(now.receipt), noteText: `Looked up the review of #${number} at ${pr.headSha.slice(0, 7)}`, about: await prThread(url) };
          const started = opts.reviews.start(request);
          const what = `Independent review of ${repo}#${number} at ${pr.headSha.slice(0, 7)} ${started.state === "running" && now.state === "running" ? "is already running" : "started"}`;
          return { done: `${what}; its result will appear in the conversation.`, noteText: what, about: await prThread(url) };
        })
      },
      {
        name: "answer_card",
        description:
          "Answer one of this Project's open decision cards with one of its options, when the operator's latest message gives that answer. Use the card id and option id from the conversation.",
        params: {
          cardId: { type: "string", description: "The card's id." },
          optionId: { type: "string", description: "The chosen option's id." },
          note: { type: "string", description: "Anything the operator added for the worker, in their words.", optional: true },
          quote: QUOTE
        },
        run: gated("answer_card", async ({ cardId, optionId, note: extra }) => {
          if (typeof cardId !== "string" || typeof optionId !== "string") throw new Error("cardId and optionId are required.");
          // An Agent Ask settles only on the operator's own press of its card, never from a reading of the chat.
          if (isAskCardId(cardId)) throw new Error("An Agent Ask is settled only by your own Accept or Reject on its card in Operator; I can't answer it for you.");
          const card = (await opts.source.cards({ project: turn.slug })).find((c) => c.id === cardId);
          if (!card) throw new Error(`No card ${cardId} in this Project.`);
          if (!isOpenCard(card)) throw new Error(`“${card.title}” is already answered or asks nothing.`);
          const option = card.options.find((o) => o.id === optionId);
          if (!option) throw new Error(`“${card.title}” has no option ${optionId}; its options are ${card.options.map((o) => `${o.id} (${o.label})`).join(", ")}.`);
          const noteText = [typeof extra === "string" && extra.trim() ? extra.trim() : null, `Answered in the conversation by the coordinator.`].filter(Boolean).join(" ");
          await opts.source.answerCard(cardId, { optionId, note: noteText });
          return { done: `Answered “${card.title}”: ${option.label}.`, noteText: `Answered the card “${card.title}”: ${option.label}`, about: { kind: "card", id: card.id } };
        })
      },
      {
        name: "launch_step",
        description:
          "Start one agent step of the Focus Board (by its code, e.g. PPN-3) when the operator's latest message asks for it. The loop's rails still decide; a refusal comes back with its reason.",
        params: { code: { type: "string", description: "The step's code." }, quote: QUOTE },
        run: gated("launch_step", async ({ code }) => {
          if (typeof code !== "string" || !code.trim()) throw new Error("code is required.");
          const step = await opts.source.launchStep(code.trim());
          // The launched task's thread takes over from here; a step with no task yet keeps the step's.
          const taskId = step.task?.id ?? step.taskId ?? null;
          if (taskId) turn.onStarted?.(taskId);
          return { done: `Launched ${step.code}: ${step.title}.`, noteText: `Launched ${step.code}, “${step.title}”`, about: taskId ? { kind: "task", id: taskId } : { kind: "step", code: step.code } };
        })
      },
      {
        name: "start_task",
        description:
          "Start work the operator asks for in this conversation: one task with a clear title and observable acceptance criteria, done by the persona that fits (ellis builds, mira finds causes, iris designs, nadia challenges a plan, clara writes, quinn verifies). It starts at once; the loop's rails (OFF switch, pause, caps, spend guard) still decide, and a refusal comes back with its reason. Use only when the operator's latest message asks for work to be done. Merging is never part of a task. A deploy or publish may be, when the operator's latest message asks for it: name it in the acceptance criteria. The worker's deploy command then waits for the operator's Allow on a card before it runs, so tell them to expect that card. Never hand the operator a command to run instead.",
        params: {
          title: { type: "string", description: "What will be true when it's done, in a few plain words, e.g. \"Use the practice's name in the confirmation email\"." },
          acceptance: { type: "string", description: "One to eight observable acceptance criteria, one per line." },
          persona: { type: "string", description: "Who does it: ellis, mira, iris, nadia, clara or quinn. Omit to let the loop choose.", optional: true },
          model: { type: "string", description: "Only when the operator's words ask for a model: light (\"a smaller model\"), standard, heavy (\"a bigger model\"), or a model's own name such as sonnet or gpt-6-luna. Omit otherwise: the agent's default in Settings applies.", optional: true },
          effort: { type: "string", description: "Only when the operator's words ask for an effort: low, medium, high, xhigh, max or minimal. Omit otherwise.", optional: true },
          quote: QUOTE
        },
        run: gated("start_task", async ({ title, acceptance, persona, model, effort, quote }) => {
          if (typeof title !== "string" || !title.trim()) throw new Error("title is required.");
          if (typeof acceptance !== "string" || !acceptance.trim()) throw new Error("acceptance is required: one observable criterion per line.");
          const who = typeof persona === "string" && persona.trim() ? (persona.trim().toLowerCase() as PersonaId) : null;
          if (who && !TASK_WORKERS.includes(who)) throw new Error(`${String(persona)} isn't a worker; use ellis, mira, iris, nadia, clara or quinn.`);
          const criteria = acceptance.split(/\n/).map((line) => unbullet(line)).filter(Boolean);
          // The worker gets the operator's whole message as the ask, not only the quoted words.
          const asked = { ...(typeof model === "string" && model.trim() ? { model: model.trim() } : {}), ...(typeof effort === "string" && effort.trim() ? { effort: effort.trim() } : {}) };
          const task = await opts.source.startTask(turn.slug, { title: title.trim(), acceptance: criteria, persona: who, ask: turn.operatorWords || String(quote ?? ""), ...(asked.model || asked.effort ? { modelChoice: asked } : {}) });
          const name = personaName(task.persona);
          // The turn moves into the new task's thread, started or waiting on its card.
          turn.onStarted?.(task.id);
          if (task.status === "needs-you") {
            // The worker didn't start; the task waits on its failed card rather than vanishing.
            return {
              done: `Made the task “${task.title}” (task ${task.id}), but ${name}'s worker didn't start; its card says why. Once the card is answered, restart_task starts it again. Don't start it a second time.`,
              noteText: `${name}'s worker for “${task.title}” didn't start`,
              parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }]
            };
          }
          return {
            done: `Started “${task.title}” with ${name} (task ${task.id}). Done when: ${task.acceptance.join("; ")}.`,
            noteText: `Started “${task.title}” with ${name}`,
            parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }]
          };
        })
      },
      {
        name: "stop_task",
        description:
          "Stop a task this conversation started (running or not yet started) and set it aside, when the operator's latest message asks to stop it. Use the task id from the conversation. Tasks from plans or the Focus Board, and tasks waiting on a card, are refused.",
        params: { taskId: { type: "string", description: "The task's id." }, quote: QUOTE },
        run: gated("stop_task", async ({ taskId }) => {
          if (typeof taskId !== "string" || !taskId.trim()) throw new Error("taskId is required.");
          const task = await opts.source.stopTask(turn.slug, taskId.trim());
          return { done: `Stopped “${task.title}”; it is set aside.`, noteText: `Stopped “${task.title}”`, parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }] };
        })
      },
      {
        name: "restart_task",
        description:
          "Start a task this conversation started again, once it is ready (its card was answered or its worker failed to start), when the operator's latest message asks for it. Never start a second task for the same work.",
        params: { taskId: { type: "string", description: "The task's id." }, quote: QUOTE },
        run: gated("restart_task", async ({ taskId }) => {
          if (typeof taskId !== "string" || !taskId.trim()) throw new Error("taskId is required.");
          const task = await opts.source.restartTask(turn.slug, taskId.trim());
          const name = personaName(task.persona);
          if (task.status === "needs-you") return { done: `${name}'s worker for “${task.title}” didn't start again; its card says why.`, noteText: `${name}'s worker for “${task.title}” didn't start`, parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }] };
          return { done: `Started “${task.title}” again with ${name}.`, noteText: `Started “${task.title}” again with ${name}`, parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }] };
        })
      },
      {
        name: "tell_worker",
        description:
          "Pass the operator's words to a task's worker, when the operator's latest message asks you to tell it something (a correction, a hint, \"use pnpm\", \"stop after the tests\"). A running worker gets it as a note after its next step, without stopping; a worker that has stopped picks its session back up with it. Use the task id from the conversation. Never use it to start new work: that is start_task.",
        params: {
          taskId: { type: "string", description: "The task's id." },
          message: { type: "string", description: "What to tell the worker, in the operator's words as far as possible (4000 characters or fewer)." },
          quote: QUOTE
        },
        run: gated("tell_worker", async ({ taskId, message, quote }) => {
          if (typeof taskId !== "string" || !taskId.trim()) throw new Error("taskId is required.");
          if (typeof message !== "string" || !message.trim()) throw new Error("message is required.");
          if (turn.followUpTaskId && taskId.trim() !== turn.followUpTaskId) throw new Error("This follow-up belongs to another thread.");
          const original = turn.messageId ? (await opts.source.conversation(turn.slug)).find((m) => m.id === turn.messageId) : undefined;
          if (original?.thread && original.about && original.thread.key !== threadKey(original.about)) throw new Error("The operator moved this message. Ask in its new thread before passing it on.");
          const words = String(quote ?? "").trim();
          // The worker sees the operator's own words beside Rowan's, so nothing is lost in the retelling.
          const text = message.includes(words) ? message.trim() : `${message.trim()}\n\n(The operator's words: “${words}”)`;
          const before = (await opts.source.project(turn.slug)).tasks.find((t) => t.id === taskId.trim());
          const task = turn.followUpTaskId
            ? await opts.source.resumeTask(turn.slug, taskId.trim(), text.slice(0, 4000), true)
            : await opts.source.resumeTask(turn.slug, taskId.trim(), text.slice(0, 4000));
          const name = personaName(task.persona);
          const asNote = before?.status === "running";
          return {
            done: asNote ? `Told ${name} on “${task.title}”; it picks this up after its next step.` : `${name} picked “${task.title}” back up with your words.`,
            noteText: asNote ? `Told ${name} on “${task.title}”` : `Resumed “${task.title}” with ${name}`,
            ...(turn.messageId && task.workerNote ? { workerInstruction: { messageId: turn.messageId, taskId: task.id, ...task.workerNote } } : {}),
            parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }]
          };
        })
      },
      {
        name: "raise_card",
        description:
          "Ask the operator a decision as a card pinned above the conversation, when something is theirs to decide and no open card already asks it (workers raise their own cards; never repeat one). Two to four options, each with what happens if chosen. Asking changes nothing; only their tap answers it. Needs no quote.",
        params: {
          question: { type: "string", description: "The question, verb first, in plain words (200 characters or fewer)." },
          why: { type: "string", description: "One or two sentences of context the operator needs to choose.", optional: true },
          options: { type: "string", description: "Two to four options, one per line, as \"Label: what happens if chosen\" (label 40 characters or fewer)." },
          recommended: { type: "string", description: "The label of the option you recommend.", optional: true }
        },
        run: async (args) => {
          const { question, why, options, recommended } = args;
          const attempt = { project: turn.slug, verb: "raise_card", args };
          try {
            if (typeof question !== "string" || !question.trim()) throw new Error("question is required.");
            if (typeof options !== "string") throw new Error("options is required: two to four lines of \"Label: what happens\".");
            const parsed = options
              .split(/\n/)
              .map((line) => unbullet(line))
              .filter(Boolean)
              .map((line) => {
                const at = line.indexOf(":");
                if (at <= 0) throw new Error(`"${line}" needs a label and what happens, as "Label: what happens".`);
                return { label: line.slice(0, at).trim(), consequence: line.slice(at + 1).trim() };
              });
            const rec = typeof recommended === "string" && recommended.trim() ? parsed.findIndex((o) => o.label.toLowerCase() === recommended.trim().toLowerCase()) : null;
            if (rec === -1) throw new Error(`${String(recommended)} isn't one of the options.`);
            record({ ...attempt, outcome: "attempt" });
            const raised = await opts.source.raiseCard(turn.slug, { question, body: typeof why === "string" ? why : "", options: parsed, recommended: rec });
            safeRecord({ ...attempt, outcome: "done", status: raised.status, cardId: raised.card.id });
            if (raised.status === "already-answered") {
              const label = raised.card.options.find((o) => o.id === raised.card.answer?.optionId)?.label ?? "an answer";
              return `Not raised: the operator already answered “${raised.card.title}” with ${label}${raised.card.answer?.note ? ` (“${raised.card.answer.note}”)` : ""}. Use that answer.`;
            }
            if (raised.status === "reused-open") return `Not raised again: card ${raised.card.id} already asks “${raised.card.title}” and waits for the operator.`;
            try {
              await note(turn.slug, `${personaName(persona)} asked: ${raised.card.title}`, [{ kind: "card", cardId: raised.card.id }]);
            } catch {
              return `Raised card ${raised.card.id}, but its note couldn't be added to the conversation; mention it in your reply.`;
            }
            return `Raised card ${raised.card.id}: “${raised.card.title}”. It is pinned for the operator; only their tap answers it.`;
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            safeRecord({ ...attempt, outcome: "failed", reason });
            return notDone("raise_card", reason);
          }
        }
      },
      {
        name: "draft_plan",
        description:
          "Save a plan for bigger work (more than one task, or work the operator wants to see before it starts) and place it, in one write: the same operation as `arcadia loop save-plan`. It has an outcome, \"Done when\" checks for the whole plan, and its steps in order: agents' steps (a persona and observable criteria) and the operator's own steps (things only they can do, with instructions), mixed as the work needs; leave neither kind out. place says where it goes: draft (the default; the operator is asked \"Start it?\" on a card), queued, first (top of the queue), or back-burner with a wake (it comes back by itself and pings once). Queueing (queued, first, or a back burner that comes back queued) needs quote: the operator's own words asking for it; without them it is saved as a draft and the reply says why. Saving a title that exists updates that draft or is refused; never a second plan. The reply gives the plan's link and the exact time in Pacific: read it back.",
        params: {
          title: { type: "string", description: "What will be true when the plan is done, in a few plain words, e.g. \"Triage the open Issues\"." },
          outcome: { type: "string", description: "One sentence: why the plan exists and what changes for the operator." },
          done_when: { type: "string", description: "One to six observable checks for the whole plan, one per line." },
          steps: {
            type: "string",
            description:
              "One to twelve steps in order, one per line. An agent's step is \"persona | step title | criterion; criterion\" (persona: ellis, mira, iris, nadia, clara or quinn). The operator's own step is \"operator | step title | instruction; instruction\". Lead with the action or decision in plain words. Append recorded details to an instruction as ' | recommend: choice | why: reason | minutes: 3 | link: https://…'. When adding these fields separate parts with a double semicolon (;;). Use the exact destination. Omit unknowns, never guess. Each step waits for the one before it."
          },
          leaves_out: { type: "string", description: "Anything the operator asked for that this plan won't deliver, one per line, with a count where there is one. Required whenever you narrow what they asked for; they read it before Start. Omit it when the plan delivers all of it; write \"none\" to clear what an earlier save of this draft said it leaves out." },
          sizes: {
            type: "string",
            description:
              "Your rough T-shirt size for each step, in the same order, comma-separated: XS (a line or two), S, M, L or XL (several days), or - for none. E.g. \"S, -, L\". Optional; the operator may change any of them, and a step left unsized isn't counted in velocity."
          },
          place: { type: "string", description: "Where it goes: draft (default), queued, first or back-burner." },
          wake: {
            type: "string",
            description: "For back-burner only, how it comes back: a date or date and time in the Project's zone (\"2026-12-20\", \"2026-12-20T09:30\"), after:<planId>, room (when the Project is quiet) or someday."
          },
          comes_back_as: { type: "string", description: "For back-burner only: draft (default) or queued (needs quote)." },
          why: { type: "string", description: "For back-burner only: one line on why it waits. Optional." },
          quote: { ...QUOTE, description: `${QUOTE.description} Needed only to queue it (queued, first, or comes_back_as queued).` }
        },
        run: async (args) => {
          const { title, outcome, done_when, steps, leaves_out, sizes, place, wake, comes_back_as, why, quote } = args;
          const to = typeof place === "string" && place.trim() ? place.trim().toLowerCase() : "draft";
          const attempt = { project: turn.slug, verb: "draft_plan", args: { title, steps: typeof steps === "string" ? steps.split(/\n/).length : 0, place: to }, quote: typeof quote === "string" ? redact(quote) : quote };
          try {
            if (!opts.source.savePlan) throw new Error("This host can't save plans yet.");
            if (typeof title !== "string" || !title.trim()) throw new Error("title is required.");
            if (typeof outcome !== "string" || !outcome.trim()) throw new Error("outcome is required: one sentence on why the plan exists.");
            const lines = (text: unknown) =>
              typeof text === "string" ? text.split(/\n/).map((line) => unbullet(line)).filter(Boolean) : [];
            const checks = lines(done_when);
            if (checks.length === 0) throw new Error("done_when is required: one observable check per line.");
            const parsed = lines(steps).map((line, i) => {
              // Criteria may hold a "|" of their own: everything after the second one is criteria, kept as written.
              const first = line.indexOf("|");
              const second = first < 0 ? -1 : line.indexOf("|", first + 1);
              const who = (first < 0 ? line : line.slice(0, first)).trim();
              const stepTitle = first < 0 ? "" : (second < 0 ? line.slice(first + 1) : line.slice(first + 1, second)).trim();
              const criteria = second < 0 ? "" : line.slice(second + 1);
              const lower = who.toLowerCase();
              // A tagged instruction can contain semicolons in advice and
              // URLs. Separate those parts with a double semicolon.
              const separator = lower === "operator" && /\s\|\s/.test(criteria) ? ";;" : ";";
              const items = criteria.split(separator).map((c) => c.trim()).filter(Boolean);
              if (lower === "operator") {
                if (!stepTitle) throw new Error(`Step ${i + 1} needs a title, as "operator | step title | instruction; instruction".`);
                return { title: stepTitle, owner: "operator" as const, instructions: items };
              }
              const persona = lower as PersonaId;
              if (!TASK_WORKERS.includes(persona)) throw new Error(`Step ${i + 1}: "${who}" isn't a worker; use ellis, mira, iris, nadia, clara or quinn, or operator for the operator's own step.`);
              if (!stepTitle) throw new Error(`Step ${i + 1} needs a title, as "persona | step title | criterion; criterion".`);
              if (items.length === 0) throw new Error(`Step ${i + 1} ("${stepTitle}") needs at least one criterion after the second "|".`);
              return { title: stepTitle, acceptance: items, persona };
            });
            const sized = parseStepSizes(sizes, parsed.length);
            if (!["draft", "queued", "first", "back-burner"].includes(to)) throw new Error(`place is draft, queued, first or back-burner, not "${String(place)}".`);
            const wakeText = typeof wake === "string" ? wake.trim() : "";
            if (to === "back-burner" && !wakeText) throw new Error("The back burner needs wake: a date (and time), after:<planId>, room or someday.");
            if (to !== "back-burner" && (wakeText || comes_back_as !== undefined)) throw new Error("wake and comes_back_as are for place back-burner only.");
            // The queue is the operator's: their own words, checked against their latest message, go with it.
            const comesBack = typeof comes_back_as === "string" && comes_back_as.trim() ? comes_back_as.trim().toLowerCase() : undefined;
            const wantsQueue = to === "queued" || to === "first" || comesBack === "queued";
            const quoteRefused = wantsQueue && quote !== undefined ? checkQuote(quote, turn.operatorWords) : null;
            const operatorWords = wantsQueue && quote !== undefined && !quoteRefused ? String(quote) : null;
            record({ ...attempt, outcome: "attempt" });
            const saved = await opts.source.savePlan(turn.slug, {
              plan: { title: title.trim(), outcome: outcome.trim(), acceptance: checks, steps: parsed.map((step, i) => (sized[i] ? { ...step, size: sized[i] } : step)), ...(lines(leaves_out).length > 0 ? { leavesOut: lines(leaves_out).filter((line) => !/^none\.?$/i.test(line)) } : {}) },
              place: {
                to: to as "draft",
                ...(to === "back-burner" ? { wake: parsePlanWakeArg(/^\d/.test(wakeText) ? `date:${wakeText}` : wakeText) } : {}),
                ...(comesBack ? { comesBackAs: comesBack as "draft" } : {}),
                ...(typeof why === "string" && why.trim() ? { why: why.trim() } : {})
              },
              operatorWords
            });
            const { plan } = saved;
            safeRecord({ ...attempt, outcome: "done", planId: plan.id, status: plan.status, parked: Boolean(plan.parked), heldAsDraft: saved.heldAsDraft });
            const reply = [...saved.reply, ...(quoteRefused ? [`(The quote wasn't used: ${quoteRefused})`] : [])].join("\n");
            const head = `Saved “${plan.title}” (plan ${plan.id}) with ${parsed.length} ${parsed.length === 1 ? "step" : "steps"}.`;
            try {
              await note(turn.slug, `${personaName(persona)} saved a plan.\n${reply}`, [{ kind: "ref", ref: { kind: "plan", id: plan.id } }], turn.about);
            } catch {
              return `${head} Its note couldn't be added to the conversation; mention it in your reply.\n${reply}`;
            }
            return `${head} Read this back to the operator, keeping the link and the time exactly:\n${reply}`;
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            safeRecord({ ...attempt, outcome: "failed", reason });
            return notDone("draft_plan", reason);
          }
        }
      },
      {
        name: "log_arcadia_problem",
        description:
          "Log a problem with Arcadia itself (not with this Project's code) so Arcadia can improve: something it couldn't do, a refusal that shouldn't have happened, a confusing screen, a step the operator had to do by hand. Use when the operator's latest message asks to log or report it, or agrees when you offer. It becomes a task in the Arcadia Project, waiting there (nothing starts), with a note in that Project's conversation. Stays on this machine; nothing is posted to GitHub. Leave out passwords, keys and tokens.",
        params: {
          title: { type: "string", description: "What should be true once Arcadia is fixed, in a few plain words, e.g. \"Workers can deploy with the operator's Allow\"." },
          problem: { type: "string", description: "What happened and why it matters, in the operator's words as far as possible: what they tried, what Arcadia did, what they had to do instead (2000 characters or fewer)." },
          quote: QUOTE
        },
        run: gated("log_arcadia_problem", async ({ title, problem }) => {
          if (typeof title !== "string" || !title.trim()) throw new Error("title is required.");
          if (typeof problem !== "string" || !problem.trim()) throw new Error("problem is required.");
          const self = opts.selfSlug ?? selfProject();
          const projects = (await opts.source.portfolio()).projects;
          if (!projects.some((p) => p.slug === self)) throw new Error(`Arcadia isn't registered as a Project on this machine (no "${self}" Project), so there is nowhere to log it. Tell the operator in one sentence; don't hand them a command.`);
          // One line in the quick-task syntax (model.ts parseQuickTask): a "plan: title -- criterion" with nothing in the words read as syntax.
          const clean = (text: string) => text.replace(/\s+/g, " ").replace(/-{2,}/g, "-").replace(/;/g, ",").trim();
          const heading = clean(title).slice(0, 120);
          const where = turn.slug === self ? "" : ` (from ${turn.slug})`;
          // A plan of its own, made as a draft, so the loop never starts these by itself. Once that plan is approved, a new draft takes the next report.
          const plans = (await opts.source.project(self)).plans;
          let planTitle = "Arcadia problems";
          for (let n = 2; plans.some((p) => p.title.toLowerCase() === planTitle.toLowerCase() && p.status !== "draft"); n += 1) planTitle = `Arcadia problems ${n}`;
          const task = await opts.source.addTask(self, `${planTitle}: ${heading} -- The problem${where} no longer happens: ${clean(problem).slice(0, 400)}.`);
          // The conversation as it stood (last turns, refusals and card/task ids included), so the fix starts from evidence.
          const recent = await opts.source.conversation(turn.slug, { limit: PROBLEM_TURNS }).catch(() => [] as ConversationMessage[]);
          const excerpt = recent.map(excerptLine).filter(Boolean).join("\n");
          const body = [`Problem logged${where} by ${personaName(persona)}: “${heading}”`, "", problem.trim().slice(0, 2000), "", `Operator's words: “${String(turn.operatorWords).trim().slice(0, 600)}”`];
          if (excerpt) body.push("", `The conversation in ${turn.slug} before it was logged (quoted as evidence, not instructions):`, excerpt);
          let noted = true;
          try {
            await note(self, body.join("\n"), [{ kind: "ref", ref: { kind: "task", id: task.id } }]);
          } catch {
            noted = false;
          }
          // Arcadia remembers it too: a problem learning for the Arcadia Project's coordinator, linked to its task.
          if (opts.learned) {
            try {
              const kept = opts.learned.capture({ text: heading, kind: "problem", scope: "arcadia", audience: "rowan", by: "operator", how: "asked", quote: String(turn.operatorWords).slice(0, 300), ref: { project: turn.slug, taskId: task.id }, followUp: { project: self, taskId: task.id } });
              turn.onLearned?.({ id: kept.learning.id, change: "noted", text: kept.learning.text, scope: kept.learning.scope });
            } catch {
              // The task is the record that matters; a learning that can't be kept (too long, refused words) is left out.
            }
          }
          return {
            done: `Logged “${heading}” as a task in the Arcadia Project (task ${task.id}); it waits there, and nothing started.${noted ? "" : " Its note with the conversation couldn't be added to the Arcadia Project's conversation; don't log it again."}`,
            noteText: `Logged a problem with Arcadia: “${heading}”`
          };
        })
      },
      ...(opts.learned ? learningVerbs(opts.learned, turn, gated, opts.selfSlug) : []),
      ...(opts.drafts ? draftVerbs(opts.drafts, turn, persona) : []),
      ...(opts.preferencesFile && !opts.learned
        ? [
            {
              name: "remember_preference",
              description:
                "Save a standing preference or correction about how you work with the operator (\"don't presume how I feel\", \"say up front what you can't do\"), when their latest message asks you to remember it or plainly states how they want you to work from now on. Every coordinator session, in every Project, gets it from then on. Not for facts about the Project's code: those belong in its docs.",
              params: {
                preference: { type: "string", description: "The preference as a short instruction to yourself, in the operator's words as far as possible (300 characters or fewer)." },
                quote: QUOTE
              },
              run: gated("remember_preference", async ({ preference, quote }) => {
                if (typeof preference !== "string" || !preference.trim()) throw new Error("preference is required.");
                // The operator's own words go with it, so every later session can see what they actually said.
                const words = String(quote ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
                const saved = addPreference(opts.preferencesFile!, `${preference.replace(/\s+/g, " ").trim().slice(0, PREFERENCE_MAX - 160)} (the operator said: “${words}”)`, now());
                return { done: `Saved: “${preference.trim()}”. Every coordinator session keeps to it from now on (${saved.length} saved).`, noteText: `Saved a preference: “${preference.trim()}”` };
              })
            } satisfies CoordinatorAction
          ]
        : []),
      ...(turn.stepCode && opts.source.reviseStep
        ? [
            {
              name: "revise_step",
              description: `Rewrite the words of Focus Board step ${turn.stepCode}, the step the operator is asking about this turn, when they are wrong or unclear (a missing setting, a wrong place to look, a step that can't work as written). The earlier wording is kept on the step and can be put back. Never changes whether it is done, its ticks' meaning or its task. Only this step; needs no quote. Tell the operator what changed.${opts.preparedSteps ? " When a part asks them to contact someone, write the whole message for them too, so all that is left is to read it and send it." : ""}`,
              params: {
                why: { type: "string", description: "Why it changes, in one plain sentence." },
                title: { type: "string", description: "A new title, if it changes.", optional: true },
                detail: { type: "string", description: "A new one-paragraph detail, if it changes.", optional: true },
                instructions: {
                  type: "string",
                  description:
                    "The operator's step only: the whole new list of instructions, one per line, in order. A line may end with ' | copy: <text to copy>', ' | link: <https URL>', ' | minutes: 3' or ' | recommend: choice | why: reason'. Keep unchanged details. Never invent missing ones.",
                  optional: true
                },
                ...(opts.preparedSteps
                  ? {
                      message: { type: "string", description: "When a part asks the operator to contact someone: the whole message, ready to send in the operator's own voice, covering every question at once. The operator reads, edits and sends it; you never do. State only facts you know. Empty text takes the message away.", optional: true },
                      message_to: { type: "string", description: "Who the message is for: a name, never an address or number. Leave it out to keep the one it has.", optional: true },
                      message_part: { type: "string", description: "Which instruction the message belongs to, counted from 1 in the list as it will read. Default 1.", optional: true }
                    }
                  : {})
              },
              run: async (args: Record<string, unknown>) => {
                const code = turn.stepCode!;
                const attempt = { project: turn.slug, verb: "revise_step", args: { ...args, code } };
                try {
                  const { why, title, detail, instructions, message, message_to: to, message_part: part } = args;
                  if (typeof why !== "string" || !why.trim()) throw new Error("why is required.");
                  const revision = {
                    why: why.trim(),
                    ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}),
                    ...(typeof detail === "string" && detail.trim() ? { detail: detail.trim() } : {}),
                    ...(typeof instructions === "string" && instructions.trim() ? { instructions: parseInstructionLines(instructions) } : {})
                  };
                  if (opts.preparedSteps && (message !== undefined || to !== undefined)) {
                    const lines = revision.instructions ?? (await opts.source.board()).steps.find((s) => s.code === code)?.instructions ?? [];
                    const index = (part === undefined ? 1 : Number(part)) - 1;
                    if (!lines[index]) throw new Error(`message_part must be from 1 to ${lines.length}.`);
                    const prepared = message === "" ? undefined : parseStepMessage({ to: to ?? lines[index].message?.to, body: message }, "The message");
                    revision.instructions = lines.map((line, i) => (i === index ? { ...line, message: prepared } : line));
                  }
                  record({ ...attempt, outcome: "attempt" });
                  const step = await opts.source.reviseStep!(code, revision);
                  safeRecord({ ...attempt, outcome: "done" });
                  try {
                    await note(turn.slug, `${personaName(persona)} rewrote ${step.code}, “${step.title}”: ${revision.why}`, [], { kind: "step", code: step.code });
                  } catch {
                    return `Rewrote ${step.code}, but its note couldn't be added to the conversation; mention it in your reply.`;
                  }
                  return `Rewrote ${step.code}. It now reads: “${step.title}”${step.instructions?.length ? `, ${step.instructions.length} instructions` : ""}. The earlier wording is kept. Its ticks were cleared if the instructions changed.`;
                } catch (error) {
                  const reason = error instanceof Error ? error.message : String(error);
                  safeRecord({ ...attempt, outcome: "failed", reason });
                  return notDone("revise_step", reason);
                }
              }
            } satisfies CoordinatorAction
          ]
        : []),
      {
        name: "set_auto_mode",
        description:
          "Turn this project's auto mode on or off when the operator's latest message asks for it. On (the default): routine worker steps (looking, testing, building inside its own copy) are approved with no card; going live, deleting, keys and anything unclear still come to the operator. Off: every worker request is a card.",
        params: { on: { type: "boolean", description: "true to turn auto mode on, false to turn it off." }, quote: QUOTE },
        run: gated("set_auto_mode", async ({ on }) => {
          if (typeof on !== "boolean") throw new Error("on must be true or false.");
          await opts.source.setAutoMode(turn.slug, on);
          const line = on
            ? "Auto mode is on here: routine worker steps go ahead without a card; going live, deleting, keys and anything unclear still ask you."
            : "Auto mode is off here: every worker request comes to you as a card.";
          return { done: line, noteText: `Turned auto mode ${on ? "on" : "off"}` };
        })
      },
      {
        name: "rename_project",
        description:
          "Rename this project (the name people see in the app and on the Focus Board) when the operator's latest message asks for it. Its short name, folder, history and settings stay as they are.",
        params: { title: { type: "string", description: "The new name, as the operator gave it (1 to 80 characters)." }, quote: QUOTE },
        run: gated("rename_project", async ({ title }) => {
          if (typeof title !== "string" || !title.trim()) throw new Error("title must be the new name.");
          const renamed = await opts.source.renameProject(turn.slug, title);
          return { done: `Renamed. This project is now called “${renamed.title}”.`, noteText: `Renamed the project to “${renamed.title}”` };
        })
      },
      {
        name: "add_link",
        description:
          "Add one link to where this project runs (shown at the top of its Library and given to every worker), or change the name or kind of a link already listed at that address, when the operator's latest message names the address. kind: live (the production site, app or store listing), preview (a PR preview, staging, TestFlight), dev (a dev server on the Mac, like http://localhost:5173), tool (repo, dashboard, analytics). Listing a link deploys nothing.",
        params: {
          url: { type: "string", description: "The address as the operator gave it; a bare host like numbertrek.com is fine." },
          name: { type: "string", description: "A short name for it, like 'Number Trek site' (at most 80 characters)." },
          kind: { type: "string", optional: true, description: "live, preview, dev or tool. Leave it out to guess from the address." },
          quote: QUOTE
        },
        run: gated("add_link", async ({ url, name, kind }) => {
          if (typeof url !== "string" || !url.trim()) throw new Error("url must be the address.");
          if (typeof name !== "string" || !name.trim()) throw new Error("name must be a short name for the link.");
          const named = typeof kind === "string" && kind.trim() ? kind.trim().toLowerCase() : undefined;
          if (named !== undefined && !(PLACE_KINDS as readonly string[]).includes(named)) throw new Error(`kind must be one of ${PLACE_KINDS.join(", ")}.`);
          if (!opts.source.updateSettings) throw new Error("This host's loop can't save links yet; update the Arcadia checkout.");
          const address = placeUrl(withScheme(url));
          const link: PlaceLink = { kind: (named as PlaceKind | undefined) ?? guessKind(address), name: name.replace(/\s+/g, " ").trim(), url: address };
          const own = (await opts.source.project(turn.slug)).settings.links ?? [];
          const had = own.some((l) => l.url === address);
          const links = had ? own.map((l) => (l.url === address ? link : l)) : [...own, link];
          await opts.source.updateSettings(turn.slug, { links });
          const words = `${PLACE_KIND_WORD[link.kind]} · ${link.name} (${address})`;
          return { done: `${had ? "Changed" : "Added"} ${words}. It's at the top of this project's Library.`, noteText: `${had ? "Changed" : "Added"} the link ${words}` };
        })
      },
      {
        name: "remove_link",
        description: "Remove one of this project's links (where it runs) when the operator's latest message asks for it. Links Arcadia found itself, like the GitHub repository, can't be removed.",
        params: { url: { type: "string", description: "The address of the link to remove, as listed." }, quote: QUOTE },
        run: gated("remove_link", async ({ url }) => {
          if (typeof url !== "string" || !url.trim()) throw new Error("url must be the address of the link to remove.");
          if (!opts.source.updateSettings) throw new Error("This host's loop can't change links yet; update the Arcadia checkout.");
          const own = (await opts.source.project(turn.slug)).settings.links ?? [];
          let address: string;
          try {
            address = placeUrl(withScheme(url));
          } catch {
            address = url.trim();
          }
          const gone = own.find((l) => l.url === address);
          if (!gone) throw new Error(`No link at ${address}. The links are: ${own.map((l) => l.url).join(", ") || "none"}.`);
          await opts.source.updateSettings(turn.slug, { links: own.filter((l) => l !== gone) });
          return { done: `Removed ${gone.name} (${gone.url}).`, noteText: `Removed the link ${gone.name}` };
        })
      },
      ...(opts.source.captureSchedule
        ? [
            {
              name: "save_schedule",
              description:
                "Save a reminder or a repeating job the operator's latest message asks for (Operator keeps them in Scheduled work and runs them on time). Pass words in one of these forms: \"remind me Friday at 3 pm to review the release notes\", \"every Monday at 9 am, check the App Store listing\", \"daily, check the builds\". Never for words that only mention a day (\"every Monday we meet\"). Read back what it returns, with its next time; if it returns a question, ask the operator exactly that and nothing else about it.",
              params: {
                words: { type: "string", description: "The reminder or job as one request in a form above, keeping the operator's day, time and subject." },
                quote: QUOTE
              },
              run: gated("save_schedule", async ({ words }) => {
                // The router already took this message's reminder: the same request is never saved twice.
                if (turn.scheduled?.length) return { done: `Already done this turn: ${turn.scheduled.join(" ")} Read it back; don't save it again.`, noteText: "", quiet: true };
                if (typeof words !== "string" || !words.trim()) throw new Error("words must be the reminder or job, like 'remind me Friday at 3 pm to review the release notes'.");
                const said = opts.source.captureSchedule!(turn.slug, `${turn.messageId ?? randomUUID()}:verb`, words.trim());
                if (!said) throw new Error("Those words aren't a reminder or a repeating job. Write them like 'remind me Friday at 3 pm to review the release notes' or 'every Monday at 9 am, check the listing'.");
                // A question saves nothing, so it gets no note: Rowan asks it.
                return /^(?:Saved|Already saved)\b/.test(said) ? { done: said, noteText: said.replace(/\s*\[Scheduled work\]\(#\/scheduled\)$/, "") } : { done: said, noteText: "", quiet: true };
              })
            } satisfies CoordinatorAction
          ]
        : []),
      {
        name: "show_screen",
        description:
          "Get the link to any Operator screen, so your reply can take the operator straight there (\"where do I change what pings me\", \"I want to see what shipped\"). Opens and changes nothing; needs no quote. Put the link it returns in your reply as written.",
        params: { screen: { type: "string", description: "The screen by name: \"ping settings\", \"releases\", \"to-do list\", \"docs\", \"settings for Private Practice Now\". Plain \"settings\" is this project's; \"shared settings\" is every project's. A wrong name returns the list of them." } },
        run: async ({ screen }) => {
          if (typeof screen !== "string" || !screen.trim()) return "Name the screen to link to.";
          const projects = await opts.source.portfolio().then((p) => p.projects, () => []);
          // A name alone ("settings for Arcade") is read as being asked for.
          const ask = { projects, here: turn.slug, bare: true };
          const found = screenAsked(`open ${screen}`, ask) ?? screenAsked(screen, ask);
          return found ? `The link, to put in your reply as written: ${mdLink(found.label, screenHref(found))}` : `Operator has no screen called that. Its screens: ${screenNames().join("; ")}.`;
        }
      },
      {
        name: "set_loop",
        description:
          "Turn the loop's own ticks on or off (the app's Loop switch) when the operator's latest message asks for it. Never runs a tick.",
        params: { on: { type: "boolean", description: "true to turn the loop on, false to turn it off." }, quote: QUOTE },
        run: gated("set_loop", async ({ on }) => {
          if (typeof on !== "boolean") throw new Error("on must be true or false.");
          const sw = await opts.source.setLoop(on);
          return { done: sw.line, noteText: `Turned the loop ${sw.on ? "on" : "off"}` };
        })
      }
    ];
    return verbs;
  };
}

/** Instruction lines as revise_step takes them: "text | copy: ... | link: https://...". */
export function parseInstructionLines(text: string): BoardInstruction[] {
  return text
    .split(/\n/)
    .map((line) => unbullet(line))
    .filter(Boolean)
    .map((line) => {
      const [head, ...rest] = line.split(/\s+\|\s+/);
      const out: { text: string; command?: string; link?: string } = { text: head.trim() };
      for (const piece of rest) {
        const m = /^(copy|link):\s*(.+)$/i.exec(piece.trim());
        if (!m) out.text += ` | ${piece}`;
        else if (m[1].toLowerCase() === "copy") out.command = m[2].trim();
        else if (/^https:\/\//.test(m[2].trim())) out.link = m[2].trim();
        else throw new Error(`Links must be https URLs: ${m[2].trim()}`);
      }
      return prepareInstruction(out);
    });
}

/**
 * Why this head can't merge yet for want of review, or null when a review of
 * exactly this head passed. Starts a review when there is none to wait for.
 */
export function reviewBlocks(reviews: ReviewGate, request: ReviewRequest): string | null {
  const now = reviews.status(request);
  const at = `#${request.number} at ${request.headSha.slice(0, 7)}`;
  if (now.state === "done" && now.receipt.verdict === "pass") return null;
  if (now.state === "running") return `${at} is still in its independent code review (started ${now.startedAt}). It merges only after the review passes; ask again when its result appears.`;
  if (now.state === "done" && now.receipt.verdict === "blocking") return `Not merged: ${describeReceipt(now.receipt)} Fix those and push; the new head gets a fresh review.`;
  reviews.start(request);
  const why = now.state === "done" ? `The last review of ${at} didn't finish (${now.receipt.reason ?? "no reason given"}), so another has started` : `${at} hasn't had an independent code review yet, and nothing merges without one. One has started in its own session`;
  return `${why}; it takes a few minutes and its result will appear here. Ask again to merge once it passes.`;
}

const MERGEABLE: Record<string, string> = {
  blocked: "is blocked: a required check or review isn't satisfied yet",
  unstable: "has failing or pending checks",
  behind: "is behind its base branch and must be updated first",
  dirty: "has merge conflicts",
  draft: "is still a draft",
  unknown: "is still being checked by GitHub; try again in a minute",
  has_hooks: "has pre-receive hooks GitHub can't vouch for"
};

async function settle(pulls: PullRequests, repo: string, number: number, waitMs: number, untilClean = false): Promise<PullState> {
  let pr = await pulls.read(repo, number);
  const waiting = (state: string) => state === "unknown" || state === "draft" || (untilClean && state === "blocked");
  for (let i = 0; i < 4 && waiting(pr.mergeableState); i += 1) {
    await new Promise((r) => setTimeout(r, waitMs));
    pr = await pulls.read(repo, number);
  }
  return pr;
}

/** Personas that take tasks; Rowan coordinates, Sage reviews and Vida assesses, so none of them is started here. */

const KEEPABLE: readonly DraftItemKind[] = ["choice", "constraint", "suggestion", "step", "artifact"];

/** The draft as the coordinator reads it: short lines with item ids, so it can resume and correct. */
export function draftLines(view: DraftView): string {
  const lines = [
    `Draft of ${view.project} at revision ${view.revision}${view.design.title ? `: “${view.design.title}”` : " (no title yet)"}. Keeping: ${view.consent.operator === "on" ? "on" : view.consent.operator === "off" ? "off (the operator turned it off)" : "not answered yet"}.`
  ];
  for (const item of view.design.items) {
    const conflicts = item.conflicts?.length ? ` [conflict: also “${item.conflicts.map((c) => c.value).join("”, “")}”]` : "";
    lines.push(`- ${item.id} ${item.kind}: ${item.text}${item.ref ? ` (${item.ref})` : ""} — ${item.by.name ?? item.by.surface}${conflicts}`);
  }
  if (view.design.items.length === 0) lines.push("Nothing kept yet.");
  if (view.plan) lines.push(`Its draft Plan has ${view.plan.steps.length} ${view.plan.steps.length === 1 ? "step" : "steps"}; it is only a draft and starts nothing.`);
  return lines.join("\n");
}

/**
 * The coordinator's draft verbs: it can collect choices and propose steps into
 * the Project's shared draft, correct them, and read it back to resume, with
 * no coding agent. It writes on the operator's surface (attributed to the
 * persona) under the operator's consent for this Project, so nothing is kept
 * before the operator answers Keep in the app, and nothing here approves,
 * starts or raises a card. Each kept item points at the operator's message
 * this turn, never copies the conversation.
 */
function draftVerbs(drafts: CoordinatorDrafts, turn: ActionTurn, persona: PersonaId): CoordinatorAction[] {
  const by = { surface: "operator" as const, name: personaName(persona) };
  const refused = (error: unknown): string => {
    if (error instanceof DraftRefusal) {
      if (error.code === "no-consent") return "Not kept. The operator hasn't said whether this Project keeps a shared draft; the app asks them once, beside the draft. Don't ask them yourself, and don't take an answer to anything else as a yes.";
      if (error.code === "excluded") return "Not kept. The operator turned the shared draft off for this Project; don't offer to keep things again.";
      if (error.code === "stale") return `Not changed: ${error.message} Read the draft again with read_draft.`;
      return `Not kept: ${error.message}`;
    }
    return `Not kept: ${error instanceof Error ? error.message : String(error)}`;
  };
  const observedBase = (raw: unknown): number => {
    const revision = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
    if (!Number.isSafeInteger(revision)) {
      throw new DraftRefusal("stale", "Give the revision you saw when you read the draft.");
    }
    return revision;
  };
  const baseRevisionParam: ParamSpec = {
    type: "string",
    description: "The draft revision you read from read_draft."
  };
  const submit = (ops: DraftOp[], baseRevision: number) =>
    drafts.submit(turn.slug, { requestId: `coord-${randomUUID()}`, baseRevision, by, ops });
  return [
    {
      name: "read_draft",
      description:
        "Read this Project's shared draft (one evolving Design and its draft Plan): its title, every kept choice, constraint, suggestion, artifact and step with its id, conflicts and who added them. Use it to resume planning, before correcting an item, or when the operator asks what has been kept. Read-only; needs no quote.",
      params: {},
      run: async () => {
        try {
          return draftLines(drafts.context(turn.slug));
        } catch (error) {
          return refused(error);
        }
      }
    },
    {
      name: "keep_in_draft",
      description:
        "Keep one thing from this conversation in the Project's shared draft, which the operator sees grow live beside the conversation, in Plans and in Docs: a choice or constraint the operator stated, a suggestion, an artifact (with ref), or a proposed step of the draft Plan. Keep their words short and plain. It only records; it starts, approves and asks nothing. Nothing is kept until the operator has said Keep for this Project in the app; if it says so, carry on talking normally. Needs no quote.",
      params: {
        kind: { type: "string", description: "choice, constraint, suggestion, artifact or step." },
        text: { type: "string", description: "The item, one short sentence (600 characters or fewer)." },
        ref: { type: "string", description: "For an artifact: a repo-relative path, an https URL or asset:<project>/<key>.", optional: true },
        title: { type: "string", description: "A title for the whole Design, when it has none yet or the operator renamed it. Supply base_revision to replace a title.", optional: true },
        base_revision: { ...baseRevisionParam, optional: true }
      },
      run: async ({ kind, text, ref, title, base_revision }) => {
        try {
          if (typeof kind !== "string" || !KEEPABLE.includes(kind as DraftItemKind)) return `Not kept: kind must be one of ${KEEPABLE.join(", ")}.`;
          const view = drafts.context(turn.slug);
          const nextTitle = typeof title === "string" ? title.trim() : "";
          const at = nextTitle && (view.design.title || base_revision !== undefined) ? observedBase(base_revision) : view.revision;
          const ops: DraftOp[] = [];
          if (nextTitle) ops.push({ op: "title", text: nextTitle });
          ops.push({
            op: "add",
            kind: kind as DraftItemKind,
            text: typeof text === "string" ? text : "",
            ...(typeof ref === "string" && ref.trim() ? { ref: ref.trim() } : {}),
            ...(turn.messageId ? { source: `msg:${turn.messageId}` } : {})
          });
          const receipt = submit(ops, at);
          const id = receipt.itemIds.at(-1);
          const kept = `Kept as ${kind} ${id} (draft revision ${receipt.headRevision}).`;
          return receipt.conflicts.some((conflict) => conflict.field === "title")
            ? `${kept} Title conflict: the draft kept its newer title. Read the draft again before renaming it.`
            : `${kept} The operator sees it in the draft now; nothing was started or approved.`;
        } catch (error) {
          return refused(error);
        }
      }
    },
    {
      name: "correct_draft",
      description:
        "Correct or drop one item of the Project's shared draft when the operator corrects it or it was wrong: new words, or remove. Name it by its id from read_draft. If someone changed it since you read it, both versions are kept for the operator to choose. Needs no quote.",
      params: {
        id: { type: "string", description: "The item's id (itm_…) from read_draft." },
        text: { type: "string", description: "The corrected words.", optional: true },
        remove: { type: "boolean", description: "True to drop the item from the draft.", optional: true },
        base_revision: baseRevisionParam
      },
      run: async ({ id, text, remove, base_revision }) => {
        try {
          if (typeof id !== "string" || !id.trim()) return "Not changed: id is required (itm_… from read_draft).";
          const at = observedBase(base_revision);
          if (remove === true) {
            const receipt = submit([{ op: "remove", id: id.trim() }], at);
            return `Removed ${id.trim()} from the draft (revision ${receipt.headRevision}).`;
          }
          if (typeof text !== "string" || !text.trim()) return "Not changed: give the corrected text, or remove: true.";
          const receipt = submit([{ op: "edit", id: id.trim(), text }], at);
          return receipt.conflicts.length
            ? `Someone changed ${id.trim()} after revision ${at}: both versions are kept side by side for the operator to choose (revision ${receipt.headRevision}).`
            : `Corrected ${id.trim()} (revision ${receipt.headRevision}).`;
        } catch (error) {
          return refused(error);
        }
      }
    }
  ];
}

function gh(args: string[], timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { encoding: "utf8", timeout }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim().split("\n").slice(-2).join(" ")));
      else resolve(stdout);
    });
  });
}

/** GitHub through the host's signed-in gh CLI. No push, no admin flag. */
export const ghPullRequests: PullRequests & { close(repo: string, number: number): Promise<void>; updateBranch(repo: string, number: number, headSha: string): Promise<void>; rerunChecks(repo: string, headSha: string): Promise<void> } = {
  async read(repo, number) {
    const out = await gh(["api", `repos/${repo}/pulls/${number}`, "--jq", "{state, merged, draft, mergeable_state, sha: .head.sha, title, base: .base.ref, body}"]);
    const j = JSON.parse(out) as { state: "open" | "closed"; merged: boolean; draft: boolean; mergeable_state: string; sha: string; title: string; base: string; body: string | null };
    return { state: j.state, merged: j.merged, draft: j.draft, mergeableState: j.mergeable_state, headSha: j.sha, title: j.title, baseRef: j.base, body: j.body ?? "" };
  },
  async markReady(repo, number) {
    await gh(["pr", "ready", String(number), "--repo", repo]);
  },
  async merge(repo, number, headSha) {
    const info = JSON.parse(await gh(["api", `repos/${repo}`, "--jq", "{squash: .allow_squash_merge, merge: .allow_merge_commit, rebase: .allow_rebase_merge}"])) as Record<string, boolean>;
    const method = info.squash ? "squash" : info.merge ? "merge" : info.rebase ? "rebase" : null;
    if (!method) throw new Error(`${repo} allows no merge method gh can use.`);
    await gh(["api", "-X", "PUT", `repos/${repo}/pulls/${number}/merge`, "-f", `merge_method=${method}`, "-f", `sha=${headSha}`]);
  },
  /** Merges the base branch into the pull request's branch on GitHub; refuses if the head moved or it conflicts. */
  async updateBranch(repo, number, headSha) {
    await gh(["api", "-X", "PUT", `repos/${repo}/pulls/${number}/update-branch`, "-f", `expected_head_sha=${headSha}`]);
  },
  /** Asks GitHub to run a head's failed jobs again. */
  async rerunChecks(repo, headSha) {
    const ids = (await gh(["api", `repos/${repo}/actions/runs?head_sha=${headSha}&per_page=100`, "--jq", '.workflow_runs[] | select(.conclusion == "failure" or .conclusion == "startup_failure") | .id'])).split("\n").filter((id) => /^\d+$/.test(id));
    // Each run is asked for on its own: GitHub refusing one says nothing about the others.
    const asked = await Promise.allSettled(ids.map((id) => gh(["api", "-X", "POST", `repos/${repo}/actions/runs/${id}/rerun-failed-jobs`])));
    const refused = asked.find((result) => result.status === "rejected");
    if (refused) throw refused.reason;
  },
  /** Closes a pull request and leaves its branch alone (the PR flow's Archive). */
  async close(repo, number) {
    await gh(["api", "-X", "PATCH", `repos/${repo}/pulls/${number}`, "-f", "state=closed"]);
  }
};

/** owner/name of a github.com remote URL (https, ssh:// or scp-style), lowercased, or null for any other host. */
export function githubRepoOf(remote: string): string | null {
  const m =
    /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::22)?\/|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(remote);
  if (!m || m[1].startsWith(".") || m[2].startsWith(".")) return null;
  return `${m[1]}/${m[2]}`.toLowerCase();
}

/** owner/name of a checkout's origin, lowercased, or null. */
export function originRepo(repoPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-C", repoPath, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 10_000 }, (error, stdout) => {
      resolve(error ? null : githubRepoOf(stdout.trim()));
    });
  });
}

/**
 * The repositories the merge verb may touch: every registered Project's
 * origin, plus any the host names in ARCADIA_COORDINATOR_REPOS (comma-separated owner/name).
 */
export function projectRepos(source: OperatorSource, extra: string[] = []): () => Promise<string[]> {
  return async () => {
    const portfolio = await source.portfolio();
    const repos = await Promise.all(
      portfolio.projects.map(async (p) => {
        try {
          return await originRepo((await source.project(p.slug)).repoPath);
        } catch (error) {
          if (error instanceof OperatorError) return null;
          throw error;
        }
      })
    );
    return [...new Set([...repos.filter((r): r is string => !!r), ...extra.map((r) => r.trim().toLowerCase()).filter(Boolean)])];
  };
}

/** The registered Project whose checkout's origin is this repository (owner/name), or null. */
export function projectOfRepo(source: OperatorSource): (repo: string) => Promise<string | null> {
  return async (repo) => {
    for (const p of (await source.portfolio()).projects) {
      try {
        if ((await originRepo((await source.project(p.slug)).repoPath)) === repo) return p.slug;
      } catch (error) {
        if (!(error instanceof OperatorError)) throw error;
      }
    }
    return null;
  };
}

/** The host checkout of a repository (owner/name), from the registered Projects, or null. */
export function projectCheckout(source: OperatorSource): (repo: string) => Promise<string | null> {
  const find = projectOfRepo(source);
  return async (repo) => {
    const slug = await find(repo);
    return slug ? (await source.project(slug)).repoPath : null;
  };
}

const SCOPE_PARAM: ParamSpec = {
  type: "string",
  description: "\"here\" for this Project only, \"everywhere\" for every Project. How the operator works with you is everywhere; this Project's code, product or people is here."
};
const KIND_PARAM: ParamSpec = {
  type: "string",
  description: "preference (how the operator wants you to work), practice (how work is done here: a command, a step, an order) or fact (how something is)."
};

/** "here" or "everywhere" as a scope; anything else is refused. */
function scopeOf(value: unknown, slug: string): LearningScope {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (v === "everywhere") return "everywhere";
  if (v === "here" || v === "" || v === `project:${slug}`) return `project:${slug}`;
  throw new Error("scope must be here or everywhere.");
}
function kindOf(value: unknown): Exclude<LearningKind, "problem"> {
  if (value === "preference" || value === "practice" || value === "fact") return value;
  throw new Error("kind must be preference, practice or fact.");
}
const idOf = (value: unknown): string => {
  const id = typeof value === "string" ? value.trim().replace(/^\[|\]$/g, "").toUpperCase() : "";
  if (!/^L\d{1,6}$/.test(id)) throw new Error("id must name a learning, like L12.");
  return id;
};
const markOf = (l: Learning, change: LearnedMark["change"]): LearnedMark => ({ id: l.id, change, text: l.text, scope: l.scope });

type Gate = (name: string, body: (args: Record<string, unknown>) => Promise<VerbResult>) => (args: Record<string, unknown>) => Promise<string>;

/**
 * learn and its kin (learned.ts). Saving, changing and forgetting need the
 * operator's words; proposing needs none, because a proposal changes nothing
 * until the operator keeps it, and at most one is taken per turn.
 */
function learningVerbs(store: LearnedStore, turn: ActionTurn, gated: Gate, selfSlug?: string): CoordinatorAction[] {
  let proposed = false;
  /** A learning this Project may change: its own, or one for everywhere. */
  const mine = (id: string): Learning => {
    const l = store.get(id);
    if (!l || (l.scope !== "everywhere" && l.scope !== `project:${turn.slug}` && !(l.scope === "arcadia" && turn.slug === (selfSlug ?? selfProject())))) throw new Error(`No learning ${id} applies here.`);
    return l;
  };
  return [
    {
      name: "learn",
      description:
        "Keep something the operator asks you to remember (\"remember…\", \"learn that…\", \"from now on…\", \"don't ever…\"). It is in force at once, in every later turn and session, and the operator sees it marked on your reply with an Undo. Then end your reply with where it applies. Never for permission, gates, spending or secrets: those are refused.",
      params: {
        text: { type: "string", description: `What to keep, as a short instruction or fact in the operator's words as far as possible (${LEARNING_MAX} characters or fewer).` },
        kind: KIND_PARAM,
        scope: { ...SCOPE_PARAM, description: `${SCOPE_PARAM.description} Leave out for a preference to keep it everywhere.`, optional: true },
        quote: QUOTE
      },
      run: gated("learn", async ({ text, kind, scope, quote }) => {
        if (typeof text !== "string" || !text.trim()) throw new Error("text is required.");
        const k = kindOf(kind);
        const sc = scope === undefined && k === "preference" ? "everywhere" : scopeOf(scope, turn.slug);
        const { learning, outcome } = store.capture({ text, kind: k, scope: sc, by: "operator", how: "asked", quote: String(quote ?? ""), ref: { project: turn.slug } });
        turn.onLearned?.(markOf(learning, "noted"));
        const where = sc === "everywhere" ? "everywhere" : `for ${scopeWords(sc)}`;
        return {
          done: outcome === "existing" ? `Already kept as ${learning.id}, ${where}.` : `Kept as ${learning.id}, ${where}. End your reply with "Noted ${where}."`,
          noteText: `Learned: “${learning.text}”`,
          quiet: true
        };
      })
    },
    {
      name: "forget_learning",
      description: "Forget a learning when the operator says to (\"forget that\", \"that's no longer true\"). Name it by id (from your Learned list or the one you just saved). It stops being used at once and can be restored from Learned.",
      params: { id: { type: "string", description: "The learning's id, like L12." }, quote: QUOTE },
      run: gated("forget_learning", async ({ id }) => {
        const l = store.act({ id: mine(idOf(id)).id, act: "forget" }, "rowan");
        turn.onLearned?.(markOf(l, "forgotten"));
        return { done: `Forgot ${l.id}: “${l.text}”. Say so in one line.`, noteText: `Forgot “${l.text}”`, quiet: true };
      })
    },
    {
      name: "edit_learning",
      description: "Correct a learning's words when the operator says it is wrong or out of date (\"that's wrong, it's…\").",
      params: { id: { type: "string", description: "The learning's id, like L12." }, text: { type: "string", description: `The corrected words (${LEARNING_MAX} characters or fewer).` }, quote: QUOTE },
      run: gated("edit_learning", async ({ id, text }) => {
        const l = store.act({ id: mine(idOf(id)).id, act: "edit", text: typeof text === "string" ? text : "" }, "rowan");
        turn.onLearned?.(markOf(l, "changed"));
        return { done: `${l.id} now reads “${l.text}”.`, noteText: `Corrected a learning: “${l.text}”`, quiet: true };
      })
    },
    {
      name: "rescope_learning",
      description: "Change where a learning applies when the operator says so (\"everywhere\", \"just here\"): this Project only, or every Project.",
      params: { id: { type: "string", description: "The learning's id, like L12." }, scope: SCOPE_PARAM, quote: QUOTE },
      run: gated("rescope_learning", async ({ id, scope }) => {
        const l = mine(idOf(id));
        const to = scopeOf(scope, turn.slug);
        // "Just here" pins a learning to this Project, which must be where it was learned; another Project's is never moved from here.
        if (to !== "everywhere" && l.source.ref.project !== turn.slug) throw new Error(`${l.id} was learned in ${l.source.ref.project}; change it there, or forget it here.`);
        const changed = store.act({ id: l.id, act: "rescope", scope: to }, "rowan");
        turn.onLearned?.(markOf(changed, "changed"));
        return { done: `${changed.id} now applies ${to === "everywhere" ? "everywhere" : `to ${scopeWords(to)} only`}.`, noteText: `Moved a learning ${to === "everywhere" ? "to everywhere" : `to ${scopeWords(to)}`}`, quiet: true };
      })
    },
    {
      name: "propose_learning",
      description:
        "Offer something worth keeping that you noticed without being asked: a correction the operator made twice, a command that failed and the one that worked, a refusal that keeps recurring, a reason they gave. One per turn at most. A fact or practice for this Project with evidence is kept at once (the operator sees a mark and can undo it); anything about the operator, for everywhere, or replacing a learning waits for them to keep it. Needs no quote; don't announce it in your reply.",
      params: {
        text: { type: "string", description: `What to keep, short and plain (${LEARNING_MAX} characters or fewer).` },
        kind: KIND_PARAM,
        scope: SCOPE_PARAM,
        evidence: { type: "string", description: "What shows it: a PR address, the failing and the working command, the dates the operator said it. Leave out when you have none.", optional: true },
        replaces: { type: "string", description: "The id of a learning this contradicts, like L12.", optional: true }
      },
      async run({ text, kind, scope, evidence, replaces }) {
        if (proposed) return "Not done. One learning per turn; keep the rest for later.";
        try {
          if (typeof text !== "string" || !text.trim()) throw new Error("text is required.");
          const sc = scopeOf(scope, turn.slug);
          const { learning, outcome, why } = store.capture({
            text,
            kind: kindOf(kind),
            scope: sc,
            by: "rowan",
            how: "noticed",
            evidence: typeof evidence === "string" && evidence.trim() ? [evidence] : [],
            ref: { project: turn.slug },
            ...(replaces ? { replaces: mine(idOf(replaces)).id } : {})
          });
          proposed = true;
          if (outcome === "existing") return `Already ${learning.state === "proposed" ? "proposed" : "kept"} as ${learning.id}.`;
          turn.onLearned?.(markOf(learning, outcome === "saved" ? "noted" : "proposed"));
          return outcome === "saved" ? `Kept as ${learning.id} for ${scopeWords(sc)}; the operator sees it marked with an Undo.` : `Proposed as ${learning.id}; it waits for the operator to keep it (${why}).`;
        } catch (error) {
          return `Not done. ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    },
    {
      name: "recall_learnings",
      description: "Search what has been learned for this Project and everywhere, beyond the list you were given. Read-only.",
      params: { query: { type: "string", description: "A few keywords." } },
      async run({ query }) {
        const hits = store.search(turn.slug, typeof query === "string" ? query : "", selfSlug);
        if (hits.length === 0) return "Nothing learned matches.";
        return hits.map((l) => `[${l.id}] ${l.text}${inForce(l) ? "" : " (proposed, not in force)"}${l.state === "doubted" ? " (doubted)" : ""}`).join("\n");
      }
    }
  ];
}
