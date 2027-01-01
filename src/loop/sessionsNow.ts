/**
 * The Sessions view at a glance: what every agent is on this minute, and what
 * stopped last. Small, and the same until a session starts, stops or changes,
 * so a screen can ask for it every few seconds. Pure: the browser's demo data
 * uses it too.
 */
import type { SessionRow, SessionsView } from "./sessionsView.ts";

export interface SessionGlance extends Pick<SessionRow, "id" | "kind" | "state" | "project" | "title"> {
  /** When it started, for one at work; when it stopped or last did something, for the rest. */
  at: string;
}

export interface SessionsNow {
  /** Sessions at work, in all. */
  working: number;
  /** Those at work: a conversation being answered first, then the newest; at most MOST_WORKING. */
  now: SessionGlance[];
  /** The last to stop, one for each change being built; none for a change an agent is on again. */
  recent: SessionGlance[];
}

const MOST_WORKING = 20;
const MOST_RECENT = 5;

export function sessionsNow(view: Pick<SessionsView, "sessions">): SessionsNow {
  const glance = ({ id, kind, state, project, title, startedAt, endedAt }: SessionRow): SessionGlance => ({ id, kind, state, project, title, at: endedAt ?? startedAt });
  const newest = (a: SessionGlance, b: SessionGlance) => b.at.localeCompare(a.at);
  const working = view.sessions.filter((row) => row.state === "working").map((row) => ({ ...glance(row), at: row.startedAt }))
    // A conversation began days ago, which says nothing about now.
    .sort((a, b) => Number(b.kind === "conversation") - Number(a.kind === "conversation") || newest(a, b));
  // Tries and reviews of one change share its title. Conversations and sessions opened by hand share titles by chance, so each stands alone.
  const work = (row: SessionGlance) => (row.kind === "worker" || row.kind === "review" ? `${row.project}\n${row.title}` : row.id);
  const seen = new Set(working.map(work));
  const recent: SessionGlance[] = [];
  for (const row of view.sessions.filter(({ state }) => state !== "working").map(glance).sort(newest)) {
    if (seen.has(work(row))) continue;
    seen.add(work(row));
    recent.push(row);
    if (recent.length === MOST_RECENT) break;
  }
  return { working: working.length, now: working.slice(0, MOST_WORKING), recent };
}
