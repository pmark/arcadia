/**
 * Pending Agent Asks as Operator cards.
 *
 * An Agent Ask filed with `arcadia agent-ask preview` waits for the operator's
 * Accept or Reject, but until now only the older dashboard's /todo page listed
 * it: Operator built "needs you" from loop cards alone, so a proposal filed
 * from a chat never appeared where the operator looks.
 *
 * This module adds no authority and changes no Ask by being read:
 * - reading uses the same read-only list as `arcadia agent-ask pending`;
 * - only recent Asks are shown (a window and a cap), so an old backlog does not
 *   flood Focus;
 * - Accept and Reject run the same two-phase `arcadia agent-ask settle`
 *   (preview, then apply with that preview's fingerprint) that the dashboard's
 *   buttons run. The operator's own press is the approval; anything the
 *   settlement refuses is refused here too. The coordinator's answer_card
 *   refuses Ask cards (coordinatorActions.ts), so chat never settles one.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentAskPendingCommand, type AgentAskPendingItem } from "../../../src/commands/agentAsk.ts";
import { resolveReadyWorkspace } from "../../../src/cli/workspace.ts";
import { ASK_CARD_PREFIX, OperatorError, type CardAnswerInput, type DecisionCard, type OperatorSource } from "../src/contract/operator.ts";
import type { LoopApiLike } from "./loopSource.ts";

/** Card ids for Asks start with this, so they can never collide with a loop card (one constant, shared with the app). */
export { ASK_CARD_PREFIX };
export const ASK_WINDOW_DAYS_ENV = "ARCADIA_OPERATOR_ASK_DAYS";
export const ASK_CARDS_OFF_ENV = "ARCADIA_OPERATOR_ASKS";
const DEFAULT_WINDOW_DAYS = 30;
const MAX_ASK_CARDS = 20;
const CACHE_MS = 15_000;
/** How long a page waits for a new list before it shows the last one: the workspace database can take far longer on a busy Mac. */
const WAIT_MS = 1_000;
/** The source's methods that show or count Ask cards. */
const SHOWS_ASKS = ["weather", "portfolio", "activity", "personas", "conversation", "cards", "digest", "brief"] as const;
const MAX_TITLE = 160;

export type PendingAskReader = () => AgentAskPendingItem[] | Promise<AgentAskPendingItem[]>;
export type AskDisposition = "accepted" | "rejected";
/** What a settlement that applied still needs (the receipt's `recovery`, src/ask/settlement.ts). */
export interface AskRecovery { reason: string; remedy: string }
/** Settles one Ask; resolves with null when it finished, its recovery when it applied but needs finishing; rejects with a refusal's message. */
export type AskSettler = (item: Pick<AgentAskPendingItem, "proposalId">, disposition: AskDisposition) => Promise<AskRecovery | null | void>;

export const isAskCardId = (id: string): boolean => id.startsWith(ASK_CARD_PREFIX);

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** One pending Ask in the shape every Operator surface already reads. */
export function askCard(item: AgentAskPendingItem): DecisionCard {
  const title = clip(item.desiredResult.split("\n")[0]?.trim() || item.requestId, MAX_TITLE);
  const body = [
    item.rationale?.trim(),
    item.gateQuestion?.trim() ? `Question: ${item.gateQuestion.trim()}` : null,
    item.effects.length ? `If you accept: ${item.effects.join("; ")}.` : null,
    `Filed as ${item.intent} (${item.requestId}).`
  ].filter(Boolean).join("\n\n");
  return {
    id: `${ASK_CARD_PREFIX}${item.proposalId}`,
    project: item.project,
    taskId: null,
    kind: "needs-you",
    questionKey: `agent-ask:${item.proposalId}`,
    title,
    body,
    links: [],
    options: [
      { id: "accept", label: "Accept", consequence: "Arcadia records your acceptance and applies what the proposal asks for." },
      { id: "reject", label: "Reject", consequence: "Arcadia records the rejection; nothing the proposal asks for is applied." }
    ],
    recommended: null,
    plain: {
      sentence: `A ${item.intent} waits for your Accept or Reject.`,
      happens: item.effects.length ? `Accepting applies: ${item.effects.join("; ")}.` : "Accepting records your yes.",
      undo: "A settled Ask stays settled; a new Ask can change it later.",
      cost: "No spend.",
      seenBy: "Only you and Arcadia.",
      tier: "always-ask",
      safe: { label: "Leave it waiting", optionId: null },
      request: item.desiredResult
    },
    createdAt: item.createdAt,
    batchId: null,
    answer: null
  };
}

