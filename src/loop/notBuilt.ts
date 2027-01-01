/**
 * What the operator asked for that isn't built.
 *
 * A step can be done exactly as written and still deliver part of what the
 * operator asked for, because the step was narrowed when it was planned. The
 * rest then lives in a sentence ("needs a later decision") that nobody owns.
 * This module keeps that rest in front of the operator: on the "Start it?"
 * card, on the card that asks for the merge, in the plan's close-out and on
 * the deploy step. A checked-in list, docs/not-built.json, carries it to the
 * release, where scripts/check-not-built.mjs refuses while an item is open.
 *
 * Gaps come first from the people who know: the planner (`leavesOut`) and the
 * worker (`report.notBuilt`). When both are silent, their own words are read
 * for a few phrases that say "this is part of something bigger". Those are
 * shown as a question, never as a fact. No model call.
 *
 * Pure: no files, no Node (deployStep.ts reads the list).
 */
import type { LoopPlan, LoopTask, NotBuiltItem, WorkReport } from "./types.js";

/** The checked-in list, in the Project's own repository so every agent and release script reads the same one. */
export const NOT_BUILT_FILE = "docs/not-built.json";

/** Words that say "part of something bigger". Deliberately few; scripts/check-not-built.mjs carries the same list (a test keeps them equal). */
export const PARTIAL_WORDS = /\bphase[ -](?:1|one)\b|\bfirst phase\b|\b(?:needs?|awaits?|pending) a later decision\b|\bnot built yet\b|\bdesigned,? (?:but )?not built\b/i;

/** A plan or step whose result isn't to be merged: "No merge", "No auto-merge". Telling the worker "do not merge it" is ordinary, and isn't one. */
const NO_MERGE = /\bno (?:auto-?)?merg(?:e|ing)\b(?! (?:conflict|commit|marker))/i;

/** A pull request's own statement that it delivers the whole of what was asked, with the reason. */
const NOTHING_LEFT_OUT = /^\s*(?:[-*]\s*)?Nothing asked for is left out:[ \t]*\S/im;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * A text's sentences with their first line, however it is wrapped or emphasised: Markdown breaks lines
 * mid-sentence. scripts/check-not-built.mjs carries the same function (a test keeps the two equal).
 */
export function sentences(text: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  let block = "";
  let from = 0;
  const flush = () => {
    let line = from;
    for (const part of block.split(/(?<=[.!?…][*_`]*)(?=\s)/)) {
      const lead = /^\s*/.exec(part)![0];
      const start = line + (lead.match(/\n/g) ?? []).length;
      line += (part.match(/\n/g) ?? []).length;
      const words = part.replace(/^[\s#>*+-]+/, "").replace(/\n[ \t]*>+/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/&nbsp;|<br\s*\/?>/gi, " ").replace(/[*`]|\b_+|_+\b/g, "").replace(/[\s\u00a0]+/g, " ").trim();
      if (words) found.push({ line: start, text: words });
    }
    block = "";
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    // A blank line, heading, list item or table row starts something new; anything else carries on.
    const heading = /^\s*#/.test(raw);
    if (!raw.trim() || heading || /^\s*(?:[-*+]|\d+[.)])\s|^\s*\|/.test(raw)) flush();
    if (!raw.trim()) return;
    if (block) block += `\n${raw}`;
    else {
      block = raw;
      from = i + 1;
    }
    if (heading) flush();
  });
  flush();
  return found;
}

function matching(texts: (string | null | undefined)[], pattern: RegExp, max = 3): string[] {
  const found = texts.flatMap((text) => sentences(text ?? "").map((sentence) => sentence.text)).filter((line) => pattern.test(line)).map((line) => clip(line, 240));
  return [...new Set(found)].slice(0, max);
}

/** The sentences, at most three, in which a text says it is part of something bigger. */
export function partialHints(...texts: (string | null | undefined)[]): string[] {
  return matching(texts, PARTIAL_WORDS);
}

/** What in a pull request's title and description says it may be partial, unless it says nothing asked for is left out. */
export function prHints(title: string, body: string): string[] {
  return NOTHING_LEFT_OUT.test(body) ? [] : partialHints(title, body);
}

