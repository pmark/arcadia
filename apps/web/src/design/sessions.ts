/**
 * Words and sums for the Sessions screen (#/sessions, views/Sessions.tsx).
 * Deterministic, from the host's record (src/loop/sessionsView.ts) and the
 * clock only. What isn't known is left out or said to be unknown.
 */
import type { HandoffWhy, SessionHandoff, SessionRow, SessionRowState, SessionsView, Status } from "../contract/operator.ts";
import { WORK_STATUS } from "./work.ts";

export type SessionSort = "active" | "title" | "project" | "state" | "time" | "input" | "output";
export type SessionGroup = "" | "project" | "state" | "work";

const HOUR = 3_600_000;

export const ROW_STATUS: Record<SessionRowState, Status> = {
  working: "working", waiting: WORK_STATUS["needs-you"], failed: "failed", changes: "blocked", settled: "idle", open: "idle", done: "done"
};
const STATE_ORDER: SessionRowState[] = ["working", "waiting", "failed", "changes", "open", "settled", "done"];

export function stateWords(row: Pick<SessionRow, "kind" | "state">): string {
  if (row.kind === "review") return row.state === "done" ? "Passed review" : row.state === "changes" ? "Asked for fixes" : row.state === "working" ? "Reviewing" : "Review failed";
  if (row.kind === "conversation" && row.state === "working") return "Answering";
  const words: Record<SessionRowState, string> = { working: "Working", waiting: "Waiting on you", failed: "Stopped", changes: "Asked for fixes", settled: "Stopped, since settled", open: "Open, quiet", done: "Finished" };
  return words[row.state];
}

const KIND: Record<SessionRow["kind"], string> = { worker: "Worker", review: "Code review", conversation: "Conversation", direct: "Opened by hand" };
/** "Ellis on Codex", "Code review", "Conversation on Claude Code". */
export function whoWords(row: Pick<SessionRow, "kind" | "persona" | "agent">, nameOf: (persona: string) => string): string {
  const who = row.kind === "worker" && row.persona ? nameOf(row.persona) : KIND[row.kind];
  return row.agent ? `${who} on ${row.agent}` : who;
}

/** Work with a start and an end; a conversation stays open for days, so its span says nothing about effort. */
export const isTimed = (row: Pick<SessionRow, "kind">): boolean => row.kind === "worker" || row.kind === "review";

/** Agent time inside the chosen hours, in ms. */
export function spentMs(row: SessionRow, from: number, now: number): number {
  if (!isTimed(row)) return 0;
  return Math.max(0, (row.endedAt ? Date.parse(row.endedAt) : now) - Math.max(Date.parse(row.startedAt), from));
}

export function timeWords(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  if (m < 600) return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  return `${Math.round(m / 60)} h`;
}

export function tokenWords(n: number): string {
  if (n >= 999_500) return `${(n / 1e6).toFixed(1)}M`;
  return n >= 1_000 ? `${Math.round(n / 1_000)}K` : String(n);
}

/** How full a working session is, in words, or that its size is unknown and what it does instead. */
export function sizeWords(size: NonNullable<SessionRow["size"]>): string {
  if (size.state === "measured") {
    const told = size.tokens >= size.line ? "Arcadia has told it to save its place" : `Arcadia tells it to save its place at ${tokenWords(size.line)}`;
    return `Its session holds ${tokenWords(size.tokens)} of ${tokenWords(size.window)} tokens (${Math.floor((size.tokens / size.window) * 100)}%). ${told}.`;
  }
  if (size.state === "full") return `Its session is full: ${size.reason}. Arcadia has told it to save its place.`;
  return `Its session size is unknown: ${size.reason}. It saves its place after each finished step instead.`;
}

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const prNumber = (key: string): string => `PR #${key.split("#")[1]}`;
export const prUrl = (key: string): string => `https://github.com/${key.replace("#", "/pull/")}`;
export const viewFrom = (view: Pick<SessionsView, "asOf" | "hours">): number => Date.parse(view.asOf) - view.hours * HOUR;

