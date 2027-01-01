/**
 * Threads: every message in a Project's room lives in one thread, keyed by
 * what it is about (a card, a task, a Focus Board step or a topic). New
 * messages carry `about`; older ones are placed at draw time only, never
 * written back. The operator's own marks (topics, seen, cleared, moves) are
 * kept per operator in threads.jsonl, so a seen mark made on the phone is seen
 * on the big screen too.
 */
import { generatedCode, withoutCode } from "../design/titles.ts";
import { OperatorError, isOpenCard, type About, type BoardStep, type ConversationMessage, type DecisionCard, type LoopTask, type PersonaId } from "./operator.ts";

/** card:<id>, task:<id>, step:<CODE> or topic:<id>. */
export type ThreadKey = string;

/** The thread for messages that name nothing and answer nothing. */
export const GENERAL_TOPIC = "general";
export const GENERAL_KEY: ThreadKey = `topic:${GENERAL_TOPIC}`;
/** A reply this soon after the operator's message joins that message's thread. */
export const REPLY_WINDOW_MS = 5 * 60_000;
export const THREADS_PAGE = 20;
export const THREADS_PAGE_MAX = 100;

const KEY = /^(card|task|step|topic):([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})$/;

export function threadKey(about: About): ThreadKey {
  switch (about.kind) {
    case "card":
      return `card:${about.id}`;
    case "task":
      return `task:${about.id}`;
    case "step":
      return `step:${about.code.toUpperCase()}`;
    case "topic":
      return `topic:${about.id}`;
  }
}

/** The About a key names, or null when it isn't a thread key. */
export function parseThreadKey(key: string): About | null {
  const m = KEY.exec(key);
  if (!m) return null;
  const [, kind, id] = m;
  if (kind === "step") return { kind: "step", code: id.toUpperCase() };
  return { kind: kind as "card" | "task" | "topic", id };
}

export function checkThreadKey(key: string): ThreadKey {
  const about = parseThreadKey(key);
  if (!about) throw new OperatorError("invalid", "A thread is card:<id>, task:<id>, step:<code> or topic:<id>.");
  return threadKey(about);
}

const prUrl = (url: string) => url.trim().replace(/\/+$/, "").replace(/\/(files|commits|checks)$/, "").toLowerCase();
const PR = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/;

/** The task that opened a pull request (its pending merges or an attempt's links): a PR's thread is its task's. */
export function taskOfPr(tasks: LoopTask[], url: string): string | null {
  const want = prUrl(url);
  if (!PR.test(want)) return null;
  for (let i = tasks.length - 1; i >= 0; i -= 1) {
    const t = tasks[i];
    const links = [...(t.pendingMerges ?? []), ...t.attempts.flatMap((a) => a.links)];
    if (links.some((l) => prUrl(l) === want)) return t.id;
  }
  return null;
}

/** What a message itself names: its `about`, an "Ask about this" part, a card, a task, or a PR of a task. */
export function ownAbout(message: ConversationMessage, tasks: LoopTask[] = []): About | null {
  if (message.about) return message.about;
  for (const part of message.parts) if (part.kind === "about") return part.about;
  for (const part of message.parts) if (part.kind === "card") return { kind: "card", id: part.cardId };
  for (const part of message.parts) if (part.kind === "ref" && part.ref.kind === "task") return { kind: "task", id: part.ref.id };
  for (const part of message.parts) {
    if (part.kind !== "link") continue;
    const task = taskOfPr(tasks, part.url);
    if (task) return { kind: "task", id: task };
  }
  return null;
}

/**
 * Where a message about something lives: a card that only tells (a result:
 * "Ready to merge", "Done", a retried task's newer result) lives in its
 * task's thread, so a piece of work is one thread however many results it
 * raises. A question keeps its own thread, so two questions on one task are
 * two rows the operator can answer one tap each.
 */
export function homeOf(about: About | null, ctx: { tasks?: LoopTask[]; cards?: DecisionCard[] }): About | null {
  if (about?.kind !== "card") return about;
  const card = ctx.cards?.find((c) => c.id === about.id);
  const taskId = card && card.options.length === 0 ? card.taskId : null;
  return taskId && (!ctx.tasks || ctx.tasks.some((t) => t.id === taskId)) ? { kind: "task", id: taskId } : about;
}

