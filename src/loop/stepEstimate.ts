/**
 * Arcadia's estimate for an operator step that waits without a recommendation
 * or a time (Issue #3985). Rowan proposes it once per step, from the step's own
 * records only: its title, its detail (with its plan step's "Done when") and its
 * instructions. Nothing is guessed. A recommendation is proposed only where those
 * words already name one, a time only where they already say how long; anything
 * else is said plainly as missing, with why.
 *
 * The estimate sits beside the step's words, never in them: the operator's own
 * instructions, recommendation and minutes are never written or replaced. It
 * calls no model, raises no card and sends no ping. The board stamps it once
 * (operatorSteps.ts applyOperatorSteps), so a refresh never proposes again.
 */
import type { StepInstruction } from "./types.js";
import { instructionMinutes, totalInstructionMinutes } from "./instructions.js";

/** Who proposes the estimate: Rowan, the coordinator who plans the work. */
export const ESTIMATE_BY = "rowan";

export interface StepEstimate {
  /** When Rowan looked; set once, so the step is never looked at again. */
  at: string;
  by: typeof ESTIMATE_BY;
  /** A recommendation the step's own words already name, quoted where it was found. */
  recommendation?: { text: string; reason?: string; from: string };
  /** Why there is no recommendation, when the step has none recorded and its words name none. */
  noRecommendation?: string;
  /** A time the step's own words already say, quoted where it was found. */
  minutes?: { value: number; from: string };
  /** Why there is no time, when the step has none recorded and its words say none. */
  noMinutes?: string;
}

export const NO_RECOMMENDATION = "Arcadia has no recommendation for this step: nothing in its plan step or its instructions names one, so it doesn't guess.";
export const NO_MINUTES = "Arcadia has no time for this step: nothing in its plan step or its instructions says how long it takes.";
export const SOME_MINUTES = "Arcadia has no time for the whole step: only some of its parts say how long they take.";

/** The most minutes an estimate may claim, as for a recorded part: a working day. */
const MAX_MINUTES = 480;
const QUOTE = 200;

type StepWords = { title: string; detail?: string; minutes?: number; instructions?: readonly StepInstruction[] };

/** Whether the step already carries a recommendation of its own (one with its reason, as Focus shows it). */
export function hasRecommendation(lines: readonly StepInstruction[]): boolean {
  return lines.some((line) => !!line.recommendation && !!line.reason);
}

/** Whether the step already says how long the whole of it takes. */
export function hasMinutes(step: Pick<StepWords, "minutes" | "instructions">): boolean {
  return !!step.minutes || totalInstructionMinutes(step.instructions ?? []) !== undefined;
}

const sentences = (text: string): string[] =>
  text.split(/(?<=[.!?])\s+|\n+|\s+\|\s+/).map((part) => part.trim()).filter(Boolean);

const clip = (text: string) => (text.length <= QUOTE ? text : `${text.slice(0, QUOTE - 1).trimEnd()}…`);
const bare = (text: string) => text.trim().replace(/^["“'‘]+|["”'’.;,:]+$/g, "").trim();

/** A recommendation a sentence names: "Recommend: X because Y", "We recommend X", or an option marked "(recommended)". */
export function namedRecommendation(sentence: string): { text: string; reason?: string } | null {
  const labelled = /(?<!\bnot\s)\b(?:arcadia recommends|we recommend|i recommend|recommend(?:ed|ation)?\s*:|suggest(?:ed|ion)?\s*:)\s*(.+)$/i.exec(sentence);
  const marked = labelled ? null : /([^,;:(]+?)\s*\((?:recommended|recommend|suggested)\)/i.exec(sentence);
  const raw = labelled?.[1] ?? marked?.[1];
  if (!raw) return null;
  const [what, why] = raw.split(/\s+because\s+/i);
  const text = bare(what);
  if (!text || /^(?:none|nothing|n\/a|tbd|\?)$/i.test(text)) return null;
  const reason = bare(why ?? /\bbecause\s+(.+)$/i.exec(sentence)?.[1] ?? /\b(?:why|reason)\s*:\s*(.+)$/i.exec(sentence)?.[1] ?? "");
  return reason ? { text: clip(text), reason: clip(reason) } : { text: clip(text) };
}

/** How long a sentence says the step takes: "about 10 minutes", "takes 5 min", "a 15-minute call", "minutes: 20", "about 2 hours". */
export function namedMinutes(sentence: string): number | null {
  // "in 30 minutes" and "every 5 minutes" are waits, not the operator's effort: only effort cues count.
  const cue = "(?:about|around|roughly|approximately|approx\\.?|~|takes?|allow|under|budget)";
  const forms: [RegExp, number][] = [
    [/\bminutes?\s*:\s*(\d{1,3})\b/i, 1],
    [new RegExp(`(?:^|\\s|\\()${cue}\\s*(\\d{1,3})\\s*(?:min(?:ute)?s?)\\b`, "i"), 1],
    [/\b(\d{1,3})-min(?:ute)?\b/i, 1],
    [new RegExp(`(?:^|\\s|\\()${cue}\\s*(\\d)\\s*(?:hours?|hrs?)\\b`, "i"), 60],
    [/\b(\d)-hour\b/i, 60]
  ];
  for (const [form, scale] of forms) {
    const found = form.exec(sentence);
    const value = found ? Number(found[1]) * scale : NaN;
    if (Number.isInteger(value) && value > 0 && value <= MAX_MINUTES) return value;
  }
  return null;
}

/**
 * Rowan's estimate for one step, from its own words. Only what the step lacks
 * is proposed; a step that lacks nothing gets an estimate with nothing in it,
 * which still marks it as looked at. Pure.
 */
export function estimateStep(step: StepWords, now: Date): StepEstimate {
  const lines = step.instructions ?? [];
  const words = [...lines.map((line) => line.text), step.title, step.detail ?? ""].flatMap(sentences);
  const out: StepEstimate = { at: now.toISOString(), by: ESTIMATE_BY };
  if (!hasRecommendation(lines)) {
    let found: StepEstimate["recommendation"];
    for (const sentence of words) {
      const named = namedRecommendation(sentence);
      if (named) {
        found = { ...named, from: clip(sentence) };
        break;
      }
    }
    if (found) out.recommendation = found;
    else out.noRecommendation = NO_RECOMMENDATION;
  }
  if (!hasMinutes(step)) {
    let found: StepEstimate["minutes"];
    // One part's time is not the whole step's: with several parts, only the step's own title and detail can say it.
    const whole = lines.length > 1 ? [step.title, step.detail ?? ""].flatMap(sentences) : words;
    for (const sentence of whole) {
      const value = namedMinutes(sentence);
      if (value) {
        found = { value, from: clip(sentence) };
        break;
      }
    }
    if (found) out.minutes = found;
    else out.noMinutes = instructionMinutes(lines) ? SOME_MINUTES : NO_MINUTES;
  }
  return out;
}