/**
 * Intents that record something rather than ask the operator to choose: a log or a completion.
 * "auto" is not one: it is every natural-language or inline Ask's intent, and its gate always asks (src/ask/settlement.ts).
 */
const NOT_A_CHOICE = new Set(["log", "complete"]);

/** Set to "all" to show every pending proposal as a card again. */
const SHOW_ALL = "all";

/**
 * A proposal that asks nothing. Accepting one keeps it as evidence and changes
 * no plan, queue or project (src/ask/settlement.ts, case "proposal"), so it is
 * not a choice that waits on the operator: agents file design notes, handoffs
 * and ideas this way, and 44 of the 65 Ask cards on the operator's Mac were
 * these (2026-12-31). It stays pending, in `arcadia agent-ask pending` and the
 * dashboard's To-do. One that carries a question, options or a required
 * Decision still asks, and keeps its card.
 */
export const asksNothing = (item: Pick<AgentAskPendingItem, "intent" | "gateQuestion" | "options" | "requiredDecisions">): boolean =>
  item.intent === "proposal" && !item.gateQuestion?.trim() && !item.options?.length && !item.requiredDecisions?.length;

/** Asks that wait for the operator's choice inside the window, newest first. */
export function waitingAsks(items: readonly AgentAskPendingItem[], now: Date, windowDays: number, env: NodeJS.ProcessEnv = process.env): AgentAskPendingItem[] {
  const since = now.getTime() - windowDays * 24 * 60 * 60 * 1000;
  return items
    .filter((item) => !NOT_A_CHOICE.has(item.intent) && (env[ASK_CARDS_OFF_ENV] === SHOW_ALL || !asksNothing(item)))
    .filter((item) => {
      const at = Date.parse(item.createdAt);
      return Number.isFinite(at) && at >= since;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The same, at most MAX_ASK_CARDS. */
export const recentAsks = (items: readonly AgentAskPendingItem[], now: Date, windowDays: number): AgentAskPendingItem[] =>
  waitingAsks(items, now, windowDays).slice(0, MAX_ASK_CARDS);

export interface AskCardsOptions {
  read: PendingAskReader;
  settle: AskSettler;
  windowDays?: number;
  now?: () => Date;
}

export interface AskCards {
  /** The current Ask cards, as last read (an unreadable workspace shows none). The source's own methods bring them up to date first. */
  cards(): DecisionCard[];
  /** The Ask cards a card list with this query also shows. */
  matching(query?: { project?: string; open?: boolean }): DecisionCard[];
  /** How many Accept or Reject presses are settling now, so a restart waits for them. */
  settling(): number;
  /** The api, with Ask cards added to every card list. */
  api<T extends LoopApiLike>(api: T): T;
  /** The source, with Accept and Reject on an Ask card settling that Ask. */
  source<T extends OperatorSource>(source: T): T;
}

/** The api, with these Ask cards added to every card list and count. */
export function withAskCards<T extends LoopApiLike>(api: T, { cards, matching }: Pick<AskCards, "cards" | "matching">): T {
  const listCards: LoopApiLike["listCards"] = (query) => [...api.listCards(query), ...matching(query)];
  const withTiming = api.cardsWithWaitTiming?.bind(api);
  const withAskCounts = (list: ReturnType<LoopApiLike["listProjects"]>) => {
    const extra = new Map<string, number>();
    for (const card of cards()) extra.set(card.project, (extra.get(card.project) ?? 0) + 1);
    return list.map((p) => (extra.has(p.slug) ? { ...p, openCards: p.openCards + extra.get(p.slug)! } : p));
  };
  const listProjects: LoopApiLike["listProjects"] = () => withAskCounts(api.listProjects());
  const readable = api.readableProjects?.bind(api);
  return new Proxy(api, {
    get(target, key, receiver) {
      if (key === "listCards") return listCards;
      if (key === "cardsWithWaitTiming" && withTiming) return (query?: { project?: string; open?: boolean; limit?: number }) => [...withTiming(query), ...matching(query)];
      if (key === "listProjects") return listProjects;
      if (key === "readableProjects" && readable) return () => withAskCounts(readable());
      const value = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

export function createAskCards(opts: AskCardsOptions): AskCards {
  const now = opts.now ?? (() => new Date());
  const windowDays = opts.windowDays ?? DEFAULT_WINDOW_DAYS;
  let cache: { at: number; items: AgentAskPendingItem[] } | null = null;
  // Asks being settled, kept as they were read, so a reread that no longer lists one can't take its card away mid-settle.
  const settling = new Map<string, AgentAskPendingItem>();

  // Counts settled Asks: a list read before one settled may still hold it.
  let settled = 0;
  let reading: Promise<void> | null = null;
  const read = async (): Promise<void> => {
    let before: number;
    let list: AgentAskPendingItem[];
    do {
      before = settled;
      try {
        list = waitingAsks(await opts.read(), now(), windowDays);
      } catch {
        // An unreadable workspace hides Ask cards (never stale ones); every loop card still shows.
        list = [];
      }
    } while (before !== settled);
    cache = { at: now().getTime(), items: list };
  };
  /** Brings the list up to date, one read at a time. A slow read carries on, and the last list shows until it ends. */
  const upToDate = async (): Promise<void> => {
    const age = cache && now().getTime() - cache.at;
    if (age !== null && age >= 0 && age < CACHE_MS) return;
    reading ??= read().finally(() => { reading = null; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reading, new Promise<void>((done) => { timer = setTimeout(done, WAIT_MS); })]);
    clearTimeout(timer);
  };
  const items = (): AgentAskPendingItem[] => cache?.items ?? [];
  // The cap is per Project: each Project shows its own newest, and the portfolio's lists, counts and amber agree with each Project's view.
  const asksFor = (project?: string) => {
    const perProject = new Map<string, number>();
    const read = items();
    // A card being settled stays until its settle answers, even if a reread already misses it, so its result (or its recovery) arrives on it.
    const held = [...settling.values()].filter((item) => !read.some((r) => r.proposalId === item.proposalId));
    return [...held, ...read].filter((item) => {
      if (project && item.project !== project) return false;
      const n = perProject.get(item.project) ?? 0;
      perProject.set(item.project, n + 1);
      return n < MAX_ASK_CARDS;
    }).map(askCard);
  };
  const cards = () => asksFor();
  const matching = (query?: { project?: string; open?: boolean }) =>
    // Ask cards are always open (answer null), so an open-only or unfiltered list includes them; an answered-only list never does.
    query?.open === false ? [] : asksFor(query?.project);

  return {
    cards,
    matching,
    settling: () => settling.size,
    api: (api) => withAskCards(api, { cards, matching }),
    source<T extends OperatorSource>(source: T): T {
      for (const key of SHOWS_ASKS) {
        const method = (source as unknown as Record<string, ((...args: unknown[]) => Promise<unknown>) | undefined>)[key]?.bind(source);
        if (method) Object.assign(source, { [key]: async (...args: unknown[]) => { await upToDate(); return method(...args); } });
      }
      const answerCard = source.answerCard.bind(source);
      source.answerCard = async (cardId: string, input: CardAnswerInput) => {
        if (!isAskCardId(cardId)) return answerCard(cardId, input);
        const proposalId = cardId.slice(ASK_CARD_PREFIX.length);
        await upToDate();
        const item = items().find((i) => i.proposalId === proposalId);
        if (!item) throw new OperatorError("not_found", "This Ask is no longer waiting. It may have been settled elsewhere.");
        const card = askCard(item);
        if (input.optionId !== "accept" && input.optionId !== "reject") throw new OperatorError("invalid", "An Ask takes Accept or Reject.");
        if (settling.has(proposalId)) throw new OperatorError("conflict", "This Ask is already being settled.");
        settling.set(proposalId, item);
        let recovery: AskRecovery | null | void;
        try {
          recovery = await opts.settle(item, input.optionId === "accept" ? "accepted" : "rejected");
        } catch (error) {
          settling.delete(proposalId);
          throw error instanceof OperatorError ? error : new OperatorError("conflict", `Arcadia couldn't settle this Ask: ${firstLine(error)}`);
        }
        settled += 1;
        // Gone at once, and the next look reads the list again.
        if (cache) cache = { at: -Infinity, items: cache.items.filter((i) => i.proposalId !== proposalId) };
        settling.delete(proposalId);
        // The choice is recorded but something after it didn't finish: say so and how to finish it, never a plain success.
        if (recovery) throw new OperatorError("conflict", `Your ${input.optionId === "accept" ? "Accept" : "Reject"} was recorded, but it didn't finish: ${recovery.reason} ${recovery.remedy}`);
        return { ...card, answer: { optionId: input.optionId, note: input.note ?? null, answeredAt: now().toISOString(), by: "operator" } };
      };
      return source;
    }
  };
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.split("\n").map((part) => part.trim()).find(Boolean) ?? "the settlement was refused";
  return clip(line.replace(/^[A-Za-z_]+:\s+/, ""), 240);
}

/* ---------- The live reader and settler ---------- */

/** The same read-only list `arcadia agent-ask pending` prints, in this process. */
export const livePendingAskReader = (): AgentAskPendingItem[] => runAgentAskPendingCommand({ workspace: liveWorkspace() }).data.pending;

/** The workspace Arcadia resolves here, passed to the settle commands too so the read and the settle use the same one. */
export function liveWorkspace(): string {
  return resolveReadyWorkspace().workspacePath;
}

const repoRoot = () => resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function runCliJson<T>(args: string[], timeoutMs: number): Promise<T> {
  const root = repoRoot();
  const sourceCli = join(root, "src", "cli.ts");
  const tsx = join(root, "node_modules", ".bin", "tsx");
  const built = join(root, "dist", "src", "cli.js");
  const useSource = existsSync(sourceCli) && existsSync(tsx);
  const command = useSource ? tsx : process.execPath;
  const argv = [useSource ? sourceCli : built, ...args, "--json"];
  return new Promise((done, fail) => {
    // The activity log names who settled: the operator, through this app (the dashboard sets "dashboard").
    execFile(command, argv, { cwd: root, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ARCADIA_SURFACE: "operator" } }, (error, stdout, stderr) => {
      type Envelope = { ok?: boolean; data?: T; error?: { message?: string } };
      let parsed: Envelope | null;
      try {
        parsed = JSON.parse(stdout) as Envelope;
      } catch {
        parsed = null;
      }
      if (parsed?.ok && parsed.data) return done(parsed.data);
      fail(new Error(parsed?.error?.message ?? (stderr.trim() || error?.message || "the CLI gave no answer")));
    });
  });
}

/** The dashboard's two-phase settle (apps/dashboard/lib/arcadia-cli.ts settlePendingAgentAsk), run from Operator. */
export const liveAskSettler: AskSettler = async (item, disposition) => {
  // A fresh settlement request id, shared by the preview and its apply (the Ask's own request id names the proposal, not this settle).
  const requestId = `operator-settle-${item.proposalId}-${Date.now()}`;
  const base = ["agent-ask", "settle", "--proposal", item.proposalId, "--request-id", requestId, "--disposition", disposition, "--workspace", liveWorkspace()];
  const preview = await runCliJson<{ receipt: { previewFingerprint: string } }>(base, 60_000);
  const applied = await runCliJson<{ receipt: { applied: boolean; recovery?: AskRecovery } }>([...base, "--preview", preview.receipt.previewFingerprint, "--apply"], 120_000);
  if (!applied.receipt.applied) throw new Error("the settlement did not apply");
  return applied.receipt.recovery ? { reason: applied.receipt.recovery.reason, remedy: applied.receipt.recovery.remedy } : null;
};