/**
 * How a draft says it waits on purpose, in its own words rather than a set phrase: held or a draft on purpose or until
 * something, don't merge, not a release, merging would publish it, nobody qualified has read it, a question still open.
 */
const HOLD_SENTENCE = new RegExp(
  [
    String.raw`\bdrafts?\b.{0,80}\b(?:on purpose|deliberate(?:ly)?|until|because)\b`,
    String.raw`\b(?:on hold|held (?:back|until|for|as)|hold (?:this|it|off)|preview only|on purpose)\b`,
    String.raw`\b(?:do not|don['’]t|never|not to|shouldn['’]t|should not) (?:be )?merged?\b`,
    String.raw`\bnot (?:a release|(?:yet )?(?:ready|finished|approved))\b`,
    String.raw`\bmerging\b.{0,100}\b(?:publish(?:es)?|deploys?|public|live|release[sd]?|reachable)\b`,
    String.raw`\b(?:until|before|once) (?:the )?\w+ (?:has|have|says?|approves?|decides?|agrees?|confirms?|plays?|reads?|reviews?)\b|\b(?:the operator|the owner) (?:wants? to|must|has to|needs to|decides)\b`,
    String.raw`\b(?:has|have|was|were|is|are) (?:not|never) (?:yet )?(?:been )?(?:reviewed|read|approved|tested|played|checked) by\b`,
    String.raw`\b(?:test|review|approval|question|decision)s?\b.{0,30}\b(?:remains?|is|are|still) (?:still )?open\b`
  ].join("|"),
  "i"
);

/** The sentence in which a draft's title or description says why it waits, or null when it gives no reason. */
export function draftHold(title: string, body: string): string | null {
  const said = matching([title, body], HOLD_SENTENCE, 10);
  // A bare "On hold" heading says less than the sentence under it.
  if (said.length > 0) return said.find((line) => line.split(/\s+/).length > 4) ?? said[0];
  const gate = /^\s*operator_gate:\s*(?!none\b)([\w-]+)/im.exec(body);
  return gate ? `operator_gate: ${gate[1]}` : null;
}

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").replace(/[.;:,\s]+$/, "").trim();

const planTexts = (plan: LoopPlan) => [plan.title, plan.outcome, ...(plan.acceptance ?? [])];

/** The lines a "Start it?" card adds when the plan leaves out part of what was asked, or its words suggest it. Empty otherwise. */
export function planGapLines(plan: LoopPlan, steps: LoopTask[]): string[] {
  if (plan.leavesOut?.length) return ["", "This plan leaves out part of what you asked for:", ...plan.leavesOut.map((line) => `- ${line}`)];
  const hints = partialHints(...planTexts(plan), ...steps.flatMap((step) => [step.title, ...step.acceptance]));
  return hints.length > 0 ? ["", "This plan may leave out part of what you asked for. Its own words:", ...hints.map((line) => `- “${line}”`)] : [];
}

/** One gap as the operator reads it. */
function gapLines(item: NotBuiltItem): string[] {
  return [`You asked for: “${item.asked}”${item.askedSource ? ` (${item.askedSource})` : ""}`, `This builds: ${item.built}${item.share ? ` (${item.share})` : ""}`, `Not built: ${item.missing}`];
}

/**
 * What a task's workers last said it leaves unbuilt. Resuming a finished task to
 * ask it something adds an attempt that may report nothing: only a later report
 * that speaks to it, even with an empty list, replaces what an earlier one said.
 */
export function standingGaps(task: LoopTask): NotBuiltItem[] {
  return [...task.attempts].reverse().find((attempt) => attempt.report?.notBuilt)?.report?.notBuilt ?? [];
}

/** What an earlier report left out and the latest one, with its empty list, says is built. Workers copy that empty list from their template, so the operator checks it. */
function answeredGaps(task: LoopTask): NotBuiltItem[] {
  return [...task.attempts].reverse().find((attempt) => attempt.report?.notBuilt?.length)?.report?.notBuilt ?? [];
}

export interface CardGaps {
  /** Added to the card's title: ", with something left out", or "" when there is nothing to say. */
  title: string;
  /** The card's first lines. */
  lines: string[];
  /** The missing parts, for the deploy step. */
  missing: string[];
}

