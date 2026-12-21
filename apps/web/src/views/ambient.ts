/**
 * The room display (docs/design/zen/room-display.md): the whole portfolio,
 * legible across a room on an always-open screen. Pure: the same portfolio
 * and work statuses always give the same model.
 *
 * - Each project keeps its place: the portfolio's own order, never re-sorted
 *   by state, so nothing moves when something changes.
 * - Each project has a stable anonymous mark (a letter and two digits) that
 *   depends only on the set of project slugs, so a private screen can point
 *   at a project without saying its name.
 * - Progress is a verified advance (the last finished step) or a milestone's
 *   exact step counts. A heartbeat (last activity) is said apart from it and
 *   is never called progress. No percentages.
 */
import type { Brand, Portfolio, ProjectSummary, ProjectWorkStatus, Status } from "../contract/operator.ts";
import { STATUS_WORD } from "../design/status.ts";

/** Up to this many projects get a named tile each; more switch to marks and an index. */
export const NAMED_MAX = 9;

export type AmbientLayout = "empty" | "named" | "dense";

export interface AmbientTile {
  slug: string;
  title: string;
  brand: Brand | null;
  /** The stable anonymous mark, e.g. "K27". */
  code: string;
  /** 1-based place in the portfolio's order. */
  position: number;
  status: Status;
  /** The state in words: never colour or shape alone. */
  word: string;
  /** Needs the operator now. */
  urgent: boolean;
  /** At least one step is running now. */
  moving: boolean;
  paused: boolean;
  milestone: { title: string; done: number; total: number } | null;
  achievement: string | null;
  /** Verified wins with a durable recap event (REQ-10), newest first: what the recap lists and a moment may celebrate. */
  wins: AmbientWin[];
  /** The last verified advance: a finished step. */
  advance: { title: string; at: string } | null;
  /** The last sign of life, which is not progress. */
  heartbeatAt: string | null;
}

/** One verified win: its durable event identity, which milestone, and when it was verified. */
export interface AmbientWin {
  id: string;
  slug: string;
  milestone: string;
  at: string;
}

export interface AmbientTotals {
  projects: number;
  moving: number;
  needsYou: number;
  failed: number;
  blocked: number;
  paused: number;
}

export interface AmbientModel {
  layout: AmbientLayout;
  tiles: AmbientTile[];
  totals: AmbientTotals;
  /** The projects that need the operator, in portfolio order. */
  urgent: AmbientTile[];
}

/* Letters that read apart across a room: no B/8, G/6, I/1, O/0, Q, S/5, Z/2. */
const LETTERS = "ACDEFHJKLMNPRTUVWXY";
const CODES = LETTERS.length * 90;

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const codeAt = (i: number) => `${LETTERS[i % LETTERS.length]}${10 + Math.floor(i / LETTERS.length)}`;

/**
 * A stable anonymous mark per slug. Each slug hashes to a preferred code;
 * a collision takes the next free one, in slug order, so the result depends
 * only on the set of slugs (never on the portfolio's order or states).
 */
export function anonymousMarks(slugs: readonly string[]): Map<string, string> {
  const taken = new Set<number>();
  const out = new Map<string, string>();
  for (const slug of [...new Set(slugs)].sort()) {
    let i = fnv1a(slug) % CODES;
    while (taken.has(i)) i = (i + 1) % CODES;
    taken.add(i);
    out.set(slug, codeAt(i));
  }
  return out;
}

function stateWord(p: ProjectSummary): string {
  if (p.unavailable) return "Unavailable";
  if (p.paused) return "Paused";
  return STATUS_WORD[p.health];
}

