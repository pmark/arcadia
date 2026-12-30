/**
 * Clara's TLDR skin (.agents/skills/arcadia-tldr/SKILL.md) for the Project
 * coordinator. When the operator's whole message is "TLDR", the turn gets a
 * snapshot of what needs them, what finished and what is stuck, and the brief
 * below for that one turn. Read-only: building the snapshot changes nothing.
 */
import type { Board, ConversationMessage, DecisionCard, LoopProject } from "../src/contract/operator.ts";

/**
 * The skin's rules. The same text sits between the tldr-brief markers in the
 * skill, and a test fails when the two differ.
 */
export const TLDR_BRIEF = `The operator asked for a TLDR. Answer in Clara's TLDR form, and only that.
Open with one sentence that counts what needs the operator, such as "Two things need you." or "Nothing needs you."
Then up to three short sections, in this order, each a word heading on its own line followed by a colon: "Needs you:", "Done:", "Stuck:". Leave out a section with nothing in it.
Needs you: decisions, approvals, restarts and steps only the operator can do. Each item is one sentence that starts with the move (Answer, Approve, Restart, Review, Merge, Do) and names where to do it. Put first the item that unblocks the most work, and say what it unblocks.
Done: results that finished since the window began, one sentence each, with the link if there is one. Name the outcome, not the work that produced it.
Stuck: what failed or cannot move, one sentence each: what, why in plain words, and who is on it or that nobody is.
Never report work in progress, plans, process, how you found anything, or what you will do next. Running work belongs in a TLDR only when it is stuck.
At most five items in a section; after that say "and N more". Aim for under 120 words in all.
Write for listening as well as reading: plain full sentences, no tables, arrows, emoji, symbols or code formatting, no ids unless the operator needs one to act, and numbers a voice reads well (PR 42, not #42). Times in the operator's own time zone.
Use only facts in the snapshot, the conversation and the repository. If something can't be confirmed, leave it out or say it is unconfirmed; never fill a gap with a guess.`;

const ASK = /^\s*tl\s*;?\s*dr\s*[.?!]*\s*(please\s*[.?!]*)?\s*$/i;

/**
 * Clara's recap (.agents/skills/arcadia-recap/SKILL.md), the TLDR's long
 * sibling: the story of the window, ending with what just happened. The same
 * text sits between the recap-brief markers in the skill, and a test fails
 * when the two differ. The app's "Catch me up" button asks for it.
 */
export const RECAP_BRIEF = `The operator asked to be caught up. Answer in Clara's recap form, and only that.
Open with one sentence that says what the recap covers, as the snapshot names it ("Across all your projects", or the one Project by name), the window in the operator's words ("since Sunday evening", "this past week") and how much moved.
Then three short sections in this order, each a word heading on its own line followed by a colon, leaving out any with nothing in it: "Needs you:", "Finished:", "Stuck:".
Needs you: what waits on the operator, each starting with the move (Merge, Answer, Approve, Start, Do) and where to do it. Put first the item that frees the most work, and say what it frees.
Finished: the story of the window, told by outcome. First any change of direction or priority the operator made, with the day it happened; then what the operator will notice in the app and the work, what can be done now that couldn't before, and reliability and noise fixes told by their effect. End with the latest result, so this part ends where the operator is.
Stuck: what failed or cannot move, what blocks it in plain words, and who is on it or that nobody is.
When the recap covers several projects, name the project in each item unless the item already makes it plain.
Tell outcomes, not process: never how you found anything, review rounds or what you will do next. Name features in the operator's words, not code names.
Aim for 250 to 500 words: long enough to catch up, short enough to hear in three minutes.
Write for listening as well as reading: plain full sentences, no tables, arrows, emoji, symbols, links or code formatting, no ids, and numbers a voice reads well (PR 42, not #42; "about 50"). Times in the operator's own time zone.
Use only facts in the snapshot, the conversation and the repository. If something can't be confirmed, leave it out or say it is unconfirmed; never fill a gap with a guess.`;

