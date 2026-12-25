/**
 * Files an operator's room message in its thread when they sent it without
 * naming one (room/design.md, "every message lives in its thread").
 *
 * In this order, stopping at the first that settles it:
 *  1. an explicit about (the caller never routes those);
 *  2. plain reading, no model: "new thread", a Focus Board step code, "PR n",
 *     a thread's title in the words, the answer to the question Rowan just
 *     asked, or a follow-up about work started from the room minutes ago;
 *  3. a classifier (ARCADIA_ROUTE_MODEL, default haiku) over ROUTE_CANDIDATES
 *     threads or fewer plus the operator's last ROUTE_CORRECTIONS moves.
 *
 * Sure: filed. Unsure: filed where it fits best, with one question (up to
 * three threads plus New). Nothing fits: a new topic thread titled in five
 * words or fewer. With no classifier (echo mode) the message is never held
 * up: it goes to General with the question. In ask mode (the default until the
 * replay passes; docs/design/room-routing.md) the classifier never files on
 * its own word; ARCADIA_ROUTE_MODE=auto lets it.
 */
import type { About, BoardStep, ConversationMessage, LoopTask, OperatorSource } from "../src/contract/operator.ts";
import { STEP_CODE } from "../src/contract/ask.ts";
import { GENERAL_KEY, GENERAL_TOPIC, REPLY_WINDOW_MS, ROUTE_CHOICES, TOPIC_TITLE_WORDS, parseThreadKey, taskOfPr, threadKey, topicTitle, type MessageRoute, type ThreadCorrection, type ThreadKey, type ThreadSummary } from "../src/contract/threads.ts";

export const ROUTE_CANDIDATES = 12;
export const ROUTE_CORRECTIONS = 10;
/** A follow-up this soon after the room started work goes to that work's thread. */
export const FOLLOW_UP_MS = 10 * 60_000;
/** This many of the last corrections to one thread make a Learned proposal. */
export const REPEATED_CORRECTIONS = 3;

export type RouteMode = "auto" | "ask";

export interface RouteCandidate {
  key: ThreadKey;
  title: string;
  /** The newest words in it, short. */
  preview: string;
}

export interface RouteCorrectionLine {
  words: string;
  to: string;
}

/** A classifier's guess: a candidate key, "new" with a title, or nothing. Keys not among the candidates are ignored. */
export interface ThreadGuess {
  key: string | null;
  sure: boolean;
  title?: string;
  maybe?: string[];
}

export type ThreadClassifier = (input: { text: string; candidates: RouteCandidate[]; corrections: RouteCorrectionLine[] }) => Promise<ThreadGuess | null>;

export interface RoutedMessage {
  about: About;
  route: MessageRoute;
  /** A new topic thread to start first (its title); `about` is then filled in by the caller. */
  newTopic?: string;
  /** The running task the message follows up on: Rowan passes it to the worker. */
  relay?: { taskId: string; title: string };
}

export interface ThreadRouter {
  route(slug: string, text: string): Promise<RoutedMessage>;
  /** A Learned note to propose when the operator keeps moving messages to one thread; null otherwise. */
  proposal(slug: string): Promise<string | null>;
}