/** A result card (done, nothing to answer): it tells, it doesn't ask. */
export const isResultCard = (card: DecisionCard | undefined) => !!card && card.options.length === 0 && card.kind === "done";

/** A message that only carries a result card: the thread's state says it, so it is never counted as unread. */
function quiet(m: ConversationMessage, cards: DecisionCard[]): boolean {
  const shown = m.parts.filter((p) => p.kind !== "about");
  return shown.length > 0 && shown.every((p) => p.kind === "card" && isResultCard(cards.find((c) => c.id === p.cardId)));
}

/** Words cards put in front of a title to say what kind of card it is: the row's glyph says that. */
const KIND_PREFIX = /^(Ready to merge|Done|Merged|Failed|Closed without merging):\s*/i;

/**
 * Every message's thread, oldest first. A message the operator moved goes
 * where they put it. One that names nothing (an older Rowan reply or note)
 * joins the thread of the operator's message it answers, when that came
 * within REPLY_WINDOW_MS before it; anything else is General.
 */
export function threadsOf(messages: ConversationMessage[], ctx: { tasks?: LoopTask[]; cards?: DecisionCard[]; moves?: Map<string, ThreadKey> } = {}): Map<string, ThreadKey> {
  const out = new Map<string, ThreadKey>();
  let asked: { at: number; key: ThreadKey } | null = null;
  for (const m of [...messages].sort((a, b) => a.at.localeCompare(b.at))) {
    const own = homeOf(ownAbout(m, ctx.tasks), ctx);
    let key = own ? threadKey(own) : null;
    if (!key && m.from.kind !== "operator" && asked && Date.parse(m.at) - asked.at <= REPLY_WINDOW_MS) key = asked.key;
    key = ctx.moves?.get(m.id) ?? key ?? GENERAL_KEY;
    out.set(m.id, key);
    if (m.from.kind === "operator") asked = { at: Date.parse(m.at), key };
  }
  return out;
}

/* ---------- The operator's marks (threads.jsonl) ---------- */

export type ThreadEvent =
  /** A thread the operator started on a subject of their own. */
  | { kind: "topic"; at: string; project: string; key: ThreadKey; title: string }
  /** Seen up to `upTo` (the newest message's time then). */
  | { kind: "seen"; at: string; project: string; key: ThreadKey; upTo: string }
  /** Seen taken back: the thread is unread again. */
  | { kind: "unseen"; at: string; project: string; key: ThreadKey }
  /** Put away: off the list until something new happens in it. */
  | { kind: "cleared"; at: string; project: string; key: ThreadKey; upTo: string }
  /** A message the operator put in another thread. */
  | { kind: "move"; at: string; project: string; messageId: string; to: ThreadKey };

export interface ThreadMarks {
  topics: Map<ThreadKey, { title: string; at: string }>;
  seen: Map<ThreadKey, string>;
  cleared: Map<ThreadKey, string>;
  moves: Map<string, ThreadKey>;
}

/** One of the operator's moves, as the router reads it: which message went where. */
export interface ThreadCorrection {
  at: string;
  messageId: string;
  to: ThreadKey;
}

/**
 * How the room filed an operator's message sent with no thread named
 * (server/threadRoute.ts). Sure: filed, shown with its mark. Unsure: filed
 * where it fits best, with one question (up to ROUTE_CHOICES threads, plus New).
 */
export interface MessageRoute {
  sure: boolean;
  /** plain: the words named it; reply: it answers the question just asked; follow-up: the latest exchange; model: the classifier; new: nothing fitted; none: no way to tell (no classifier). */
  by: "plain" | "reply" | "follow-up" | "model" | "new" | "none";
  /** Unsure: the threads to ask between, best first. */
  choices?: { key: ThreadKey; title: string }[];
  /** The coordinator must wait for the operator to identify the thread before taking action. */
  question?: string;
}

export const ROUTE_CHOICES = 3;
/** A new topic thread's title is this many words or fewer. */
export const TOPIC_TITLE_WORDS = 5;

