/**
 * The Lab's idea board (docs/proposals/lab-idea-board.md; server/labIdeas.ts):
 * loose ideas, words and pictures, kept beside an experiment without being
 * requests. After a quiet spell, or on "Make sense of these", Iris reads them
 * with the experiment's context and, at the involvement the operator chose,
 * gives advice or writes change requests. Only a change request the operator
 * presses Build it on starts work, through the Lab's usual ask.
 */
import { MAX_PICTURES } from "./ask.ts";
import { EXPERIMENT_REF } from "./lab.ts";

/** Under the operator API prefix. GET ?name=<experiment reference> reads a board; POST adds an idea. */
export const LAB_IDEAS_PATH = "/lab/ideas";
export const LAB_IDEAS_ACT_PATH = "/lab/ideas/act";
export const LAB_IDEAS_SETTINGS_PATH = "/lab/ideas/settings";
/** GET <prefix>/lab/ideas/pic/<file>: a picture on a board. */
export const LAB_IDEAS_PIC_PREFIX = "/lab/ideas/pic/";
export const LAB_IDEA_PIC_FILE = /^[0-9a-f]{16}\.(png|jpg|webp|gif)$/;

/** How much Iris joins in, from nothing to "yes, and…". */
export const INVOLVEMENT = ["off", "advice", "polish", "yes-and"] as const;
export type Involvement = (typeof INVOLVEMENT)[number];
export const INVOLVEMENT_WORDS: Record<Involvement, { label: string; says: string }> = {
  off: { label: "Off", says: "Iris stays out. Your ideas wait as you wrote them; turn one into a request yourself." },
  advice: { label: "Advice", says: "Iris comments and asks questions on your ideas, and never rewrites them." },
  polish: { label: "Polish", says: "Iris tightens your ideas into clear change requests, and adds nothing new." },
  "yes-and": { label: "Yes, and…", says: "Iris polishes your ideas and adds her own suggestions, from safe to wild, in the range you set." }
};

/** How bold a suggestion is: 0 is the predictable next step, 10 the wildest idea worth trying. */
export const TEMPERATURE_MAX = 10;

export interface IdeaSettings {
  involvement: Involvement;
  /** The range of suggestions in "yes, and…" mode, 0 to TEMPERATURE_MAX, low ≤ high. */
  low: number;
  high: number;
  /** How long the board waits with nothing new before Iris looks, in minutes. */
  quietMinutes: number;
}

export const DEFAULT_IDEA_SETTINGS: IdeaSettings = { involvement: "polish", low: 2, high: 7, quietMinutes: 3 };

export interface Idea {
  id: string;
  at: string;
  words: string;
  /** Picture files on the board (LAB_IDEA_PIC_FILE). */
  pictures: string[];
  /** The change request that used it, once one did. */
  usedBy?: string;
  /** Iris's advice on it, in "advice" mode. */
  advice?: string;
}

export interface ChangeRequest {
  id: string;
  at: string;
  title: string;
  /** What to change, in plain words. */
  what: string;
  why: string;
  /** What done looks like, one line each. */
  done: string[];
  /** The ideas it came from. Empty for one of Iris's own suggestions. */
  from: string[];
  /** "polished" from the operator's ideas, or Iris's own "suggestion". */
  kind: "polished" | "suggestion";
  /** A suggestion's boldness, 0 to TEMPERATURE_MAX. */
  temperature?: number;
  state: "open" | "building" | "dropped";
  /** The task Build it started. */
  task?: string;
}

export interface IdeaBoard {
  name: string;
  ideas: Idea[];
  requests: ChangeRequest[];
  settings: IdeaSettings;
  /** Iris is reading the board now. */
  thinking: boolean;
  /** When Iris will look next by herself, if something waits. */
  nextLook: string | null;
  /** Iris's notes from her last look, for the operator. */
  notes: string | null;
  /** Why her last look failed, if it did. */
  problem: string | null;
  /** Iris can't run on this host (no model): the board still keeps ideas. */
  irisOff?: boolean;
}

export interface AddIdeaRequest {
  name: string;
  words: string;
  /** Held picture ids (contract/ask.ts). */
  pictures?: string[];
}

export type IdeaAct =
  | { name: string; op: "remove"; id: string }
  | { name: string; op: "look" }
  | { name: string; op: "build"; id: string }
  | { name: string; op: "drop"; id: string }
  | { name: string; op: "edit"; id: string; what: string };