/** The view for one Project; every Project when none is chosen. */
export function forProject(view: SessionsView, project: string): SessionsView {
  if (!project) return view;
  const mine = <T extends { project: string }>(items: T[]) => items.filter((item) => item.project === project);
  return {
    ...view, tracked: view.tracked.filter((slug) => slug === project), sessions: mine(view.sessions), stuck: mine(view.stuck), handoffs: mine(view.handoffs),
    releases: mine(view.releases), finishedPrs: mine(view.finishedPrs), finishedTasks: mine(view.finishedTasks), permits: mine(view.permits)
  };
}

/** "2 agents are working, 3 things here need you and 1 is stuck." Only what this screen lists, so it never reads as the one count. */
export function sessionsSummary(working: number, needs: number, stuck: number): string {
  const parts = [
    working ? `${count(working, "agent")} ${working === 1 ? "is" : "are"} working` : "No agent is working",
    needs ? `${count(needs, "thing")} here ${needs === 1 ? "needs" : "need"} you` : "nothing here needs you",
    ...(stuck ? [`${stuck} ${stuck === 1 ? "is" : "are"} stuck`] : [])
  ];
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}.`;
}

/** `counted` is false when no log said what was used: unknown, never zero. */
export interface Effort { project: string; ms: number; input: number; output: number; prs: number; counted: boolean }
/** Where agent time and tokens went, the most time first. */
export function effortByProject(view: SessionsView, now: number): Effort[] {
  const from = viewFrom(view);
  const by = new Map<string, Effort>();
  const at = (project: string) => {
    if (!by.has(project)) by.set(project, { project, ms: 0, input: 0, output: 0, prs: 0, counted: false });
    return by.get(project)!;
  };
  for (const row of view.sessions) {
    const e = at(row.project);
    e.ms += spentMs(row, from, now);
    e.counted ||= !!row.tokens;
    e.input += row.tokens?.input ?? 0;
    e.output += row.tokens?.output ?? 0;
  }
  for (const pr of view.finishedPrs) at(pr.project).prs += 1;
  return [...by.values()].filter((e) => e.ms || e.input || e.prs).sort((a, b) => b.ms - a.ms || b.input - a.input);
}

const WHY: Record<HandoffWhy, string> = {
  usage: "The one before ran out of usage.",
  stalled: "The one before went quiet.",
  "no-start": "The one before never started.",
  "no-outcome": "The one before ended without saying how it went.",
  code: "The one before failed.",
  blocked: "The one before got blocked.",
  "wrong-role": "The work needed another role.",
  asked: "You asked for another try.",
  answered: "The question it stopped at was answered.",
  resumed: "The same session was picked up again.",
  retry: "The one before didn't finish.",
  unavailable: "The agent before it couldn't answer.",
  failed: "The one before ended in an error.",
  context: "The one before was running out of room.",
  fresh: "A new session began."
};

/** What carried on and why: "Codex took over from Claude Code. The one before ran out of usage." */
export function handoffWords(h: Pick<SessionHandoff, "fresh" | "why" | "agents"> & { to?: string | null }): string {
  const [before, after] = h.agents;
  const what = h.to === null ? "No new session started." : !h.fresh ? "The same session carried on." : before && after && before !== after ? `${after} took over from ${before}.` : "A fresh session took over.";
  return h.why === "resumed" || (h.why === "fresh" && h.fresh) ? what : `${what} ${WHY[h.why]}`;
}

/** How a handoff went, as a status and its word. */
export function handoffStatus(h: Pick<SessionHandoff, "outcome" | "retried">): { status: Status; word: string } {
  if (h.outcome === "pending") return { status: "working", word: h.retried ? "Trying again" : "Handing over" };
  if (h.outcome === "failed") return { status: "failed", word: h.retried ? "Failed after a retry" : "Failed" };
  return { status: "done", word: h.retried ? "Worked after a retry" : "Worked" };
}

/** What the save and the restart used: "Saving its place used 12K tokens. The new session's first request read 48K." */
export function handoffTokenWords(h: Pick<SessionHandoff, "saveStep" | "tokens" | "to" | "outcome">): string {
  const save = !h.saveStep ? "Nothing was saved first."
    : h.tokens?.save !== undefined ? `Saving its place used ${tokenWords(h.tokens.save)} tokens.`
    : "What saving its place used isn't in its log.";
  const restart = h.to === null ? ""
    : h.tokens?.restart !== undefined ? ` The new session's first request read ${tokenWords(h.tokens.restart)} tokens.`
    : h.outcome === "pending" ? " The new session hasn't made its first request yet."
    : " What the new session's start used isn't in its log.";
  return `${save}${restart}`;
}