/** A short title for a new topic thread: its first words, TOPIC_TITLE_WORDS or fewer, filler left out. */
export function topicTitle(text: string, max = TOPIC_TITLE_WORDS): string {
  const FILLER = new Set(["a", "an", "the", "please", "can", "could", "you", "we", "i", "let's", "lets", "so", "and", "um", "uh", "hey", "ok", "okay", "rowan", "new", "thread", "topic", "about", "start", "open", "make", "for", "on", "in", "of", "to"]);
  const all = text.replace(/https?:\/\/\S+/g, " ").replace(/[^\p{L}\p{N}' -]+/gu, " ").split(/\s+/).filter(Boolean);
  const kept = all.filter((w) => !FILLER.has(w.toLowerCase())).slice(0, Math.max(1, max));
  const words = (kept.length ? kept : all.slice(0, max)).join(" ");
  return words ? words[0].toUpperCase() + words.slice(1) : "New topic";
}

/** One Project's marks, folded from the ledger in order. */
export function foldMarks(events: ThreadEvent[], project: string): ThreadMarks {
  const marks: ThreadMarks = { topics: new Map(), seen: new Map(), cleared: new Map(), moves: new Map() };
  for (const e of events) {
    if (e.project !== project) continue;
    if (e.kind === "topic") marks.topics.set(e.key, { title: e.title, at: e.at });
    else if (e.kind === "seen") marks.seen.set(e.key, e.upTo);
    else if (e.kind === "unseen") {
      marks.seen.delete(e.key);
      marks.cleared.delete(e.key);
    } else if (e.kind === "cleared") marks.cleared.set(e.key, e.upTo);
    else if (e.kind === "move") marks.moves.set(e.messageId, e.to);
  }
  return marks;
}

/** Ledger lines that aren't a known event are skipped, so a torn or newer line never breaks the room. */
export function isThreadEvent(value: unknown): value is ThreadEvent {
  const e = value as Record<string, unknown> | null;
  if (!e || typeof e !== "object" || typeof e.at !== "string" || typeof e.project !== "string") return false;
  if (e.kind === "move") return typeof e.messageId === "string" && typeof e.to === "string";
  if (typeof e.key !== "string") return false;
  if (e.kind === "topic") return typeof e.title === "string";
  if (e.kind === "seen" || e.kind === "cleared") return typeof e.upTo === "string";
  return e.kind === "unseen";
}

/* ---------- The list ---------- */

export interface ThreadSummary {
  key: ThreadKey;
  about: About;
  title: string;
  /** An open card waits in it, or something arrived since the operator last saw it. */
  needsYou: boolean;
  /** The open card that waits, if any. */
  openCardId: string | null;
  /** Messages from others since the operator's seen mark. */
  unseen: number;
  messages: number;
  lastAt: string | null;
  lastMessageId: string | null;
  /** The newest message's words, short. */
  preview: string;
  /** The operator put it away and nothing new has happened since. */
  cleared: boolean;
  /** Who it is with: the newest crew member who spoke in it, else the task's or step's persona. */
  who: PersonaId | null;
  /** Its subject is finished: the task done or set aside, the card answered, the step done. Topics never are. */
  done: boolean;
  /** Its task waits to start (ready, not run yet). */
  waiting: boolean;
  /** What happened to any worker instruction when this message was moved. */
  workerCorrection?: string;
}

export interface ThreadPage {
  threads: ThreadSummary[];
  /** Pass as `cursor` for the next page; null on the last. */
  next: string | null;
  total: number;
}

export interface ThreadListOptions {
  limit?: number;
  cursor?: string;
  /** Include threads the operator cleared. */
  all?: boolean;
}

export interface ThreadContext {
  messages: ConversationMessage[];
  tasks: LoopTask[];
  cards: DecisionCard[];
  steps?: BoardStep[];
  marks: ThreadMarks;
}

const clip = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function titleOf(about: About, ctx: ThreadContext): string {
  switch (about.kind) {
    case "card":
      return withoutCode(ctx.cards.find((c) => c.id === about.id)?.title.replace(KIND_PREFIX, "").trim() ?? "") || "A card";
    case "task":
      return withoutCode(ctx.tasks.find((t) => t.id === about.id)?.title ?? "") || "A task";
    case "step": {
      const step = ctx.steps?.find((s) => s.code.toUpperCase() === about.code);
      // A generated deploy code never leads a title (design/titles.ts); a hand-written one stays.
      return step ? (generatedCode(step.code) ? withoutCode(step.title) : `${step.code}: ${withoutCode(step.title)}`) : about.code;
    }
    case "topic":
      return ctx.marks.topics.get(threadKey(about))?.title ?? (about.id === GENERAL_TOPIC ? "General" : about.id);
  }
}

function openCardOf(about: About, ctx: ThreadContext): string | null {
  const open = (id: string | null | undefined) => {
    const card = id ? ctx.cards.find((c) => c.id === id) : undefined;
    return card && isOpenCard(card) ? card.id : null;
  };
  if (about.kind === "card") return open(about.id);
  if (about.kind === "task") return open(ctx.tasks.find((t) => t.id === about.id)?.openCardId) ?? ctx.cards.find((c) => c.taskId === about.id && isOpenCard(c))?.id ?? null;
  if (about.kind === "step") return open(ctx.steps?.find((s) => s.code.toUpperCase() === about.code)?.task?.openCardId);
  return null;
}

function words(m: ConversationMessage, cards: DecisionCard[]): string {
  const text = m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : p.kind === "card" ? [cards.find((c) => c.id === p.cardId)?.title ?? "A card"] : [])).join(" ");
  return clip(text.replace(/\s+/g, " ").trim());
}