/** What a finished step's card says first: what is left out, what may be, and a plan that ruled out merging. */
export function cardGaps(plan: LoopPlan, task: LoopTask, outcome: { summary: string; report?: WorkReport }, asksMerge: boolean): CardGaps {
  const reported = outcome.report?.notBuilt ?? standingGaps(task);
  const same = new Set(reported.map((item) => norm(item.missing)));
  const planned = (plan.leavesOut ?? []).filter((line) => !same.has(norm(line)));
  const known = reported.length > 0 || planned.length > 0;
  const answered = reported.length > 0 ? [] : answeredGaps(task).filter((item) => !planned.some((line) => norm(line) === norm(item.missing)));
  const hints = known ? [] : partialHints(outcome.summary, ...(outcome.report?.deferred ?? []), task.title, ...task.acceptance, ...planTexts(plan));
  const rule = asksMerge ? matching([...task.acceptance, plan.outcome, ...(plan.acceptance ?? [])], NO_MERGE, 1) : [];
  const lines = [
    ...rule.map((line) => `The plan says not to merge this: “${line}”`),
    ...(known ? ["This builds part of what you asked for."] : []),
    ...reported.flatMap(gapLines),
    ...planned.map((line) => `The plan leaves out: ${line}`),
    ...answered.map((item) => `An earlier report said this wasn't built, and the latest says nothing is left out. Check that it is built: ${item.missing}`),
    ...(hints.length > 0 ? ["This may leave out part of what you asked for. The worker didn't say so, but these words suggest it:", ...hints.map((line) => `“${line}”`)] : [])
  ];
  return {
    title: known ? ", with something left out" : hints.length > 0 || answered.length > 0 ? ", and something may be left out" : "",
    lines,
    missing: [...reported.map((item) => item.missing), ...planned]
  };
}

/** Everything a closed plan leaves unbuilt, one line each: what the plan left out, what its workers reported, and set-aside items that read as promised work. */
export function planNotBuilt(plan: LoopPlan, reports: (Pick<WorkReport, "notBuilt" | "deferred"> | undefined)[]): string[] {
  // Workers repeat what the plan leaves out, with its source: one gap, told once, in the fuller words.
  const lines = new Map<string, string>();
  for (const line of plan.leavesOut ?? []) lines.set(norm(line), line);
  for (const item of reports.flatMap((report) => report?.notBuilt ?? [])) lines.set(norm(item.missing), `${item.missing} (you asked for: “${item.asked}”)`);
  for (const idea of reports.flatMap((report) => report?.deferred ?? [])) if (partialHints(idea).length > 0 && !lines.has(norm(idea))) lines.set(norm(idea), idea);
  return [...lines.values()];
}

/**
 * What each entry a change adds to docs/not-built.json asked for, when adding open entries is all it does to the
 * list; null when it does anything else. New open entries only make a release stricter. Closing, dropping, waiving,
 * rewording or removing one, or a new "reviewed" quote, can let a release go, so those stay the operator's.
 */
export function addedOpenGaps(before: string, after: string): string[] | null {
  type List = { items?: unknown; [key: string]: unknown };
  let was: List;
  let now: List;
  try {
    was = JSON.parse(before) as List;
    now = JSON.parse(after) as List;
  } catch {
    return null;
  }
  if (!was || !now || !Array.isArray(was.items) || !Array.isArray(now.items)) return null;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same({ ...was, items: null }, { ...now, items: null })) return null;
  const old = was.items.map((item) => JSON.stringify(item));
  const kept = now.items.filter((item) => old.includes(JSON.stringify(item)));
  if (!same(kept, was.items)) return null;
  const added = now.items.filter((item) => !old.includes(JSON.stringify(item))) as Record<string, unknown>[];
  const text = (value: unknown) => typeof value === "string" && value.trim() !== "";
  const plain = new Set(["id", "asked", "askedSource", "built", "missing", "share", "status"]);
  const open = (item: Record<string, unknown> | null) => !!item && item.status === "open" && Object.keys(item).every((key) => plain.has(key)) &&
    [item.id, item.asked, item.askedSource, item.built, item.missing].every(text);
  const ids = (now.items as ({ id?: unknown } | null)[]).map((item) => item?.id);
  if (added.length === 0 || !added.every(open) || new Set(ids).size !== ids.length) return null;
  return added.map((item) => item.asked as string);
}

