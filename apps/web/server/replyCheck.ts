/**
 * A deterministic check of one Rowan reply against the reply rules the
 * coordinator brief gives the model (REPLY_RULES and the away limit in
 * agentSdkRuntime.ts). It reads only the reply's words; it calls no model.
 * replySamples.test.ts runs a sample of replies through it.
 */
import { AWAY_MINUTES, REPLY_WORDS_AWAY } from "./agentSdkRuntime.ts";

export type ReplyRule = "opens-with-outcome" | "no-progress-narration" | "short-when-away" | "names-not-ids";

export interface ReplyBreak {
  rule: ReplyRule;
  detail: string;
}

/** Openings that put a greeting, a restatement or a lead-in before the outcome or the ask. */
const LEAD_INS: { pattern: RegExp; what: string }[] = [
  { pattern: /^(hi|hello|hey|good (morning|afternoon|evening))\b/i, what: "a greeting" },
  { pattern: /^(sure|of course|certainly|absolutely|great question|good question|thanks|thank you|ok(ay)?)\b/i, what: "a lead-in" },
  { pattern: /^(so|well|alright|right)\s*[,!.]/i, what: "a lead-in" },
  { pattern: /^(let me|i('ll| will) (look|check|take a look|find out|dig))\b/i, what: "a lead-in" },
  { pattern: /^you('re| are)? (asked|want(ed)?( to know)?|were asking|wondered|mentioned)\b/i, what: "a restatement of the operator's message" }
];

/** Phrases that narrate progress, which belongs on the task's checklist. */
const PROGRESS: RegExp[] = [
  /\bstill (working|running|going|in progress|on it)\b/i,
  /\b(is|are) (now )?(working on|in progress|underway|under way)\b/i,
  /\b(quick |status |progress )update\b/i,
  /\bmaking (good )?progress\b/i,
  /\bwill (keep you posted|update you|report back)\b/i,
  /\bsteps? \d+ of \d+\b/i
];

/** Record ids and step codes the operator should never see. */
const IDS = /\b(task|card|att|wrk|plan)_[a-z0-9]{6,}\b/i;

/** The reply's words, counting a Markdown link by its text only. */
export function replyWords(text: string): string[] {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
}

/** Every reply rule the text breaks; empty when it keeps them all. */
export function checkReply(text: string, opts: { awayMinutes?: number } = {}): ReplyBreak[] {
  const breaks: ReplyBreak[] = [];
  const opening = text.trim().replace(/^[*_#>\s-]+/, "");
  const lead = LEAD_INS.find((l) => l.pattern.test(opening));
  if (lead) breaks.push({ rule: "opens-with-outcome", detail: `opens with ${lead.what}: "${opening.split(/(?<=[.!?])\s/)[0]}"` });
  const progress = PROGRESS.map((p) => text.match(p)).find((m) => m);
  if (progress) breaks.push({ rule: "no-progress-narration", detail: `narrates progress: "${progress[0]}"` });
  const words = replyWords(text).length;
  if (opts.awayMinutes !== undefined && opts.awayMinutes >= AWAY_MINUTES && words >= REPLY_WORDS_AWAY) {
    breaks.push({ rule: "short-when-away", detail: `${words} words after ${opts.awayMinutes} minutes away; the limit is under ${REPLY_WORDS_AWAY}` });
  }
  const id = text.replace(/\]\([^)]*\)/g, "]").match(IDS);
  if (id) breaks.push({ rule: "names-not-ids", detail: `shows the id ${id[0]}` });
  return breaks;
}