function stepOf(about: About, ctx: Pick<ThreadContext, "steps">): BoardStep | undefined {
  return about.kind === "step" ? ctx.steps?.find((s) => s.code.toUpperCase() === about.code) : undefined;
}

function taskOf(about: About, ctx: ThreadContext): LoopTask | undefined {
  const id = about.kind === "task" ? about.id : about.kind === "card" ? ctx.cards.find((c) => c.id === about.id)?.taskId : stepOf(about, ctx)?.taskId;
  return id ? ctx.tasks.find((t) => t.id === id) : undefined;
}

/**
 * Who the thread is with: the worker on its task or step (Rowan speaks in
 * most threads, so the worker's insignia is the one that tells them apart),
 * else the newest crew member who spoke in it.
 */
function whoOf(about: About, list: ConversationMessage[], ctx: ThreadContext): PersonaId | null {
  if (about.kind === "task" || about.kind === "step") {
    const worker = taskOf(about, ctx)?.persona ?? stepOf(about, ctx)?.persona;
    if (worker) return worker;
  }
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const from = list[i].from;
    if (from.kind === "persona") return from.persona;
  }
  return taskOf(about, ctx)?.persona ?? stepOf(about, ctx)?.persona ?? null;
}

function doneOf(about: About, openCardId: string | null, ctx: ThreadContext): boolean {
  if (openCardId) return false;
  if (about.kind === "card") {
    const card = ctx.cards.find((c) => c.id === about.id);
    return !!card?.answer || isResultCard(card);
  }
  if (about.kind === "task") {
    const t = taskOf(about, ctx);
    // Done means shipped: a pull request still waiting to merge keeps it going.
    return !!t && (t.withdrawn === true || t.status === "skipped" || (t.status === "done" && (t.pendingMerges ?? []).length === 0));
  }
  if (about.kind === "step") return !!stepOf(about, ctx)?.doneAt;
  return false;
}

const waitingOf = (about: About, openCardId: string | null, ctx: ThreadContext) => !openCardId && about.kind === "task" && taskOf(about, ctx)?.status === "ready";

