/**
 * A week of real use of the one conversation (docs/design/one-conversation),
 * counted once from Arcadia's own records, seven days after the route proof
 * passed (apps/web/server/routeReplay.ts): how the operator's messages were
 * filed, what started, what ideas did, every handoff with its tokens, and each
 * time the operator had to choose a session or write a handoff themselves.
 *
 * Read-only. It writes no file, raises no card, sends nothing, asks nothing
 * and calls no model. What was never recorded is named in `gaps`, never
 * counted as zero. It reads words only to sort them; the report carries
 * counts, times, ids and record names, never the operator's words.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { listNotes, notesDirOf } from "./notes.js";
import { SessionsReader, type SessionHandoff } from "./sessionsView.js";
import { LoopStore } from "./store.js";
import type { LoopProject, LoopTask } from "./types.js";

const DAY = 86_400_000;
export const WEEK_OF_USE_DAYS = 7;
/** The plan's bar for the operator's real messages (docs/plans, one-conversation done-when). */
export const FILED_RIGHT_BAR = 85;
export const WRONG_BUT_SURE_BAR = 5;

/** Words that mean the operator was managing a session or carrying work over by hand. */
const SESSION_WORDS = /\b(?:hand ?-?offs?|handovers?|hand (?:it|this|that|the work) over|arcadia_handoff|(?:new|fresh|another|other|old|same) session|(?:resume|restart|reopen|continue|open|start|pick) (?:the |that |this |your |a |an |its )?(?:old |same |last |previous )?session|session id|context (?:is |got |ran )?(?:full|out)|out of (?:context|room))\b/i;

export type OperatorStepKind = "resumed-session" | "retried-handoff" | "opened-session" | "wrote-handoff";

/** One time the operator had to manage a session, with the smallest fix Arcadia could make so it needn't. */
export interface OperatorStep {
  at: string;
  project: string;
  kind: OperatorStepKind;
  /** Which record shows it: a task attempt, a session, a message or a worker note (ids only). */
  record: string;
  fix: string;
}

export interface WeekOfUse {
  asOf: string;
  /** From the time the proof passed to seven days later. */
  window: { from: string; to: string };
  messages: {
    /** The operator's messages in the window. */
    operator: number;
    /** Sent about an item the operator named (a card, task or step), so nothing was worked out. */
    named: number;
    /** The rest: Arcadia filed each one or asked. */
    scored: number;
    /** Filed and left where they were. */
    filedRight: number;
    /** Moved by the operator afterwards, to another Project or thread. */
    moved: number;
    /** Arcadia asked where it belonged before anything happened. */
    asked: number;
    /** Moved afterwards though Arcadia had filed it as sure. */
    wrongButSure: number;
    rightPct: number | null;
    wrongButSurePct: number | null;
    /** The plan's bar: at least 85% filed right and under 5% wrong but sure. Null with nothing to score. */
    meetsBar: boolean | null;
  };
  starts: {
    /** Tasks the conversation started in the window. */
    total: number;
    /** Started in a Project the message doesn't belong to, or before an open question about where it belonged was answered. */
    wrongProject: { at: string; project: string; message: string; task: string; why: string }[];
  };
  ideas: {
    /** Messages the coordinator kept as an idea with a Start offer. */
    saved: number;
    /** Ideas the operator started with Start. */
    startedByStart: number;
    /** Ideas whose own turn started work anyway. Should be none. */
    startedWork: { at: string; project: string; message: string; task: string }[];
  };
  handoffs: {
    total: number;
    worker: number;
    conversation: number;
    worked: number;
    failed: number;
    pending: number;
    retried: number;
    byWhy: Record<string, number>;
    /** `saveStep`: the old session was asked to save its place first (a worker at the context line); only then is there a save to count. */
    list: { at: string; project: string; title: string; why: string; outcome: string; retried: boolean; saveStep: boolean; tokens: { save?: number; restart?: number } | null }[];
  };
  failures: {
    /** Handoffs Arcadia stopped, or whose new session never confirmed. */
    handoffs: number;
    /** Worker sessions in the window that ended failed and weren't settled since. */
    workers: number;
  };
  tokens: {
    /** What old sessions spent saving their place. */
    handoffSave: number;
    /** What new sessions read on their first request. */
    handoffRestart: number;
    /** Handoffs with no token count in the agents' logs. */
    handoffsUnmeasured: number;
    /** Every session's tokens in the window, as the Sessions screen counts them. */
    sessions: number;
    sessionsMeasured: number;
    sessionsUnmeasured: number;
  };
  /** Each time the operator had to choose a session or write a handoff. Should be empty. */
  operatorSteps: OperatorStep[];
  /** Plain sentences: what the records can't show. */
  gaps: string[];
}