export const IDEA_MAX = 4000;
/** A board is an experiment's: its name in the Lab, or "@<project>/<name>" (contract/lab.ts), so two projects' "maze" keep separate boards. */
const EXPERIMENT = EXPERIMENT_REF;
const HELD_ID = /^[0-9a-f]{32}$/;
const ID = /^[a-z0-9-]{4,40}$/;

type Body = Record<string, unknown>;

export function checkIdeaName(name: unknown): { name: string } | string {
  return typeof name === "string" && EXPERIMENT.test(name) ? { name } : "That isn't an experiment's name.";
}

export function checkAddIdea(input: unknown): AddIdeaRequest | string {
  const b = (input ?? {}) as Body;
  if (typeof b.name !== "string" || !EXPERIMENT.test(b.name)) return "That isn't an experiment's name.";
  const words = typeof b.words === "string" ? b.words.trim() : "";
  if (b.words !== undefined && typeof b.words !== "string") return "An idea is words or pictures.";
  if (words.length > IDEA_MAX) return `Keep one idea under ${IDEA_MAX} characters.`;
  let pictures: string[] = [];
  if (b.pictures !== undefined) {
    if (!Array.isArray(b.pictures) || b.pictures.some((p) => typeof p !== "string" || !HELD_ID.test(p))) return "Those pictures weren't held here; add them again.";
    pictures = [...new Set(b.pictures as string[])];
    if (pictures.length > MAX_PICTURES) return `Up to ${MAX_PICTURES} pictures at a time.`;
  }
  if (!words && !pictures.length) return "An idea is words or pictures.";
  return { name: b.name, words, ...(pictures.length ? { pictures } : {}) };
}

export function checkIdeaAct(input: unknown): IdeaAct | string {
  const b = (input ?? {}) as Body;
  if (typeof b.name !== "string" || !EXPERIMENT.test(b.name)) return "That isn't an experiment's name.";
  if (b.op === "look") return { name: b.name, op: "look" };
  if (typeof b.id !== "string" || !ID.test(b.id)) return "That isn't on the board.";
  if (b.op === "remove" || b.op === "build" || b.op === "drop") return { name: b.name, op: b.op, id: b.id };
  if (b.op === "edit") {
    if (typeof b.what !== "string" || !b.what.trim()) return "Say what to change.";
    if (b.what.length > IDEA_MAX) return `Keep it under ${IDEA_MAX} characters.`;
    return { name: b.name, op: "edit", id: b.id, what: b.what.trim() };
  }
  return "That isn't something the board does.";
}

export function checkIdeaSettings(input: unknown): IdeaSettings | string {
  const b = (input ?? {}) as Body;
  if (!(INVOLVEMENT as readonly unknown[]).includes(b.involvement)) return "Pick how much Iris joins in.";
  const n = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  const low = n(b.low, 0, TEMPERATURE_MAX);
  const high = n(b.high, 0, TEMPERATURE_MAX);
  if (low === null || high === null || low > high) return `The range runs from 0 to ${TEMPERATURE_MAX}, low to high.`;
  const quiet = n(b.quietMinutes, 1, 60);
  if (quiet === null) return "Wait 1 to 60 minutes before Iris looks.";
  return { involvement: b.involvement as Involvement, low, high, quietMinutes: quiet };
}

/** Words for a boldness: "safe", "bold", "wild". */
export function temperatureWord(t: number): string {
  return t <= 3 ? "safe" : t <= 6 ? "bold" : "wild";
}

/** The words a change request becomes when the operator presses Build it. */
export function requestWords(r: Pick<ChangeRequest, "title" | "what" | "why" | "done">): string {
  return [r.title, "", r.what, ...(r.why ? ["", `Why: ${r.why}`] : []), ...(r.done.length ? ["", "Done when:", ...r.done.map((d) => `- ${d}`)] : [])].join("\n");
}

/**
 * How the board shows its waiting ideas so it never overwhelms: up to `open`
 * shown in full (each cut to its first lines, "more" for the rest), the rest
 * folded behind a count. Newest first.
 */
export function boardFold<T extends { at: string }>(ideas: T[], open = 5): { shown: T[]; folded: number } {
  const newest = [...ideas].sort((a, b) => b.at.localeCompare(a.at));
  return { shown: newest.slice(0, open), folded: Math.max(0, newest.length - open) };
}

/** An idea's first lines for the list, and whether more is folded. */
export function ideaPreview(words: string, lines = 3, chars = 280): { text: string; more: boolean } {
  const all = words.split("\n");
  let text = all.slice(0, lines).join("\n");
  let more = all.length > lines;
  if (text.length > chars) {
    text = `${text.slice(0, chars).replace(/\s+\S*$/, "")}…`;
    more = true;
  }
  return { text, more };
}