/** Every thread of one Project, before ordering and paging. */
export function summarizeThreads(ctx: ThreadContext): ThreadSummary[] {
  const keys = threadsOf(ctx.messages, { tasks: ctx.tasks, cards: ctx.cards, moves: ctx.marks.moves });
  const groups = new Map<ThreadKey, ConversationMessage[]>();
  for (const m of [...ctx.messages].sort((a, b) => a.at.localeCompare(b.at))) {
    const key = keys.get(m.id)!;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  // A topic the operator started is a thread before anything is said in it.
  for (const key of ctx.marks.topics.keys()) if (!groups.has(key)) groups.set(key, []);
  return [...groups].map(([key, list]): ThreadSummary => {
    const about = parseThreadKey(key)!;
    const last = list.at(-1) ?? null;
    const seenUpTo = ctx.marks.seen.get(key);
    const unseen = list.filter((m) => m.from.kind !== "operator" && !quiet(m, ctx.cards) && (!seenUpTo || m.at > seenUpTo)).length;
    const openCardId = openCardOf(about, ctx);
    const clearedUpTo = ctx.marks.cleared.get(key);
    return {
      key,
      about,
      title: titleOf(about, ctx),
      needsYou: !!openCardId || unseen > 0,
      openCardId,
      unseen,
      messages: list.length,
      lastAt: last?.at ?? ctx.marks.topics.get(key)?.at ?? null,
      lastMessageId: last?.id ?? null,
      preview: last ? words(last, ctx.cards) : "",
      cleared: !!clearedUpTo && !openCardId && (!last || last.at <= clearedUpTo),
      who: whoOf(about, list, ctx),
      done: doneOf(about, openCardId, ctx),
      waiting: waitingOf(about, openCardId, ctx)
    };
  });
}

/** Needs-you first, then the most recent activity; one page. */
export function listThreads(ctx: ThreadContext, opts: ThreadListOptions = {}): ThreadPage {
  const limit = Math.min(Math.max(opts.limit ?? THREADS_PAGE, 1), THREADS_PAGE_MAX);
  const start = opts.cursor ? Number(opts.cursor) : 0;
  if (!Number.isInteger(start) || start < 0) throw new OperatorError("invalid", "cursor is invalid");
  const all = summarizeThreads(ctx)
    .filter((t) => opts.all || !t.cleared)
    .sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.key.localeCompare(b.key));
  const threads = all.slice(start, start + limit);
  return { threads, next: start + limit < all.length ? String(start + limit) : null, total: all.length };
}

/** Marks with nothing in them, for a host that keeps no ledger. */
export function noMarks(): ThreadMarks {
  return { topics: new Map(), seen: new Map(), cleared: new Map(), moves: new Map() };
}

/**
 * Every message with its thread's key and title (GET conversation), so no
 * client works threads out for itself. Placed over the whole conversation,
 * before about, before or limit narrow it.
 */
export function withThreads(messages: ConversationMessage[], ctx: Omit<ThreadContext, "messages">): ConversationMessage[] {
  const keys = threadsOf(messages, { tasks: ctx.tasks, cards: ctx.cards, moves: ctx.marks.moves });
  const titles = new Map<ThreadKey, string>();
  return messages.map((m) => {
    const key = keys.get(m.id) ?? GENERAL_KEY;
    let title = titles.get(key);
    if (title === undefined) titles.set(key, (title = titleOf(parseThreadKey(key)!, { ...ctx, messages })));
    return { ...m, thread: { key, title } };
  });
}

/** One thread's messages, oldest first. */
export function messagesIn(key: ThreadKey, messages: ConversationMessage[], ctx: { tasks?: LoopTask[]; cards?: DecisionCard[]; moves?: Map<string, ThreadKey> }): ConversationMessage[] {
  const keys = threadsOf(messages, ctx);
  return messages.filter((m) => keys.get(m.id) === key);
}

/** What POST /projects/:slug/threads takes: a new topic, or a message moved into a thread. */
export type ThreadInput = { title: string } | { messageId: string; to: ThreadKey };

export function checkThreadInput(body: unknown): ThreadInput {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.messageId === "string" || b.to !== undefined) {
    if (typeof b.messageId !== "string" || !b.messageId || b.messageId.length > 200) throw new OperatorError("invalid", "messageId is required");
    if (typeof b.to !== "string") throw new OperatorError("invalid", "to must be a thread");
    return { messageId: b.messageId, to: checkThreadKey(b.to) };
  }
  if (typeof b.title !== "string" || !b.title.trim() || b.title.length > 120) throw new OperatorError("invalid", "title must be 1 to 120 characters");
  return { title: b.title.trim() };
}

/** A topic's id from its title, unique among the ones already there. */
export function topicId(title: string, taken: (key: ThreadKey) => boolean): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "topic";
  let id = base === GENERAL_TOPIC ? `${base}-2` : base;
  for (let n = 2; taken(`topic:${id}`); n += 1) id = `${base}-${n}`;
  return id;
}

/**
 * The four thread verbs over a ledger, written once for every source (the
 * loop host's threads.jsonl and the fixtures' memory). The source supplies
 * how to read the Project's records and how to append one event.
 */