export function ambientModel(portfolio: Pick<Portfolio, "projects">, statuses: readonly ProjectWorkStatus[] = []): AmbientModel {
  const codes = anonymousMarks(portfolio.projects.map((p) => p.slug));
  const statusOf = new Map(statuses.map((s) => [s.project, s]));
  const tiles = portfolio.projects.map((p, i): AmbientTile => {
    const milestone = statusOf.get(p.slug)?.milestone ?? null;
    return {
      slug: p.slug,
      title: p.title,
      brand: p.brand,
      code: codes.get(p.slug) ?? "",
      position: i + 1,
      status: p.health,
      word: stateWord(p),
      urgent: !p.unavailable && p.health === "attention",
      moving: !p.unavailable && (p.counts?.running ?? 0) > 0,
      paused: p.paused,
      milestone: milestone ? { title: milestone.title, done: milestone.done, total: milestone.total } : null,
      achievement: p.milestoneEvidence?.status === "verified" ? p.milestoneEvidence.achievements[0]?.milestone ?? null : null,
      wins: p.milestoneEvidence?.status === "verified"
        ? p.milestoneEvidence.achievements.flatMap((a) => a.eventId ? [{ id: a.eventId, slug: p.slug, milestone: a.milestone, at: a.at }] : [])
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        : [],
      advance: p.lastDone ?? null,
      heartbeatAt: p.lastActivityAt
    };
  });
  const count = (f: (t: AmbientTile) => boolean) => tiles.filter(f).length;
  const totals: AmbientTotals = {
    projects: tiles.length,
    moving: count((t) => t.moving),
    needsYou: count((t) => t.urgent),
    failed: count((t) => t.status === "failed"),
    blocked: count((t) => t.status === "blocked"),
    paused: count((t) => t.paused)
  };
  const layout: AmbientLayout = tiles.length === 0 ? "empty" : tiles.length <= NAMED_MAX ? "named" : "dense";
  return { layout, tiles, totals, urgent: tiles.filter((t) => t.urgent) };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface CueItem {
  key: "projects" | "moving" | "needs-you" | "failed" | "blocked" | "paused";
  /** The shape drawn beside the words; null for the plain count of projects. */
  shape: Status | null;
  text: string;
}

/**
 * The always-visible cue: exact whole-portfolio totals in a fixed order, and
 * the codes of what needs the operator. Private or not, it carries codes
 * only, never names. Projects, moving and needs-you are always there, at 0 too.
 */
export function cueItems(t: AmbientTotals, urgent: readonly AmbientTile[]): CueItem[] {
  const codes = urgentCodes(urgent);
  const items: CueItem[] = [
    { key: "projects", shape: null, text: plural(t.projects, "project", "projects") },
    { key: "moving", shape: "working", text: `${t.moving} moving` },
    { key: "needs-you", shape: "attention", text: `${t.needsYou} ${t.needsYou === 1 ? "needs" : "need"} you${codes ? `: ${codes}` : ""}` }
  ];
  if (t.failed) items.push({ key: "failed", shape: "failed", text: `${t.failed} failed` });
  if (t.blocked) items.push({ key: "blocked", shape: "blocked", text: `${t.blocked} blocked` });
  if (t.paused) items.push({ key: "paused", shape: "idle", text: `${t.paused} paused` });
  return items;
}

/** The codes of the projects that need the operator: up to three, then the exact rest. */
export function urgentCodes(urgent: readonly AmbientTile[]): string {
  if (!urgent.length) return "";
  const shown = urgent.slice(0, 3).map((t) => t.code).join(", ");
  return urgent.length > 3 ? `${shown} and ${urgent.length - 3} more` : shown;
}

export function milestoneWords(t: AmbientTile, privateMode: boolean): string {
  if (!t.milestone) return "No milestone recorded";
  const steps = `${t.milestone.done} of ${t.milestone.total} ${t.milestone.total === 1 ? "step" : "steps"} done`;
  return privateMode ? `Milestone: ${steps}` : `${t.milestone.title}: ${steps}`;
}

export function achievementWords(t: AmbientTile): string {
  return t.achievement ? `${t.achievement} verified` : "Proof unknown";
}

export function advanceWords(t: AmbientTile, privateMode: boolean, now: number): string {
  if (!t.advance) return "No verified advance yet";
  const when = ago(t.advance.at, now);
  return privateMode ? `Last advance ${when}` : `Last advance: “${t.advance.title}”, ${when}`;
}

/** A heartbeat says the project is alive, not that it moved forward. */
export function heartbeatWords(t: AmbientTile, now: number): string {
  return t.heartbeatAt ? `Heartbeat ${ago(t.heartbeatAt, now)}, not progress` : "No heartbeat";
}

/** The accessible name of a project's place on the display. A private screen never says the name. */
export function tileName(t: AmbientTile, privateMode: boolean): string {
  const who = privateMode ? `Project ${t.code}` : `${t.title}, ${t.code}`;
  const moving = t.moving && t.status !== "working" ? ", moving" : "";
  return `${who}: ${t.word}${moving}`;
}

export function ago(iso: string, now: number): string {
  const ms = now - Date.parse(iso);
  if (Number.isNaN(ms)) return "at an unknown time";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${plural(minutes, "minute", "minutes")} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${plural(hours, "hour", "hours")} ago`;
  return `${plural(Math.round(hours / 24), "day", "days")} ago`;
}

/** Columns for the named tiles, so up to nine fill the screen in either orientation. */
export function namedColumns(n: number, landscape: boolean): number {
  if (landscape) return n <= 3 ? Math.max(1, n) : n === 4 ? 2 : 3;
  return n <= 2 ? 1 : n <= 6 ? 2 : 3;
}

/** Columns for the dense field of marks, so the cells come out near square in the given area. */
export function denseColumns(n: number, width: number, height: number): number {
  if (n <= 0 || width <= 0 || height <= 0) return 1;
  return Math.min(n, Math.max(1, Math.ceil(Math.sqrt((n * width) / height))));
}

/** Wins this close together share one animation and one recap group (src/loop/milestoneMoments.ts MOMENT_GROUP_MS). */
export const MOMENT_GROUP_MS = 10 * 60_000;

/**
 * The quiet recap (REQ-11): every win, exactly once, newest first, in groups
 * of wins within ten minutes of the group's newest. A group shares one
 * animation at most; none is ever dropped from the recap.
 */
export function recapGroups(tiles: readonly AmbientTile[]): AmbientWin[][] {
  const seen = new Set<string>();
  const wins = tiles.flatMap((t) => t.wins).filter((w) => !seen.has(w.id) && seen.add(w.id))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const groups: AmbientWin[][] = [];
  for (const win of wins) {
    const group = groups.at(-1);
    if (group && Date.parse(group[0].at) - Date.parse(win.at) < MOMENT_GROUP_MS) group.push(win);
    else groups.push([win]);
  }
  return groups;
}

/** A win in plain words. A private screen says the anonymous mark and never the project or milestone name. */
export function winWords(win: AmbientWin, tile: Pick<AmbientTile, "title" | "code"> | undefined, privateMode: boolean, timeZone?: string): string {
  const when = new Date(win.at);
  const at = Number.isNaN(when.getTime()) ? "at an unknown time"
    : `on ${when.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) })}`;
  if (privateMode) return `Project ${tile?.code ?? "unknown"} reached a verified milestone ${at}.`;
  return `${tile?.title ?? win.slug} reached ${win.milestone}, verified ${at}.`;
}