export interface WeekOfUseOptions {
  stateDir: string;
  /** When the route proof passed. The week starts here. */
  proofPassedAt: Date;
  /** The app's records; `<stateDir>/web` unless given. */
  webDir?: string;
  /** Each Project's conversation, `<slug>.jsonl`; `<stateDir>/conversations` unless given. */
  conversationsDir?: string;
  /** The operator's thread marks; `<stateDir>/operators/operator/threads.jsonl` unless given. */
  threadsFile?: string;
  env?: NodeJS.ProcessEnv;
  clock?: () => Date;
}

/** The parts of a stored message this reads (apps/web/src/contract/operator.ts ConversationMessage). */
interface StoredMessage {
  id: string;
  project: string;
  at: string;
  from: { kind: string };
  parts: ({ kind: string; text?: string; tasks?: string[]; messageId?: string; ref?: { kind: string; id: string } })[];
  about?: { kind: string; id?: string; code?: string };
  route?: { sure: boolean; by?: string };
  projectMove?: { from: { project: string; key: string }; ids: string[] };
}
interface MoveMark { at: string; project: string; messageId: string; to: string }

/** The week's counts. Refuses before the week is over: the report is run once, when it is. */
export function weekOfUse(opts: WeekOfUseOptions): WeekOfUse {
  const now = (opts.clock ?? (() => new Date()))();
  const from = opts.proofPassedAt.getTime();
  if (!Number.isFinite(from)) throw new Error("Give the time the route proof passed.");
  const to = from + WEEK_OF_USE_DAYS * DAY;
  if (now.getTime() < to) throw new Error(`The week isn't over: it ends ${new Date(to).toISOString()}. Run this once after that.`);
  const inWeek = (at: string) => {
    const t = Date.parse(at);
    return t >= from && t < to;
  };
  const webDir = opts.webDir ?? path.join(opts.stateDir, "web");
  const conversationsDir = opts.conversationsDir ?? path.join(opts.stateDir, "conversations");
  const threadsFile = opts.threadsFile ?? path.join(opts.stateDir, "operators", "operator", "threads.jsonl");
  const gaps: string[] = [];

  const store = new LoopStore(opts.stateDir);
  const projects: LoopProject[] = [];
  for (const slug of store.listProjectSlugs()) {
    try {
      const project = store.readProject(slug);
      if (project) projects.push(project);
    } catch {
      gaps.push(`The record of ${slug} can't be read, so its tasks are missing.`);
    }
  }
  const taskHome = new Map<string, { project: string; task: LoopTask }>();
  for (const p of projects) for (const t of p.tasks) taskHome.set(t.id, { project: p.slug, task: t });

  // Messages, filing, starts and ideas.
  const moves = readMoves(threadsFile);
  const messages = { operator: 0, named: 0, scored: 0, filedRight: 0, moved: 0, asked: 0, wrongButSure: 0 };
  const starts: WeekOfUse["starts"] = { total: 0, wrongProject: [] };
  const ideas: WeekOfUse["ideas"] = { saved: 0, startedByStart: 0, startedWork: [] };
  const steps: OperatorStep[] = [];
  const files = existsSync(conversationsDir) ? readdirSync(conversationsDir).filter((name) => name.endsWith(".jsonl")).sort() : [];
  if (files.length === 0) gaps.push("No Project's conversation is recorded here, so no message is counted.");
  for (const name of files) {
    const slug = name.slice(0, -".jsonl".length);
    const log = readMessages(path.join(conversationsDir, name));
    const lastMove = new Map<string, string>();
    for (const m of moves) if (m.project === slug) lastMove.set(m.messageId, m.to);
    for (const [i, m] of log.entries()) {
      if (m.from.kind !== "operator" || !inWeek(m.at)) continue;
      messages.operator++;
      const answers: StoredMessage[] = [];
      for (const next of log.slice(i + 1)) {
        if (next.from.kind === "operator") break;
        answers.push(next);
      }
      // A reply names what its turn started. Older hosts announced a start only as a note pointing at the task (contract/messageMove.ts).
      const named = answers.flatMap((a) => a.parts.flatMap((p) => (p.kind === "started" ? p.tasks ?? [] : [])));
      const pointed = answers.flatMap((a) => a.parts.flatMap((p) => (p.kind === "ref" && p.ref?.kind === "task" ? [p.ref.id] : [])));
      const began = [...new Set(named.length ? named : pointed)];
      const byStart = (id: string) => taskHome.get(id)?.task.conversationIdea?.messageId === m.id;
      const turnStarts = began.filter((id) => !byStart(id));
      const keptIdea = answers.some((a) => a.parts.some((p) => p.kind === "start-idea" && p.messageId === m.id));
      if (keptIdea) {
        ideas.saved++;
        for (const task of turnStarts) ideas.startedWork.push({ at: m.at, project: slug, message: m.id, task });
      }
      starts.total += turnStarts.length;

      const asked = m.route?.sure === false;
      const ownKey = m.about ? keyOf(m.about) : "topic:general";
      const threadMoved = lastMove.has(m.id) && lastMove.get(m.id) !== ownKey;
      const moved = !!m.projectMove || threadMoved;
      for (const task of began) {
        const home = taskHome.get(task)?.project;
        const why = home && home !== slug ? `It started in ${home}, not ${slug}.`
          : asked && !byStart(task) ? "It started while the question of where it belonged was open."
          : null;
        if (why) starts.wrongProject.push({ at: m.at, project: slug, message: m.id, task, why });
      }

      if (m.about && m.about.kind !== "topic" && !m.route && !m.projectMove) messages.named++;
      else {
        messages.scored++;
        if (moved) messages.moved++;
        if (asked) messages.asked++;
        else if (moved) messages.wrongButSure++;
        else messages.filedRight++;
      }
      if (wordsOf(m).some((text) => SESSION_WORDS.test(text))) {
        steps.push({ at: m.at, project: slug, kind: "wrote-handoff", record: `message ${m.id}`, fix: "The operator's message was about a session or handoff. Make sure the topic's session carries over by itself (apps/web/server/coordinator.ts keeps one session per topic), and answer such a message with where the work stands instead of asking them to manage it." });
      }
    }
  }
  // Start is pressed on the idea later, in its own turn: the task itself says which idea it came from.
  for (const p of projects) {
    for (const t of p.tasks) {
      if (!t.conversationIdea || !inWeek(t.createdAt)) continue;
      ideas.startedByStart++;
      starts.total++;
    }
  }
  if (messages.operator > 0) gaps.push("Arcadia's question about which Project a message is for is answered in the browser and never recorded, so a message asked about that way counts as filed; only questions about a thread are counted as asked.");

  // Handoffs, failures and tokens, as the Sessions screen reads them, for this week only.
  const reader = new SessionsReader({ stateDir: opts.stateDir, webDir, env: opts.env, clock: () => new Date(to), budgetMs: Number.POSITIVE_INFINITY, readOnly: true });
  const view = reader.read(168);
  gaps.push(...view.gaps);
  const handoffs = view.handoffs.filter((h) => inWeek(h.at));
  const count = (pick: (h: SessionHandoff) => boolean) => handoffs.filter(pick).length;
  const byWhy: Record<string, number> = {};
  for (const h of handoffs) byWhy[h.why] = (byWhy[h.why] ?? 0) + 1;
  const sessions = view.sessions.filter((s) => Date.parse(s.startedAt) < to);
  const measured = sessions.filter((s) => s.tokens);
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
  if (now.getTime() - to > DAY && sessions.some((s) => s.kind === "conversation" || s.kind === "direct" || s.endedAt === null)) {
    gaps.push("A conversation or session still open at the week's end is counted up to now, not only to the end of the week.");
  }

  // Each time the operator had to choose a session.
  for (const p of projects) {
    for (const t of p.tasks) {
      for (const [i, a] of t.attempts.entries()) {
        if (!inWeek(a.startedAt)) continue;
        const before = t.attempts[i - 1];
        if (a.launchedBy === "operator" && a.resumedFrom) {
          steps.push({ at: a.startedAt, project: p.slug, kind: "resumed-session", record: `task ${t.id}, attempt ${a.id}`, fix: `The operator resumed a stopped session by hand${before?.summary ? ` after: ${clip(before.summary)}` : ""}. Let Arcadia's own recovery (src/loop/recovery.ts) resume this kind of stop itself.` });
        } else if (before && !a.recovery && before.summary?.startsWith("Arcadia stopped the handoff.")) {
          steps.push({ at: a.startedAt, project: p.slug, kind: "retried-handoff", record: `task ${t.id}, attempt ${a.id}`, fix: `A handoff failed and the operator chose to try again. Fix why it stopped (${clip(before.summary.slice("Arcadia stopped the handoff.".length)) || "no reason recorded"}) in src/loop/tick.ts continueAtContextLine, so the next handoff needs no choice.` });
        }
        if (!a.workerId || !/^[A-Za-z0-9_-]+$/.test(a.workerId)) continue;
        for (const note of listNotes(notesDirOf(path.join(opts.stateDir, "runs", a.workerId)))) {
          if (!inWeek(note.at) || !SESSION_WORDS.test(note.text)) continue;
          steps.push({ at: note.at, project: p.slug, kind: "wrote-handoff", record: `task ${t.id}, worker note ${note.id}`, fix: "The operator wrote to a worker about its session or handoff. The save-place note (src/loop/contextWatch.ts) should reach the worker before they need to." });
        }
      }
    }
  }
  for (const s of sessions) {
    if (s.kind !== "direct" || !inWeek(s.startedAt)) continue;
    steps.push({ at: s.startedAt, project: s.project, kind: "opened-session", record: s.id, fix: "The operator opened a coding-agent session by hand. If it carried on Arcadia work, ask for that work in the conversation instead so Arcadia picks the session; if Arcadia's work had stopped, fix why it didn't continue by itself." });
  }
  steps.sort((a, b) => a.at.localeCompare(b.at));

  const pct = (n: number) => (messages.scored ? Math.round((1_000 * n) / messages.scored) / 10 : null);
  return {
    asOf: now.toISOString(),
    window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
    messages: {
      ...messages,
      rightPct: pct(messages.filedRight),
      wrongButSurePct: pct(messages.wrongButSure),
      meetsBar: messages.scored ? messages.filedRight * 100 >= FILED_RIGHT_BAR * messages.scored && messages.wrongButSure * 100 < WRONG_BUT_SURE_BAR * messages.scored : null
    },
    starts,
    ideas,
    handoffs: {
      total: handoffs.length,
      worker: count((h) => h.from.startsWith("worker:")),
      conversation: count((h) => h.from.startsWith("conversation:")),
      worked: count((h) => h.outcome === "worked"),
      failed: count((h) => h.outcome === "failed"),
      pending: count((h) => h.outcome === "pending"),
      retried: count((h) => h.retried),
      byWhy,
      list: handoffs.map((h) => ({ at: h.at, project: h.project, title: h.title, why: h.why, outcome: h.outcome, retried: h.retried, saveStep: h.saveStep, tokens: h.tokens ?? null }))
    },
    failures: { handoffs: count((h) => h.outcome === "failed"), workers: sessions.filter((s) => s.kind === "worker" && s.state === "failed").length },
    tokens: {
      handoffSave: sum(handoffs.map((h) => h.tokens?.save ?? 0)),
      handoffRestart: sum(handoffs.map((h) => h.tokens?.restart ?? 0)),
      handoffsUnmeasured: count((h) => !h.tokens),
      sessions: sum(measured.map((s) => s.tokens!.input + s.tokens!.cached + s.tokens!.output)),
      sessionsMeasured: measured.length,
      sessionsUnmeasured: sessions.length - measured.length
    },
    operatorSteps: steps,
    gaps
  };
}

