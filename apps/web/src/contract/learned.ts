/**
 * What Arcadia has learned: one record shape for the operator's preferences,
 * project facts and practices, and problems with Arcadia itself. Kept by the
 * host in one file (server/learned.ts); the room and the Learned views read it
 * through GET /learned and change it only through POST /learned/act, which is
 * the operator's own hand. A learning is knowledge, never permission: no gate
 * or verb reads it.
 *
 * Design: Iris's Learned design (2026-12-12); apps/web/README.md, "What Arcadia learns".
 */

export const LEARNED_PATH = "/learned";
export const LEARNED_ACT_PATH = "/learned/act";

export const LEARNING_KINDS = ["preference", "practice", "fact", "problem"] as const;
export type LearningKind = (typeof LEARNING_KINDS)[number];

/** Everywhere (every Project), one Project, or Arcadia itself. */
export type LearningScope = "everywhere" | "arcadia" | `project:${string}`;

export type LearningState = "proposed" | "active" | "doubted" | "retired";
export type RetiredWhy = "forgotten" | "replaced" | "declined" | "lapsed";

export interface LearningRef {
  /** The Project where it was learned. */
  project: string;
  messageId?: string;
  taskId?: string;
  /** A pull request address. */
  pr?: string;
  /** Where an imported learning came from (a file or an engine lesson id). */
  importedFrom?: string;
}

export interface Learning {
  /** "L12": short, so agents can cite it. */
  id: string;
  /** 300 characters or fewer. */
  text: string;
  kind: LearningKind;
  scope: LearningScope;
  audience: "rowan" | "workers" | "both";
  state: LearningState;
  retiredWhy?: RetiredWhy;
  /** The learning this one replaces, when it contradicts one. */
  replaces?: string;
  source: {
    by: "operator" | "rowan" | "imported" | `worker:${string}`;
    how: "asked" | "noticed" | "imported";
    /** The operator's own words, when they asked. */
    quote?: string;
    evidence?: string[];
    ref: LearningRef;
    at: string;
  };
  /** A problem's waiting task in the Arcadia Project. */
  followUp?: { project: string; taskId: string };
  use: { count: number; lastAt?: string; lastRef?: { project: string; messageId?: string } };
  history: Array<{ at: string; by: string; change: string; before?: string }>;
}

/** What a message carries about learnings: one saved or proposed in this turn, or cited as shaping it. */
export type LearnedMark = { id: string; change: "noted" | "proposed" | "applied" | "changed" | "forgotten"; text: string; scope: LearningScope };

/** Everything the Learned views need. `project` narrows it to what applies in one Project. */
export interface LearnedView {
  learnings: Learning[];
  /** The last day a learning in this view was used (for "used this week"). */
  at: string;
}

export const LEARNED_ACTS = ["keep", "decline", "forget", "restore", "edit", "rescope"] as const;
export type LearnedActKind = (typeof LEARNED_ACTS)[number];
export interface LearnedAct {
  id: string;
  act: LearnedActKind;
  /** For edit. */
  text?: string;
  /** For rescope, and optionally keep: "everywhere" or the learning's own Project. */
  scope?: LearningScope;
}

/** Days a quiet learning goes unused before it is listed as Quiet. */
export const QUIET_DAYS = 90;
/** At most this many learnings in force per scope (the host's store and the fixtures enforce it). */
export const MAX_ACTIVE_PER_SCOPE = 200;

export function scopeProject(scope: LearningScope): string | null {
  return scope.startsWith("project:") ? scope.slice("project:".length) : null;
}

/** "PPN", "everywhere" or "Arcadia", for marks and voice. */
export function scopeWords(scope: LearningScope, title?: (slug: string) => string): string {
  if (scope === "everywhere") return "everywhere";
  if (scope === "arcadia") return "Arcadia";
  const slug = scopeProject(scope)!;
  return title?.(slug) ?? slug;
}

/** Does this learning apply in that Project? Everywhere does; another Project's never does. */
export function appliesIn(learning: Pick<Learning, "scope">, slug: string, selfSlug = "arcadia"): boolean {
  return learning.scope === "everywhere" || learning.scope === `project:${slug}` || (learning.scope === "arcadia" && slug === selfSlug);
}

/** In force: active or doubted (doubted stays in force, flagged, until the operator answers). */
export function inForce(learning: Pick<Learning, "state">): boolean {
  return learning.state === "active" || learning.state === "doubted";
}

export function isQuiet(learning: Learning, now: Date): boolean {
  if (!inForce(learning)) return false;
  const last = Date.parse(learning.use.lastAt ?? learning.source.at);
  return Number.isFinite(last) && now.getTime() - last > QUIET_DAYS * 86_400_000;
}

/** A checked act from the page, or why it isn't one. */
export function checkLearnedAct(body: unknown): LearnedAct | string {
  if (!body || typeof body !== "object") return "A JSON body is required.";
  const b = body as Record<string, unknown>;
  if (typeof b.id !== "string" || !/^L\d{1,6}$/.test(b.id)) return "id must name a learning (L12).";
  if (typeof b.act !== "string" || !(LEARNED_ACTS as readonly string[]).includes(b.act)) return `act must be one of ${LEARNED_ACTS.join(", ")}.`;
  const act: LearnedAct = { id: b.id, act: b.act as LearnedActKind };
  if (b.text !== undefined) {
    if (typeof b.text !== "string") return "text must be a string.";
    act.text = b.text;
  }
  if (act.act === "edit" && !act.text?.trim()) return "Say the new words.";
  if (b.scope !== undefined) {
    if (typeof b.scope !== "string" || !(b.scope === "everywhere" || b.scope === "arcadia" || /^project:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(b.scope))) return "scope must be everywhere, arcadia or project:<slug>.";
    act.scope = b.scope as LearningScope;
  }
  if (act.act === "rescope" && !act.scope) return "Say where it applies.";
  return act;
}