const RECAP_ASK = /^\s*(?:please\s+)?(?:catch\s+me\s+up|recap|what(?:'s|\s+has)\s+been\s+happening|what\s+did\s+i\s+miss)\s*(?:please)?\s*[.?!]*\s*$/i;
/** "Catch me up on every project" (the app's default press, contract/speech.ts CATCH_UP_ALL_WORDS), "on all projects", "on everything". */
const RECAP_ALL_ASK = /^\s*(?:please\s+)?(?:catch\s+me\s+up|recap)\s+(?:on\s+)?(?:every\s+project|all\s+(?:of\s+)?(?:the\s+|my\s+)?projects|everything)\s*(?:please)?\s*[.?!]*\s*$/i;

/** True when the operator's whole message asks to be caught up ("Catch me up", "Recap", "What did I miss?"), on one Project or all. */
export function isRecapAsk(text: string): boolean {
  return RECAP_ASK.test(text) || RECAP_ALL_ASK.test(text);
}

/** What a recap ask covers: "all" when it names every project, else the Project it was asked in. Null: not a recap ask. */
export function recapScope(text: string): "all" | "project" | null {
  return RECAP_ALL_ASK.test(text) ? "all" : RECAP_ASK.test(text) ? "project" : null;
}

/**
 * Where a recap's window starts: when the operator was last active before
 * this ask (their previous message), but at least a week back and never more
 * than two, so a recap always has the week's story and never a month of it.
 */
export function recapSince(thread: ConversationMessage[], now: Date): Date {
  const week = now.getTime() - 7 * DAY;
  const floor = now.getTime() - 14 * DAY;
  const last = [...thread].reverse().find((m) => m.from.kind === "operator");
  const at = last ? Date.parse(last.at) : NaN;
  return new Date(Number.isFinite(at) ? Math.max(Math.min(at, week), floor) : week);
}

/** True when the operator's whole message asks for a TLDR. */
export function isTldrAsk(text: string): boolean {
  return ASK.test(text);
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Where the window starts: the operator's previous TLDR ask, but no earlier
 * than a week ago and no later than a day ago, so a TLDR right after another
 * still has something to say.
 */
export function tldrSince(thread: ConversationMessage[], now: Date): Date {
  const floor = now.getTime() - 7 * DAY;
  const ceiling = now.getTime() - DAY;
  const last = [...thread]
    .reverse()
    .find((m) => m.from.kind === "operator" && isTldrAsk(m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ")));
  const at = last ? Date.parse(last.at) : NaN;
  return new Date(Number.isFinite(at) ? Math.min(Math.max(at, floor), ceiling) : ceiling);
}

export interface TldrInput {
  /** Whose snapshot this is: the TLDR's (default) or the recap's; only the heading differs. */
  kind?: "tldr" | "recap";
  project: LoopProject;
  cards: DecisionCard[];
  /** The Focus Board, when this host has one; null when it couldn't be read. */
  board: Board | null;
  since: Date;
  now: Date;
  /** The operator's IANA time zone; the host's when absent (the host is the operator's own machine). */
  timeZone?: string;
  /** Plan approval cards on Focus, already told as lines (approvalLines.ts). */
  approvals?: { needs: string[]; stuck: string[] };
}

const after = (iso: string | null | undefined, since: Date) => !!iso && Date.parse(iso) >= since.getTime();
const links = (urls: string[] | undefined) => (urls && urls.length ? ` Links: ${urls.join(", ")}.` : "");

interface TldrLists {
  needs: string[];
  done: string[];
  stuck: string[];
}

/** One Project's items under the snapshot's three headings, in the order they should be told. */
function tldrLists({ project, cards, board, since, now, timeZone, approvals }: TldrInput): TldrLists {
  const needs: string[] = [];
  const done: string[] = [];
  const stuck: string[] = [];
  // Older than six days: say the date too, so it can't pass for this week.
  const when = (iso: string) => spoken(iso, timeZone, now.getTime() - Date.parse(iso) > 6 * DAY);
  /** Tasks already told through a card, so a task never shows twice. */
  const told = new Set<string>();
  /** What the board knows of each launched task's unmerged pull requests; the surest sign a merge still waits. */
  const pending = new Map((board?.steps ?? []).flatMap((st) => (st.task ? [[st.task.id, st.task.pendingMerges ?? []] as const] : [])));

  // The unmerged pull requests behind a task's result. The task's own record comes first, since it tells "none left"
  // ([]) apart from "never recorded" (absent; older records), which the board folds into []. The board only speaks for
  // a task this Project's list doesn't hold. Undefined: unknown.
  const unmerged = (taskId: string | null): string[] | undefined => {
    if (!taskId) return undefined;
    const task = project.tasks.find((t) => t.id === taskId);
    return task ? task.pendingMerges : pending.get(taskId);
  };
  // A result waits on a merge while its pull requests are unmerged; when that is unknown, a "Ready to merge" card waits
  // until the operator acknowledges it. Decided by the task where it can be, not by the card's title.
  const waitsOnMerge = (card: DecisionCard) => {
    const prs = unmerged(card.taskId);
    return prs ? prs.length > 0 : card.title.startsWith("Ready to merge") && !card.answer;
  };

  // A retried task raises a new result card ("Done:" or "Ready to merge:") each time; only the newest speaks for it.
  const newestReady = new Map<string, { id: string; at: string }>();
  for (const c of cards) {
    if (c.taskId && c.options.length === 0 && c.kind === "done") {
      const prev = newestReady.get(c.taskId);
      if (!prev || c.createdAt > prev.at) newestReady.set(c.taskId, { id: c.id, at: c.createdAt });
    }
  }
  const taskStatus = new Map(project.tasks.map((t) => [t.id, t.status]));
  /** Tasks with an open decision card; only these hide a task's own "waiting" line. */
  const asked = new Set<string>();

  for (const card of cards) {
    if (card.project !== project.slug) continue;
    if (card.options.length === 0) {
      // Informational cards: a finished or failed result, not a question. Acknowledging one doesn't make it not have happened.
      const gist = `${oneLine(card.body)}${links(card.links)}`;
      if (card.kind === "done") {
        if (card.taskId && newestReady.get(card.taskId)?.id !== card.id) continue;
        // The task moved on since (resumed, failed, closed unmerged): its own line or a newer card tells it.
        if (card.taskId && taskStatus.has(card.taskId) && taskStatus.get(card.taskId) !== "done") continue;
        // A merge wait never ages out of the window.
        if (waitsOnMerge(card)) {
          // Name the pull requests even when this (newest) card carries no link, e.g. after a resumed worker.
          const open = unmerged(card.taskId) ?? [];
          const other = card.links.filter((u) => !open.includes(u));
          const named = open.length ? ` Unmerged: ${open.join(", ")}.` : "";
          needs.push(`Waiting on the operator's merge: "${card.title}" (${when(card.createdAt)}): ${oneLine(card.body)}${named}${links(other)}`);
          if (card.taskId) told.add(card.taskId);
          continue;
        }
      }
      if (!after(card.createdAt, since)) continue;
      if (card.taskId) told.add(card.taskId);
      if (card.kind === "failed") stuck.push(`Card "${card.title}" (${when(card.createdAt)}): ${gist}`);
      else done.push(`Card "${card.title}" (${when(card.createdAt)}): ${gist}`);
      continue;
    }
    if (card.answer) continue;
    if (card.taskId) {
      told.add(card.taskId);
      asked.add(card.taskId);
    }
    const options = card.options.map((o) => (o.id === card.recommended ? `${o.label} (recommended)` : o.label)).join(" / ");
    needs.push(`Open decision card "${card.title}", raised ${when(card.createdAt)}${card.body.trim() ? `: ${oneLine(card.body, 160)}` : ""}. Options ${options}.${links(card.links)}`);
  }

  for (const task of project.tasks) {
    if (task.status === "needs-you" ? asked.has(task.id) : told.has(task.id)) continue;
    const last = task.attempts[task.attempts.length - 1];
    if (task.status === "needs-you") {
      needs.push(`Task "${task.title}" (${task.persona}) is waiting on the operator${last?.summary ? `: ${oneLine(last.summary)}` : "."}`);
    } else if (task.status === "done" && (task.pendingMerges ?? []).length > 0) {
      // Done but not merged: the operator's merge, however old, never "finished".
      needs.push(`Waiting on the operator's merge: task "${task.title}". Unmerged: ${task.pendingMerges!.join(", ")}.`);
    } else if (task.status === "done" && last?.endedAt && after(last.endedAt, since)) {
      done.push(`Task "${task.title}" finished ${when(last.endedAt)}${last.summary ? `: ${oneLine(last.summary)}` : "."}${links(last.links)}`);
    } else if (task.status === "failed" && last?.endedAt && after(last.endedAt, since)) {
      stuck.push(`Task "${task.title}" (${task.persona}) failed ${when(last.endedAt)}${last.summary ? `: ${oneLine(last.summary)}` : "."}`);
    }
  }
  for (const plan of project.plans) {
    if (plan.status === "draft") needs.push(`Plan "${plan.title}" is a draft awaiting the operator's approval.`);
  }

  if (board) {
    for (const step of board.steps) {
      if (step.project !== project.slug) continue;
      if (step.doneAt) {
        if (after(step.doneAt, since)) done.push(`Board step ${step.code} "${step.title}" done ${when(step.doneAt)}${step.doneBy === "merged" ? " (its pull request merged)" : ""}.${links(step.prs)}`);
      } else if (step.kind === "you") {
        needs.push(`Board step ${step.code} "${step.title}" is the operator's to do${step.minutes ? ` (about ${step.minutes} minutes)` : ""}.`);
      }
    }
    if (board.killed) stuck.push("The loop's OFF switch is set, so no work launches.");
  }

  if (approvals) { needs.push(...approvals.needs); stuck.push(...approvals.stuck); }
  return { needs, done, stuck };
}

const listed = (heading: string, items: string[]) => [heading, ...(items.length ? items.map((i) => `- ${i}`) : ["- none"])];
const windowWords = (now: Date, since: Date, timeZone: string | undefined, board: Board | null) =>
  `now ${spoken(now.toISOString(), timeZone, false)}, window since ${spoken(since.toISOString(), timeZone, true)}. Times are already in the operator's time zone${timeZone ? ` (${timeZone})` : " (this host's)"}; use them as written.${board ? "" : " The Focus Board couldn't be read."}`;

/** The snapshot as plain lines, one list per heading; an empty list says "none". */
export function tldrSnapshot(input: TldrInput): string[] {
  const { kind = "tldr", project, board, since, now, timeZone } = input;
  const { needs, done, stuck } = tldrLists(input);
  return [
    `${kind === "recap" ? "Recap" : "TLDR"} snapshot for "${project.title}", ${windowWords(now, since, timeZone, board)}`,
    ...listed("Waiting on the operator:", needs),
    ...listed("Finished in the window:", done),
    ...listed("Failed or stuck:", stuck)
  ];
}

export interface PortfolioRecapInput {
  /** Every Project read, each with its own Plan approval lines. */
  projects: { project: LoopProject; approvals?: { needs: string[]; stuck: string[] } }[];
  /** Every Project's cards; each Project's own are picked out. */
  cards: DecisionCard[];
  board: Board | null;
  since: Date;
  now: Date;
  timeZone?: string;
  /** Projects that couldn't be read, by title or slug: the recap says so rather than leaving them out silently. */
  unread?: string[];
}

/**
 * The recap snapshot over every Project ("Catch me up" by default): the same
 * three lists as one Project's, each item led by its Project's name, so what
 * needs the operator anywhere comes first, then what finished, then what is
 * stuck. The same facts as tldrSnapshot, never a second summary of them.
 */
export function portfolioRecapSnapshot({ projects, cards, board, since, now, timeZone, unread = [] }: PortfolioRecapInput): string[] {
  const all: TldrLists = { needs: [], done: [], stuck: [] };
  for (const { project, approvals } of projects) {
    const lists = tldrLists({ kind: "recap", project, cards: cards.filter((c) => c.project === project.slug), board, since, now, timeZone, approvals });
    for (const key of ["needs", "done", "stuck"] as const) all[key].push(...lists[key].map((item) => `${project.title}: ${item}`));
  }
  if (board?.killed) all.stuck.push("The loop's OFF switch is set, so no work launches in any project.");
  all.stuck = all.stuck.filter((item) => !item.endsWith(": The loop's OFF switch is set, so no work launches."));
  for (const name of unread) all.stuck.push(`${name}: this Project's records couldn't be read, so the recap leaves it out.`);
  const names = projects.map(({ project }) => project.title);
  return [
    `Recap snapshot for all ${names.length} of the operator's projects (${names.join(", ") || "none"}), ${windowWords(now, since, timeZone, board)} Say it covers all their projects.`,
    ...listed("Waiting on the operator:", all.needs),
    ...listed("Finished in the window:", all.done),
    ...listed("Failed or stuck:", all.stuck)
  ];
}

/** A time as a voice reads it, in the operator's zone: "Thu 9:18 PM". */
export function spoken(iso: string, timeZone?: string, withDate = false): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  const fmt = (zone?: string) =>
    new Intl.DateTimeFormat("en-US", { weekday: "short", ...(withDate ? { month: "short", day: "numeric" } : {}), hour: "numeric", minute: "2-digit", ...(zone ? { timeZone: zone } : {}) }).format(d);
  try {
    return fmt(timeZone);
  } catch {
    return fmt(); // an unknown zone name: the host's zone rather than a failed reply
  }
}

function oneLine(text: string, max = 240): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