export function threadVerbs(deps: {
  read(slug: string): Promise<Omit<ThreadContext, "marks">>;
  events(): ThreadEvent[];
  append(event: ThreadEvent): void;
  now(): string;
  correctWorker?(slug: string, instruction: NonNullable<ConversationMessage["workerInstruction"]>): string;
}) {
  const ctxOf = async (slug: string): Promise<ThreadContext> => ({ ...(await deps.read(slug)), marks: foldMarks(deps.events(), slug) });
  const one = async (slug: string, key: ThreadKey): Promise<ThreadSummary> => {
    const ctx = await ctxOf(slug);
    const found = summarizeThreads(ctx).find((t) => t.key === key);
    if (found) return found;
    const about = parseThreadKey(key)!;
    const openCardId = openCardOf(about, ctx);
    return {
      key,
      about,
      title: titleOf(about, ctx),
      needsYou: !!openCardId,
      openCardId,
      unseen: 0,
      messages: 0,
      lastAt: null,
      lastMessageId: null,
      preview: "",
      cleared: false,
      who: whoOf(about, [], ctx),
      done: doneOf(about, openCardId, ctx),
      waiting: waitingOf(about, openCardId, ctx)
    };
  };
  return {
    threads: async (slug: string, opts?: ThreadListOptions) => listThreads(await ctxOf(slug), opts),
    threadCorrections: async (slug: string, limit = 10): Promise<ThreadCorrection[]> =>
      deps
        .events()
        .flatMap((e) => (e.kind === "move" && e.project === slug ? [{ at: e.at, messageId: e.messageId, to: e.to }] : []))
        .slice(-Math.max(1, limit)),
    markThreadSeen: async (slug: string, rawKey: string, input: { upTo?: string; clear?: boolean } = {}) => {
      const key = checkThreadKey(rawKey);
      const ctx = await ctxOf(slug);
      const list = messagesIn(key, ctx.messages, { tasks: ctx.tasks, cards: ctx.cards, moves: ctx.marks.moves });
      let upTo = list.at(-1)?.at ?? deps.now();
      if (input.upTo) {
        const m = list.find((x) => x.id === input.upTo);
        if (!m) throw new OperatorError("not_found", "That message isn't in this thread.");
        upTo = m.at;
      }
      deps.append({ kind: "seen", at: deps.now(), project: slug, key, upTo });
      if (input.clear) deps.append({ kind: "cleared", at: deps.now(), project: slug, key, upTo });
      return one(slug, key);
    },
    unmarkThreadSeen: async (slug: string, rawKey: string) => {
      const key = checkThreadKey(rawKey);
      await deps.read(slug);
      deps.append({ kind: "unseen", at: deps.now(), project: slug, key });
      return one(slug, key);
    },
    addThread: async (slug: string, input: ThreadInput) => {
      const ctx = await ctxOf(slug);
      if ("messageId" in input) {
        const message = ctx.messages.find((m) => m.id === input.messageId);
        if (!message) throw new OperatorError("not_found", "No such message in this Project.");
        const from = threadsOf(ctx.messages, { tasks: ctx.tasks, cards: ctx.cards, moves: ctx.marks.moves }).get(input.messageId);
        const instructions = ctx.messages.flatMap((m) => m.workerInstruction?.messageId === input.messageId ? [m.workerInstruction] : []);
        const corrections = from === input.to || ctx.marks.moves.has(input.messageId) ? [] : instructions.map((instruction) => deps.correctWorker?.(slug, instruction)).filter(Boolean);
        deps.append({ kind: "move", at: deps.now(), project: slug, messageId: input.messageId, to: input.to });
        return { ...await one(slug, input.to), ...(corrections.length ? { workerCorrection: corrections.join(" ") } : {}) };
      }
      const taken = new Set([...ctx.marks.topics.keys(), ...threadsOf(ctx.messages, { tasks: ctx.tasks, cards: ctx.cards, moves: ctx.marks.moves }).values()]);
      const key = `topic:${topicId(input.title, (k) => taken.has(k))}`;
      deps.append({ kind: "topic", at: deps.now(), project: slug, key, title: input.title });
      return one(slug, key);
    }
  };
}