const NEW_THREAD = /\b(?:new|separate|another|its own) (?:thread|topic)\b/i;
const PR_NUMBER = /\b(?:PR|pull request)\s*#?\s*(\d{1,6})\b/gi;
/** Words that point back at something just said ("make it bigger", "that too"). */
const POINTS_BACK = /\b(?:it|its|it's|that|this|these|those|them|also|too|instead|again|as well|one more|bigger|smaller|larger|more|less)\b/i;

const norm = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const wordsOf = (m: ConversationMessage) => m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ").replace(/\s+/g, " ").trim();
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const finished = (t: LoopTask) => t.withdrawn === true || t.status === "done" || t.status === "skipped" || t.status === "failed";

/** What plain reading needs to know about one Project, read once per message. */
export interface RouteContext {
  now: number;
  messages: ConversationMessage[];
  threads: ThreadSummary[];
  tasks: LoopTask[];
  steps: BoardStep[];
}

/** Plain reading (step 2): a sure route, or null to ask the classifier. */
export function readThreadPlainly(text: string, ctx: RouteContext): RoutedMessage | null {
  const sure = (about: About, by: MessageRoute["by"] = "plain"): RoutedMessage => ({ about, route: { sure: true, by } });
  if (NEW_THREAD.test(text)) return { about: { kind: "topic", id: GENERAL_TOPIC }, route: { sure: true, by: "new" }, newTopic: topicTitle(text.replace(NEW_THREAD, " ")) };

  const codes = [...new Set([...text.matchAll(STEP_CODE)].map((m) => m[1].toUpperCase()))];
  const steps = codes.map((c) => ctx.steps.find((s) => s.code.toUpperCase() === c)).filter((s): s is BoardStep => !!s);
  if (steps.length === 1) return sure({ kind: "step", code: steps[0].code.toUpperCase() });

  const prs = [...new Set([...text.matchAll(PR_NUMBER)].map((m) => m[1]))];
  const urls = [...text.matchAll(/https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/\d+/g)].map((m) => m[0]);
  const prTasks = new Set<string>();
  for (const url of urls) {
    const t = taskOfPr(ctx.tasks, url);
    if (t) prTasks.add(t);
  }
  for (const n of prs) {
    for (const t of ctx.tasks) if ([...(t.pendingMerges ?? []), ...t.attempts.flatMap((a) => a.links)].some((l) => new RegExp(`/pull/${n}/?$`).test(l.trim()))) prTasks.add(t.id);
  }
  if (prTasks.size === 1) return sure({ kind: "task", id: [...prTasks][0] });

  // A thread's own title in the words (long enough not to be a common word).
  const said = norm(text);
  const titled = ctx.threads.filter((t) => t.key !== GENERAL_KEY && norm(t.title).trim().length >= 8 && said.includes(norm(t.title)));
  if (titled.length === 1) return sure(titled[0].about);

  // The answer to the question Rowan just asked: the newest message, a question, minutes ago.
  const last = ctx.messages.at(-1);
  if (last && last.from.kind === "persona" && /\?\s*$/.test(wordsOf(last)) && ctx.now - Date.parse(last.at) <= REPLY_WINDOW_MS) {
    const key = last.thread?.key ?? (last.about ? threadKey(last.about) : GENERAL_KEY);
    const about = parseThreadKey(key);
    if (about) return sure(about, "reply");
  }

  const follow = followUpTask(text, ctx);
  if (follow) return { about: { kind: "task", id: follow.id }, route: { sure: true, by: "follow-up" }, relay: { taskId: follow.id, title: follow.title } };
  return null;
}

/**
 * Work the room started in the last FOLLOW_UP_MS, still going, when the
 * words point back at it ("make it bigger"): the newest such task. None when
 * one turn started several at once: which one is the classifier's to weigh,
 * or the operator's to say.
 */
export function followUpTask(text: string, ctx: Pick<RouteContext, "now" | "tasks" | "messages">): LoopTask | null {
  if (!POINTS_BACK.test(text)) return null;
  const startedAt = (t: LoopTask): number => {
    // The note the start verb wrote in the task's thread, else the task's own time.
    const note = ctx.messages.find((m) => m.about?.kind === "task" && m.about.id === t.id && m.from.kind === "system" && /^Started “/.test(wordsOf(m)));
    return Date.parse(note?.at ?? t.createdAt ?? t.attempts[0]?.startedAt ?? "");
  };
  const fresh = ctx.tasks
    .filter((t) => !finished(t) && (t.ask !== undefined || ctx.messages.some((m) => m.about?.kind === "task" && m.about.id === t.id)))
    .map((t) => ({ t, at: startedAt(t) }))
    .filter(({ at }) => Number.isFinite(at) && ctx.now - at >= 0 && ctx.now - at <= FOLLOW_UP_MS)
    .sort((a, b) => b.at - a.at);
  // Several started by one turn (a fan-out): "make it bigger" could mean any of them, so the words don't settle it.
  if (fresh.length > 1 && fresh[0].at - fresh[1].at <= SAME_TURN_MS) return null;
  return fresh[0]?.t ?? null;
}

/** Tasks started this close together came from one turn. */
const SAME_TURN_MS = 2 * 60_000;

/** The threads a classifier picks from: General, the follow-up's task, then the list's order (needs-you, then recent), ROUTE_CANDIDATES or fewer. */
export function routeCandidates(ctx: RouteContext): RouteCandidate[] {
  const out: RouteCandidate[] = [];
  const add = (key: ThreadKey, title: string, preview = "") => {
    if (out.length < ROUTE_CANDIDATES && !out.some((c) => c.key === key)) out.push({ key, title, preview: clip(preview, 100) });
  };
  for (const t of ctx.threads.filter((x) => !x.done || x.key === GENERAL_KEY)) add(t.key, t.title, t.preview);
  for (const t of ctx.tasks.filter((x) => !finished(x))) add(`task:${t.id}`, t.title);
  if (!out.some((c) => c.key === GENERAL_KEY)) {
    if (out.length >= ROUTE_CANDIDATES) out.pop();
    out.push({ key: GENERAL_KEY, title: "General", preview: "" });
  }
  return out;
}

/** The operator's last moves, in words the classifier can learn from. */
export function correctionLines(corrections: ThreadCorrection[], messages: ConversationMessage[], threads: ThreadSummary[]): RouteCorrectionLine[] {
  const titleOf = (key: ThreadKey) => threads.find((t) => t.key === key)?.title ?? key;
  return corrections.slice(-ROUTE_CORRECTIONS).flatMap((c) => {
    const m = messages.find((x) => x.id === c.messageId);
    const words = m ? wordsOf(m) : "";
    return words ? [{ words: clip(words, 160), to: titleOf(c.to) }] : [];
  });
}

/** Up to ROUTE_CHOICES threads to ask between: the guesses, then the candidates in order. */
export function choicesFor(prefer: (string | null | undefined)[], candidates: RouteCandidate[]): { key: ThreadKey; title: string }[] {
  const out: { key: ThreadKey; title: string }[] = [];
  for (const key of [...prefer, ...candidates.map((c) => c.key)]) {
    const c = key ? candidates.find((x) => x.key === key) : undefined;
    if (c && out.length < ROUTE_CHOICES && !out.some((x) => x.key === c.key)) out.push({ key: c.key, title: c.title });
  }
  return out;
}

export function createThreadRouter(opts: { source: OperatorSource; classify?: ThreadClassifier; mode?: RouteMode; now?: () => Date }): ThreadRouter {
  const now = opts.now ?? (() => new Date());
  const read = async (slug: string): Promise<RouteContext> => {
    const [messages, page, project, board] = await Promise.all([
      opts.source.conversation(slug),
      opts.source.threads ? opts.source.threads(slug, { limit: 100 }).catch(() => null) : Promise.resolve(null),
      opts.source.project(slug),
      opts.source.board().catch(() => null)
    ]);
    return { now: now().getTime(), messages, threads: page?.threads ?? [], tasks: project.tasks, steps: (board?.steps ?? []).filter((s) => s.project === slug) };
  };
  const corrections = async (slug: string) => (opts.source.threadCorrections ? await opts.source.threadCorrections(slug, ROUTE_CORRECTIONS).catch(() => []) : []);

  return {
    async route(slug, text) {
      const ctx = await read(slug);
      const plain = readThreadPlainly(text, ctx);
      if (plain) return plain;

      const candidates = routeCandidates(ctx);
      const general = (by: MessageRoute["by"], prefer: (string | null | undefined)[] = []): RoutedMessage => ({
        about: { kind: "topic", id: GENERAL_TOPIC },
        route: { sure: false, by, choices: choicesFor(prefer, candidates) }
      });
      // Echo mode, or no model on this host: never held up, never guessed.
      if (!opts.classify) return general("none");
      const lines = correctionLines(await corrections(slug), ctx.messages, ctx.threads);
      const guess = await opts.classify({ text, candidates, corrections: lines }).catch(() => null);
      if (!guess) return general("none");
      const trusted = guess.sure && opts.mode !== "ask";
      if (guess.key === "new") {
        const title = topicTitle(guess.title?.trim() || text, TOPIC_TITLE_WORDS);
        return { about: { kind: "topic", id: GENERAL_TOPIC }, newTopic: title, route: { sure: trusted, by: "new", ...(trusted ? {} : { choices: choicesFor(guess.maybe ?? [], candidates) }) } };
      }
      const picked = guess.key ? candidates.find((c) => c.key === guess.key) : undefined;
      const about = picked ? parseThreadKey(picked.key) : null;
      if (!about) return general("model", guess.maybe);
      if (trusted) return { about, route: { sure: true, by: "model" } };
      return { about, route: { sure: false, by: "model", choices: choicesFor([picked!.key, ...(guess.maybe ?? [])], candidates) } };
    },

    async proposal(slug) {
      const recent = (await corrections(slug)).slice(-ROUTE_CORRECTIONS);
      const counts = new Map<ThreadKey, number>();
      for (const c of recent) counts.set(c.to, (counts.get(c.to) ?? 0) + 1);
      const [key, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
      if (!key || n < REPEATED_CORRECTIONS) return null;
      const page = opts.source.threads ? await opts.source.threads(slug, { limit: 100, all: true }).catch(() => null) : null;
      const title = page?.threads.find((t) => t.key === key)?.title ?? key;
      return `When I don't name a thread in the room, check whether my message belongs in “${title}”: I moved ${n} of my last ${recent.length} messages there.`;
    }
  };
}

/** Parses a classifier's reply: the first JSON object in it. */
export function parseThreadGuess(reply: string): ThreadGuess | null {
  const m = /\{[\s\S]*\}/.exec(reply);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[0]) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim() : null);
    return {
      key: str(raw.key),
      sure: raw.sure === true,
      ...(str(raw.title) ? { title: str(raw.title)! } : {}),
      ...(Array.isArray(raw.maybe) ? { maybe: raw.maybe.filter((x): x is string => typeof x === "string").slice(0, ROUTE_CHOICES) } : {})
    };
  } catch {
    return null;
  }
}