/** Whether every reported gap has its own entry in `listed`, matched by what was asked. */
function allListed(gaps: NotBuiltItem[], listed: readonly string[]): boolean {
  const left = listed.map(norm);
  return gaps.every((gap) => {
    const at = left.indexOf(norm(gap.asked));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

/** When Start began to record what the operator accepted. Their yes that day also covers the plans they had already started. */
const ACCEPTS_SINCE = "2027-01-01T18:00:00.000Z";

/**
 * Notes that the operator pressed Start on a plan that says what it leaves out. Any other approval (the command line,
 * an agent queueing it on quoted words, a reopened plan) records nothing. `shown` is the text of the card they
 * answered: a line it didn't show isn't accepted.
 */
export function acceptLeftOut(plan: LoopPlan, shown?: string): void {
  plan.acceptedGaps = (plan.leavesOut ?? []).filter((line) => shown === undefined || shown.includes(line));
}

/** The lines of the plan's own list that the operator accepted at Start. A line added later isn't one. */
function acceptedLines(plan: LoopPlan): string[] {
  const lines = plan.leavesOut ?? [];
  if (plan.acceptedGaps) return lines.filter((line) => plan.acceptedGaps!.includes(line));
  const startedBefore = plan.status !== "draft" && !plan.operatorWords && plan.approvedAt !== null && plan.approvedAt < ACCEPTS_SINCE;
  return startedBefore ? lines : [];
}

/** Whether `text` is one of these lines, whole or its first sentences: workers shorten a long line to its first one, and drop a closing bracket. */
function quotes(text: string, lines: readonly string[]): boolean {
  const plain = (from: string) => sentences(from).map((part) => norm(part.text));
  const said = plain(text);
  return said.length > 0 && lines.some((line) => {
    const whole = plain(line);
    // Only the plan's line may lose its bracket: a different one in the worker's words can mean a bigger gap.
    return said.every((part, i) => part === whole[i] || part === norm((whole[i] ?? "").replace(/\s*\([^()]*\)$/, "")));
  });
}

/**
 * Why a pull request waits for the operator's merge, from the plan and task it
 * came from. Null when nothing is left out, or when all that is left out is:
 * - what a plan the operator started already said it leaves out (operator, 2027-01-01);
 * - a gap its worker reported that the same change adds to the list as an open
 *   entry (`listed`, from addedOpenGaps; operator, 2026-12-30).
 * Any other gap, or words that suggest one, still waits.
 */
export function mergeHold(plan: LoopPlan, task: LoopTask, listed: readonly string[] = []): string | null {
  const accepted = acceptedLines(plan);
  if (accepted.length > 0) {
    // Only `asked` says what the operator wanted; `missing` can echo the plan inside a bigger gap.
    const others = (items: NotBuiltItem[]) => items.filter((item) => !quotes(item.asked, accepted));
    plan = { ...plan, leavesOut: plan.leavesOut!.filter((line) => !accepted.includes(line)) };
    task = {
      ...task,
      attempts: task.attempts.map((attempt) => {
        const gaps = attempt.report?.notBuilt;
        if (!gaps?.length) return attempt;
        return { ...attempt, report: { ...attempt.report, notBuilt: others(gaps) } };
      })
    };
  }
  const reported = standingGaps(task);
  if (reported.length > 0 && allListed(reported, listed)) {
    task = { ...task, attempts: task.attempts.map((attempt) => (attempt.report ? { ...attempt, report: { ...attempt.report, notBuilt: undefined } } : attempt)) };
  }
  // Every finished attempt's words count: a later answer to a question unsays none of them.
  const done = task.attempts.filter((attempt) => attempt.outcome === "done");
  const deferred = done.flatMap((attempt) => attempt.report?.deferred ?? []);
  const gaps = cardGaps(plan, task, { summary: done.map((attempt) => attempt.summary ?? "").join("\n\n"), report: { deferred } }, true);
  if (gaps.missing.length > 0) return `it leaves out part of what you asked for: “${clip(gaps.missing[0], 240)}”`;
  if (gaps.title) return "it may leave out part of what you asked for, by its plan's or worker's own words";
  return gaps.lines[0] ? `${gaps.lines[0].replace(/^The/, "the")}` : null;
}