/** Patterns big enough to act on; most days there are none. */
export function worthFixing(view: SessionsView): { key: string; title: string; detail: string }[] {
  const out: { key: string; title: string; detail: string }[] = [];
  const refused = view.permits.filter((p) => p.by && !p.allowed);
  if (view.permits.length >= 10 && refused.length / view.permits.length > 0.5) {
    const asked = new Map<string, number>();
    for (const p of refused) if (p.what) asked.set(p.what, (asked.get(p.what) ?? 0) + 1);
    const top = [...asked].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([what, n]) => `${what === "webrun" ? "web search" : what} (${n})`);
    out.push({
      key: "permits",
      title: `Agents asked permission ${view.permits.length} times. You answered ${view.permits.filter((p) => p.by === "operator").length}.`,
      detail: `${refused.length} closed with nothing allowed.${top.length ? ` Most often: ${top.join(", ")}.` : ""} Decide once which of these agents may always do.`
    });
  }
  const last = new Map<string, SessionRow["verdict"]>();
  const reviews = view.sessions.filter((s) => s.kind === "review" && s.pr && s.endedAt).sort((a, b) => a.endedAt!.localeCompare(b.endedAt!));
  const repeats: SessionRow[] = [];
  for (const r of reviews) {
    if (last.get(r.pr!) === "pass") repeats.push(r);
    last.set(r.pr!, r.verdict);
  }
  const caught = repeats.filter((r) => r.verdict === "blocking").length;
  if (repeats.length >= 10 && caught / repeats.length < 0.2) {
    out.push({ key: "reviews", title: `${repeats.length} of ${reviews.length} code reviews repeated one that had passed.`, detail: `${caught} did catch a new blocker, so push changes in fewer batches rather than skip reviews.` });
  }
  return out;
}

export function sortRows(rows: SessionRow[], sort: SessionSort, down: boolean, ctx: { from: number; now: number; titleOf: (slug: string) => string }): SessionRow[] {
  const active = (r: SessionRow) => (r.endedAt ? Date.parse(r.endedAt) : Infinity);
  const value: Record<SessionSort, (r: SessionRow) => string | number> = {
    active, title: (r) => r.title.toLowerCase(), project: (r) => ctx.titleOf(r.project).toLowerCase(), state: (r) => STATE_ORDER.indexOf(r.state),
    time: (r) => (isTimed(r) ? spentMs(r, ctx.from, ctx.now) : -1), input: (r) => r.tokens?.input ?? -1, output: (r) => r.tokens?.output ?? -1
  };
  const of = value[sort];
  const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
  return [...rows].sort((a, b) => cmp(of(a), of(b)) * (down ? -1 : 1) || cmp(active(b), active(a)));
}

export interface RowGroup { key: string; title: string; rows: SessionRow[] }
/** Rows under one heading each, in the order their first row comes; states in their own order. */
export function groupRows(rows: SessionRow[], by: SessionGroup, titleOf: (slug: string) => string): RowGroup[] {
  if (!by) return [{ key: "", title: "", rows }];
  const groups = new Map<string, RowGroup>();
  for (const row of rows) {
    const [key, title] = by === "project" ? [row.project, titleOf(row.project)] : by === "state" ? [stateWords(row), stateWords(row)] : row.work ? [row.work.key, row.work.title] : ["", "On its own"];
    if (!groups.has(key)) groups.set(key, { key, title, rows: [] });
    groups.get(key)!.rows.push(row);
  }
  const all = [...groups.values()];
  if (by === "state") return all.sort((a, b) => STATE_ORDER.indexOf(a.rows[0].state) - STATE_ORDER.indexOf(b.rows[0].state));
  // The work that took the most sessions leads; what stands alone comes last.
  return by === "work" ? all.sort((a, b) => Number(!a.key) - Number(!b.key) || b.rows.length - a.rows.length) : all;
}

export const matches = (row: SessionRow, words: string): boolean => {
  const text = `${row.title} ${row.pr ?? ""} ${row.work?.title ?? ""}`.toLowerCase();
  return words.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
};