/** The report in plain lines. */
export function weekOfUseLines(w: WeekOfUse): string[] {
  const m = w.messages;
  const share = (n: number | null) => (n === null ? "none to score" : `${n}%`);
  const h = w.handoffs;
  return [
    `A week of the one conversation, ${w.window.from} to ${w.window.to} (read ${w.asOf}).`,
    `Messages: ${m.operator} from the operator; ${m.named} about an item they named; ${m.scored} filed by Arcadia.`,
    `  Filed right ${m.filedRight} (${share(m.rightPct)}), moved ${m.moved}, asked ${m.asked}, wrong but marked sure ${m.wrongButSure} (${share(m.wrongButSurePct)}).`,
    `  ${m.meetsBar === null ? "No message to hold against the plan's bar." : m.meetsBar ? `Meets the plan's bar: at least ${FILED_RIGHT_BAR}% right, under ${WRONG_BUT_SURE_BAR}% wrong but sure.` : `Misses the plan's bar: at least ${FILED_RIGHT_BAR}% right, under ${WRONG_BUT_SURE_BAR}% wrong but sure.`}`,
    `Starts: ${w.starts.total}; in the wrong Project ${w.starts.wrongProject.length}.`,
    ...w.starts.wrongProject.map((s) => `  ${s.at} ${s.project}, message ${s.message}, task ${s.task}: ${s.why}`),
    `Ideas: ${w.ideas.saved} kept; ${w.ideas.startedByStart} started with Start; ${w.ideas.startedWork.length} started work by themselves.`,
    ...w.ideas.startedWork.map((s) => `  ${s.at} ${s.project}, message ${s.message}, task ${s.task}`),
    `Handoffs: ${h.total} (${h.worker} worker, ${h.conversation} conversation); worked ${h.worked}, failed ${h.failed}, pending ${h.pending}, retried ${h.retried}.`,
    ...(Object.keys(h.byWhy).length ? [`  Why: ${Object.entries(h.byWhy).map(([why, n]) => `${why} ${n}`).join(", ")}.`] : []),
    ...h.list.map((x) => `  ${x.at} ${x.project}, ${x.title}: ${x.why}, ${x.outcome}${x.retried ? " after a retry" : ""}; ${[x.saveStep ? `save ${x.tokens?.save ?? "not measured"}` : null, `restart ${x.tokens?.restart ?? "not measured"}`].filter(Boolean).join(", ")} tokens`),
    `Failures: ${w.failures.handoffs} handoff, ${w.failures.workers} worker session.`,
    `Tokens: handoff saves ${w.tokens.handoffSave}, restarts ${w.tokens.handoffRestart}${w.tokens.handoffsUnmeasured ? ` (${w.tokens.handoffsUnmeasured} handoff not measured)` : ""}; all sessions ${w.tokens.sessions} (${w.tokens.sessionsMeasured} measured, ${w.tokens.sessionsUnmeasured} not).`,
    w.operatorSteps.length === 0 ? "The operator never had to choose a session or write a handoff." : `The operator had to choose a session or write a handoff ${w.operatorSteps.length} time(s):`,
    ...w.operatorSteps.flatMap((s) => [`  ${s.at} ${s.project || "outside any Project"}, ${s.kind}, ${s.record}.`, `    Smallest fix: ${s.fix}`]),
    ...w.gaps.map((gap) => `Gap: ${gap}`)
  ];
}

function readMessages(file: string): StoredMessage[] {
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    if (!line) return [];
    try {
      const m = JSON.parse(line) as StoredMessage;
      return typeof m?.id === "string" && typeof m.at === "string" && typeof m.from?.kind === "string" && Array.isArray(m.parts) ? [m] : [];
    } catch {
      return []; // a torn line
    }
  });
}

function readMoves(file: string): MoveMark[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      const e = JSON.parse(line) as MoveMark & { kind?: string };
      return e?.kind === "move" && typeof e.messageId === "string" && typeof e.to === "string" && typeof e.project === "string" ? [e] : [];
    } catch {
      return [];
    }
  });
}

/** contract/threads.ts threadKey. */
function keyOf(about: NonNullable<StoredMessage["about"]>): string {
  return about.kind === "step" ? `step:${String(about.code ?? "").toUpperCase()}` : `${about.kind}:${about.id ?? ""}`;
}

const wordsOf = (m: StoredMessage): string[] => m.parts.flatMap((p) => (p.kind === "text" && typeof p.text === "string" ? [p.text] : []));

function clip(text: string, max = 140): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length <= max ? t : `${t.slice(0, max).replace(/\s\S*$/, "")}…`;
}