export function threadClassifierPrompt(text: string, candidates: RouteCandidate[], corrections: RouteCorrectionLine[]): string {
  return [
    "Arcadia's operator wrote a message in a Project's room without saying which thread it belongs to. Pick the thread.",
    "",
    "Threads (key: title; newest words):",
    ...candidates.map((c) => `- ${c.key}: ${c.title}${c.preview ? `; “${c.preview}”` : ""}`),
    ...(corrections.length ? ["", "Where the operator moved earlier messages by hand (learn from these):", ...corrections.map((c) => `- “${c.words}” → ${c.to}`)] : []),
    "",
    `Their message: ${text.trim()}`,
    "",
    `If no thread fits and it starts a new subject, answer key "new" with a title of ${TOPIC_TITLE_WORDS} words or fewer. topic:general is for small talk and questions about the Project as a whole.`,
    'Answer with one JSON object and nothing else: {"key": "<a key above, or new>", "title": "<only for new>", "sure": <true only if there is no real doubt>, "maybe": ["<up to three other keys, best first>"]}'
  ].join("\n");
}

/** The route mode from the environment: ask unless ARCADIA_ROUTE_MODE=auto (the replay set the default; docs/design/room-routing.md). */
export function routeModeFromEnv(env: NodeJS.ProcessEnv = process.env): RouteMode {
  return (env.ARCADIA_ROUTE_MODE ?? "").trim().toLowerCase() === "auto" ? "auto" : DEFAULT_ROUTE_MODE;
}

/** Set by the replay (server/routeReplay.ts): auto only once it scores ≥ 85% right and < 5% wrong-but-sure. */
export const DEFAULT_ROUTE_MODE: RouteMode = "ask";
