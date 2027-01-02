/**
 * Live conversation with a Project's coordinator (the Signal-to-Relay role),
 * streamed to the project room. Off unless the host passes a runtime, and the
 * host passes one only when ARCADIA_COORDINATOR_CHAT is set (see host.ts).
 *
 * The coordinator here can read the Project's repository and talk. It has no
 * write, shell or network tools. Unless the host turns on its operator verbs
 * (coordinatorActions.ts), nothing it says changes a record; with them on, a
 * verb runs only on the operator's own words in the same turn, and is logged.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OperatorError, type About, type ConversationMessage, type DecisionCard, type LoopProject, type MessagePart, type OperatorSource, type PersonaId } from "../src/contract/operator.ts";
import type { CoordinatorEvent, CoordinatorStatus } from "../src/contract/coordinator.ts";
import type { ActionsFactory, CoordinatorAction } from "./coordinatorActions.ts";
import { isRecapAsk, isTldrAsk, portfolioRecapSnapshot, recapScope, recapSince, tldrSince, tldrSnapshot } from "./tldr.ts";
import { handledLine, handledOf } from "../src/design/handled.ts";
import { memoryForTurn } from "./memory.ts";
import { preferencesPath, readPreferences } from "./preferences.ts";
import { learnedLines, takeCitations, type LearnedStore } from "./learned.ts";
import type { LearnedMark } from "../src/contract/learned.ts";
import type { TurnInput } from "../src/contract/ask.ts";
import { pictureRef } from "../src/contract/ask.ts";
import type { PictureStore } from "./pictures.ts";
import { readAbout } from "./about.ts";
import { GENERAL_KEY, GENERAL_TOPIC, threadKey } from "../src/contract/threads.ts";
import { mdLink, nameIds, readNames, threadHref } from "../src/contract/names.ts";
import { recordedAssignment } from "../src/design/replyAssignments.ts";
import { readSchedule, scheduleAsks, scheduleFollowUp, SCHEDULE_QUESTIONS } from "../../../src/loop/recurringTime.ts";
import { workerRelay, type RoutedMessage, type ThreadRouter } from "./threadRoute.ts";
import { acceptedWorkOffer, confirmsIdea, conversationIntent, ideaTitle } from "./conversationIntent.ts";
import type { OutputLedger } from "./library.ts";
import { approvalLines, type ApprovalsRead } from "./approvalLines.ts";
import { assetRefsIn, outputsFromLinks, outputsPart, type Output } from "../src/contract/outputs.ts";
import { coordinatorName } from "../../../src/loop/personas.ts";
import { appendConversationHandoff } from "../../../src/loop/sessionHandoffs.ts";
import { noneLine, restUntil, switchLine, type AgentRest, type CoordinatorAgent, type Skipped, type Unavailable } from "./coordinatorAgents.ts";

/** One turn of the coordinator, as the chat needs it. The Agent SDK adapter is one implementation. */
export interface CoordinatorRuntime {
  turn(input: CoordinatorTurnInput): AsyncIterable<RuntimeEvent>;
}

export interface CoordinatorTurnInput {
  slug: string;
  projectTitle: string;
  /** Where the coordinator may read. */
  cwd: string;
  text: string;
  /**
   * What the coordinator hasn't seen, as plain lines, oldest first: the recent
   * conversation for a fresh session, or what was added since its last reply
   * (cards, answers, plain-say messages) when resuming.
   */
  context: string[];
  /** The runtime's own session id from an earlier turn, to resume. */
  resume?: string;
  signal: AbortSignal;
  /** Operator verbs for this turn, each gated on the operator's words in `text`. Absent: read-only. */
  actions?: CoordinatorAction[];
  /** A reply form for this one turn; "tldr" is Clara's TLDR skin (tldr.ts). */
  skin?: "tldr" | "recap";
  /** Live state for this turn only (the TLDR snapshot), kept apart from the conversation lines in context. */
  snapshot?: string[];
  /** What the coordinator knows of the Project (memory.ts): its docs index and state for a fresh session, a changed index for a resumed one. */
  memory?: string[];
  /** What the operator is asking about ("Ask about this"), read from the records (about.ts). */
  about?: string[];
  /** Pictures the operator added this turn, for the model to see. */
  pictures?: { type: string; data: string; ref: string }[];
  /** Whole minutes since the operator's last message before this turn (awayMinutes); absent when unknown. */
  awayMinutes?: number;
}

/**
 * Whole minutes since the operator last wrote in this conversation, from the
 * messages before this turn. With no earlier operator message they are new
 * here, so they count as away (Infinity). The brief shortens replies past 30.
 */
export function awayMinutes(thread: ConversationMessage[], now: Date): number {
  const last = [...thread].reverse().find((m) => m.from.kind === "operator");
  const at = last ? Date.parse(last.at) : NaN;
  if (!Number.isFinite(at)) return Infinity;
  return Math.max(0, Math.floor((now.getTime() - at) / 60_000));
}

export type RuntimeEvent =
  | { kind: "session"; id: string }
  | { kind: "delta"; text: string }
  | { kind: "tool"; name: string }
  | { kind: "done"; text: string }
  /** How much input the turn's last request carried, fresh and cached: how full its session is. */
  | { kind: "usage"; inputTokens: number }
  /** `unavailable`: the agent can't answer for a reason another agent may not share (coordinatorAgents.ts). */
  | { kind: "error"; message: string; unavailable?: Unavailable };

/** Where both sides of the conversation are kept; the loop's ConversationStore fits. */
export interface ConversationLog {
  append(message: ConversationMessage): void | Promise<void>;
}

export interface CoordinatorChatOptions {
  source: OperatorSource;
  log: ConversationLog;
  /** The coordinator's one runtime, when `agents` isn't given. */
  runtime?: CoordinatorRuntime;
  /**
   * Rowan's coding agents (coordinatorAgents.ts). Each turn asks the first one
   * `order` allows; when it is out of usage, signed out or can't keep Rowan's
   * guarantees, and has said and done nothing yet, the next allowed one answers
   * with the conversation so far, and the reply says so in one line.
   */
  agents?: CoordinatorAgent[];
  /** The coding agents the operator allows, the chosen one first (the Coding agents setting). Absent: `agents` as listed. */
  order?: () => string[];
  /** Where an agent out of usage is set aside until it comes back. */
  rest?: AgentRest;
  /** What the plugins on for a Project add, as lines (LoopApi.pluginLines). */
  pluginLines?: (slug: string) => string[];
  /** Where runtime session ids are kept, one small JSON file. Omit to keep them in memory. */
  stateDir?: string;
  /** Names the runtime, so its session ids are never handed to another (e.g. echo ids to the SDK). */
  runtimeName?: string;
  /** Who speaks for the coordinator in the room. */
  persona?: PersonaId;
  /** How many earlier messages of its topic a fresh session sees. */
  historyLimit?: number;
  /** A topic's session whose last turn carried at least this much input is full: its next turn starts fresh from the topic's record. Default 150,000. */
  fullAtTokens?: number;
  /** Operator verbs (ARCADIA_COORDINATOR_ACTIONS=1). Omit for a read-only coordinator. */
  actions?: ActionsFactory;
  now?: () => Date;
  /** How long a report turn may take before it falls back to its plain sentence. */
  reportTimeoutMs?: number;
  /** How long a turn from outside the app (ask, the chat-app front door) may run before it is stopped. Default 10 minutes. */
  askTimeoutMs?: number;
  /** Where pictures pasted into the conversation are kept (pictures.ts). Absent, a turn with pictures is refused. */
  pictures?: PictureStore;
  /** What Arcadia has learned (learned.ts): its Learned block goes into every turn, and [L12] citations become marks. */
  learned?: LearnedStore;
  /** The Project that is Arcadia itself. */
  selfSlug?: string;
  /** Files a message sent with no thread named in its thread (threadRoute.ts). Absent: such messages go to General. */
  router?: ThreadRouter;
  /** The Library ledger in the workspace asset store (library.ts): a reply's outputs are recorded there too. Absent: they are only on the message. */
  outputs?: OutputLedger;
  /** Plan approval cards on Focus (governedActivation.ts), so Rowan and the TLDR know them. Absent or failing: left out. */
  approvals?: () => ApprovalsRead;
}

export interface CoordinatorReport {
  /** The turn's prompt: what happened, and what to say. */
  text: string;
  /** Said as a system note when the coordinator can't answer. */
  fallback: string;
  /** Say `fallback` word for word, with no coordinator turn. */
  exact?: true;
  parts?: MessagePart[];
  verbs?: string[];
  /** The thread the reply belongs to (e.g. the task that ended). Absent: General. */
  about?: About;
}

export interface CoordinatorChat {
  status(): CoordinatorStatus;
  /** Streams one turn as server-sent events. */
  stream(slug: string, input: TurnInput | string, req: IncomingMessage, res: ServerResponse): Promise<void>;
  startIdea?(slug: string, messageId: string): Promise<{ taskId: string; status: string }>;
  /**
   * A turn the host starts with no operator message (taskReports.ts): the
   * coordinator tells the operator what happened in its own words, with only
   * the `verbs` named (none need the operator's words). Its reply, or the
   * fallback sentence when it can't answer, goes into the conversation with
   * `parts` after it. "busy" means a turn is running; try again later.
   */
  report(slug: string, report: CoordinatorReport): Promise<"reported" | "fallback" | "busy">;
  /** Turns running or waiting their turn, one running per Project at most; a restart waits for them (selfRestart.ts). */
  turns?(): number;
  /** Message moves wait until a turn has recorded any instructions it sent. */
  answering?(slug: string): boolean;
  /**
   * One operator turn from outside the app (the messaging front door,
   * messaging.ts): the same turn stream() runs, written to the conversation
   * the same way, with the reply's text handed back instead of streamed.
   */
  ask?(slug: string, text: string): Promise<{ reply: string } | { busy: true } | { failed: string }>;
}

/** A stand-in for an HTTP response that keeps the turn's events (ask). */
class EventSink {
  statusCode = 200;
  writableEnded = false;
  writableFinished = false;
  readonly events: { kind: string; data: Record<string, unknown> }[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();
  setHeader(): void {}
  flushHeaders(): void {}
  write(chunk: string): boolean {
    // JSON.stringify escapes newlines, so each event's data is one line; a chunk may hold several events.
    for (const match of chunk.matchAll(/event: (\w+)\ndata: ([^\n]*)\n\n/g)) this.events.push({ kind: match[1], data: JSON.parse(match[2]) as Record<string, unknown> });
    return true;
  }
  end(): void {
    this.writableEnded = true;
    this.writableFinished = true;
    this.emit("close");
  }
  /** As if the client went away: a turn still running is aborted. */
  close(): void {
    this.emit("close");
  }
  private emit(event: string): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) fn();
  }
  on(event: string, fn: () => void): this {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn: () => void): this {
    this.listeners.get(event)?.delete(fn);
    return this;
  }
}

/** The text of a reply message's text parts. */
const replyText = (message: unknown): string =>
  ((message as ConversationMessage | undefined)?.parts ?? []).flatMap((part) => (part.kind === "text" ? [part.text] : [])).join("\n").trim();

/**
 * A reply for a chat app, where the room's ✦ marks and inline cards can't show:
 * the text, then one line per learning the turn saved, proposed or changed, and
 * a note when it raised a card. Undo stays in the Operator app's Learned view.
 */
export const chatReplyText = (message: unknown, raisedCards = 0): string => {
  const parts = (message as ConversationMessage | undefined)?.parts ?? [];
  const lines = [replyText(message)];
  const said: Record<string, string> = { noted: "Saved", proposed: "Proposed", changed: "Changed", forgotten: "Forgot" };
  for (const part of parts) {
    if (part.kind !== "learned") continue;
    for (const mark of part.marks) if (said[mark.change]) lines.push(`✦ ${said[mark.change]}: ${mark.text} (undo in the app's Learned view)`);
  }
  // raise_card writes its card in a message of its own, so the caller counts the cards the turn raised.
  const cards = Math.max(raisedCards, parts.filter((part) => part.kind === "card").length);
  // Counted as new open cards over the turn, so one the loop raised meanwhile counts too: the line says new, not whose.
  if (cards > 0) lines.push(`${cards === 1 ? "A new card is" : `${cards} new cards are`} waiting for you in the Operator app.`);
  return lines.filter(Boolean).join("\n").trim();
};

export function createCoordinatorChat(opts: CoordinatorChatOptions): CoordinatorChat {
  const persona = opts.persona ?? "rowan";
  /** Pictures and other workspace assets Rowan cites in its own words (asset:<project>/<key>) are outputs it delivered. */
  const ownOutputs = (slug: string, text: string): Output[] => outputsFromLinks(assetRefsIn(text, slug).map((key) => `asset:${slug}/${key}`), { project: slug, by: persona, at: now().toISOString() });
  /** A message's outputs go into the Library ledger as well; a ledger that can't be written never loses the message. */
  const recordOutputs = (message: ConversationMessage) => {
    if (!opts.outputs) return;
    const items = message.parts.flatMap((part) => (part.kind === "outputs" ? part.items : []));
    if (!items.length) return;
    try {
      opts.outputs.record(message.project, message.id, items, message.about ? threadKey(message.about) : undefined);
    } catch (error) {
      console.warn(`[arcadia] ${message.project}: Library ledger not written: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const now = opts.now ?? (() => new Date());
  const agents: CoordinatorAgent[] = opts.agents?.length ? opts.agents : opts.runtime ? [{ id: "default", label: "the coordinator", runtime: opts.runtime, sessionName: opts.runtimeName ?? "" }] : [];
  if (!agents.length) throw new Error("The coordinator needs a runtime or at least one agent.");
  /** One session file per agent: one agent's session ids never go to another. */
  const sessionMaps = new Map(agents.map((agent) => [agent.id, new SessionMap(opts.stateDir, agent.sessionName || undefined)]));
  const sessionsOf = (agent: CoordinatorAgent) => sessionMaps.get(agent.id)!;
  const fullAt = opts.fullAtTokens ?? 150_000;
  /** The session a failed or full turn left behind, per topic, until the next one takes over. */
  const dropped = new Map<string, Held>();
  /** Notes that another session now holds a topic, so the operator can see it happened (src/loop/sessionHandoffs.ts). */
  const noteHandoff = (slug: string, topic: string, held: Held | null, agent: CoordinatorAgent, passedOver: boolean) => {
    const session = sessionsOf(agent).get(topic);
    const left = dropped.get(topic);
    // The session that held the topic when the turn began; a failed one only where none did, or where it is that one.
    const before = held && left?.session !== held.session ? held : left ?? held;
    if (session) dropped.delete(topic);
    if (!opts.stateDir || !session || !before || before.session === session) return;
    try {
      const why = before.agent !== agent && passedOver ? "unavailable" : before.full ? "context" : before.failed ? "failed" : "fresh";
      appendConversationHandoff(opts.stateDir, { at: now().toISOString(), project: slug, thread: topicThread(topic), from: { agent: before.agent.label, session: before.session }, to: { agent: agent.label, session }, why, ...(before.tokens ? { tokens: before.tokens } : {}) });
    } catch (error) {
      console.warn(`[arcadia] ${slug}: session handoff not noted: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  /**
   * One Project's turns, one at a time in the order they arrived: a second
   * message to a topic waits for the first reply, then the same session
   * answers it. `waiting` counts those queued, so a restart waits for them too.
   */
  const lanes = new Map<string, Promise<void>>();
  let waiting = 0;
  const inLane = async <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const before = lanes.get(slug) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const mine = new Promise<void>((r) => (release = r));
    const tail = before.then(() => mine);
    lanes.set(slug, tail);
    waiting += 1;
    try {
      await before;
    } finally {
      waiting -= 1;
    }
    try {
      return await fn();
    } finally {
      release();
      if (lanes.get(slug) === tail) lanes.delete(slug);
    }
  };
  const restingUntil = (agent: CoordinatorAgent): Date | null => {
    try {
      const until = opts.rest?.until(agent.id);
      return until && until.getTime() > now().getTime() ? until : null;
    } catch {
      return null;
    }
  };
  /** The allowed agents in the operator's order, and the order to try them in: ready ones first, those out of usage last. */
  const candidates = (): { listed: CoordinatorAgent[]; tryOrder: CoordinatorAgent[] } => {
    let order: string[] | undefined;
    try {
      order = opts.order?.();
    } catch {
      order = undefined;
    }
    const listed = order ? order.flatMap((id) => agents.filter((agent) => agent.id === id)) : agents;
    return { listed, tryOrder: [...listed.filter((agent) => !restingUntil(agent)), ...listed.filter((agent) => restingUntil(agent))] };
  };
  const busy = new Set<string>();
  let seq = 0;
  /** Messages this chat writes carry the coord- prefix, so a resumed turn can leave out the coordinator's own replies. */
  const id = () => `coord-${now().getTime().toString(36)}-${(seq += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  /** Plan approval lines for one Project; a failed read leaves them out rather than failing the turn. */
  const readApprovals = (project: { slug: string; title: string }) => {
    let read: ApprovalsRead | null;
    try { read = opts.approvals?.() ?? null; } catch { read = null; }
    return approvalLines(read, project, !!opts.selfSlug && project.slug === opts.selfSlug);
  };

  /**
   * Every Project in the portfolio, for a recap of all of them. The one asked
   * in is already read; one that can't be read is named, never dropped silently.
   */
  const readEveryProject = async (slug: string, here: Awaited<ReturnType<OperatorSource["project"]>>, hereCards: DecisionCard[]) => {
    const listed = await opts.source.portfolio().then((p) => p.projects, () => [] as { slug: string; title: string }[]);
    const projects: Awaited<ReturnType<OperatorSource["project"]>>[] = [];
    const unread: string[] = [];
    for (const entry of listed.some((p) => p.slug === slug) ? listed : [{ slug, title: here.title }, ...listed]) {
      if (entry.slug === slug) projects.push(here);
      else {
        try {
          projects.push(await opts.source.project(entry.slug));
        } catch {
          unread.push(entry.title || entry.slug);
        }
      }
    }
    const allCards = await opts.source.cards().catch(() => hereCards);
    return { projects, unread, allCards };
  };

  /**
   * What the topic's session hasn't seen yet, and the Project's memory, for one
   * turn. A fresh session gets the topic's own record (its messages, decisions
   * and open work), never the rest of the Project's conversation.
   * `exclude`: the operator's message this turn, already written when another agent takes the turn over; it goes in as their words, not as history.
   * `fresh`: start a new session even if one is held (the held one is gone or full).
   */
  const prepare = async (slug: string, project: Awaited<ReturnType<OperatorSource["project"]>>, agent: CoordinatorAgent | undefined, about: About, exclude?: string, fresh_?: boolean) => {
    const limit = opts.historyLimit ?? 30;
    const sessions = agent ? sessionsOf(agent) : null;
    const topic = topicKey(slug, about);
    const [thread, cards] = await Promise.all([opts.source.conversation(slug), opts.source.cards({ project: slug })]);
    let resume = fresh_ ? undefined : sessions?.get(topic);
    // A session that has used its room starts over from the topic's record before it runs out mid-reply.
    const tokens = resume ? sessions?.tokens(topic) : undefined;
    if (resume && agent && tokens && tokens >= fullAt) {
      dropped.set(topic, { agent, session: resume, full: true, tokens });
      sessions?.delete(topic);
      resume = undefined;
    }
    const seenId = resume ? sessions?.seen(topic) : undefined;
    const key = threadKey(about);
    const inTopic = thread.filter((m) => keyOf(m) === key);
    // On resume, its own replies are already in its session (only the agent that answered last keeps one).
    const fresh = unseen(inTopic.filter((m) => m.id !== exclude), seenId, limit).filter((m) => !(seenId && m.from.kind === "persona" && m.id.startsWith("coord-")));
    const context = [...(resume ? [] : topicLines(project, about, inTopic, cards)), ...fresh.flatMap((m) => describe(m, cards))];
    // A card raised before the last reply but answered after it is news too.
    const seenAt = seenId ? thread.find((m) => m.id === seenId)?.at : undefined;
    if (seenAt) {
      const shown = new Set(fresh.flatMap((m) => m.parts.flatMap((p) => (p.kind === "card" ? [p.cardId] : []))));
      for (const card of cards) {
        if (card.answer && card.answer.answeredAt >= seenAt && !shown.has(card.id)) context.push(answeredLine(card));
      }
    }
    // The Project's memory: its docs index (and, for a fresh session, where the work stands).
    const docs = await opts.source.docs(slug).catch(() => null);
    // With learning off after the old file was imported (and renamed), its words are still read.
    // With learning off after the old file was imported (and renamed), both files are read, the same words once.
    const preferences = !opts.learned && opts.stateDir ? [...new Set([...readPreferences(`${preferencesPath(opts.stateDir)}.imported`), ...readPreferences(preferencesPath(opts.stateDir))])] : [];
    // A store that can't be read leaves the block out for this turn rather than failing the conversation.
    let learned: string[] | undefined;
    if (opts.learned) {
      try {
        learned = learnedLines(opts.learned.forProject(slug, opts.selfSlug), now());
      } catch (error) {
        console.warn(`[arcadia] ${slug}: learned file unreadable: ${error instanceof Error ? error.message : String(error)}`);
        learned = [];
      }
    }
    const memory = memoryForTurn({ project, docs, cards, resumed: !!resume, seenHash: resume ? sessions?.memory(topic) : undefined, preferences, learned, plugins: opts.pluginLines?.(slug) });
    // Plan approval cards on Focus: Rowan can say why one is there and whether it can be pressed.
    const approvals = readApprovals(project);
    for (const line of [...approvals.needs, ...approvals.stuck]) context.push(line);
    return { thread, inTopic, cards, resume, context, memory };
  };

  /**
   * Runs one turn on the first allowed agent that can answer, passing each
   * event on. An agent that is out of usage, signed out or refused, and has
   * streamed no words and started no tool, is passed over for the next with
   * the conversation so far (`retarget` reads it for that agent's session);
   * one that said or did anything keeps the turn, so nothing is answered or
   * done twice. A failed attempt drops its session so its next turn starts
   * fresh; the agent that answers is the only one left holding a session.
   */
  const run = async (
    slug: string,
    about: About,
    plan: ReturnType<typeof candidates>,
    first: { input: CoordinatorTurnInput; hash?: string },
    retarget: (agent: CoordinatorAgent, fresh?: boolean) => Promise<{ input: CoordinatorTurnInput; hash?: string }>,
    onEvent: (ev: RuntimeEvent) => void = () => undefined
  ): Promise<{ final: string; failed: string | null; agent: CoordinatorAgent | null; hash?: string }> => {
    // The operator's own time, as everywhere in the room: Pacific unless the Project says otherwise.
    const zone = await opts.source.project(slug).then((p) => p.settings.timeZone ?? "America/Los_Angeles", () => "America/Los_Angeles");
    const topic = topicKey(slug, about);
    const held = agents.flatMap((agent) => { const session = sessionsOf(agent).get(topic); return session ? [{ agent, session }] : []; })[0] ?? dropped.get(topic) ?? null;
    if (!plan.tryOrder.length) return { final: "", failed: `none of the coding agents the operator allows can run ${coordinatorName()}`, agent: null };
    const skipped: (Skipped & { id: string })[] = [];
    for (const [i, agent] of plan.tryOrder.entries()) {
      let target = i === 0 ? first : await retarget(agent);
      const sessions = sessionsOf(agent);
      let final: string;
      let failed: string | null;
      let unavailable: Unavailable | undefined;
      let acted: boolean;
      let tokens: number;
      for (let attempt = 0; ; attempt += 1) {
        const input = target.input;
        final = "";
        failed = null;
        unavailable = undefined;
        acted = false;
        tokens = 0;
        for await (const ev of agent.runtime.turn(input)) {
          if (input.signal.aborted) break;
          if (ev.kind === "session") sessions.set(topic, ev.id);
          else if (ev.kind === "delta") {
            final += ev.text;
            acted = true;
          } else if (ev.kind === "tool") acted = true;
          else if (ev.kind === "done") final = ev.text || final;
          else if (ev.kind === "usage") tokens = ev.inputTokens;
          else if (ev.kind === "error") {
            failed = ev.message;
            unavailable = ev.unavailable;
            continue;
          }
          if (ev.kind !== "usage") onEvent(ev);
        }
        if (failed) {
          const session = sessions.get(topic);
          // One that began this very turn and never answered held nothing.
          if (session && (acted || held?.session === session)) dropped.set(topic, { agent, session, failed: true });
          sessions.delete(topic);
        }
        // A resumed session that is gone or out of room, and has said and done nothing: a fresh one on the same agent takes the turn from the topic's record.
        if (failed && !unavailable && !acted && input.resume && attempt === 0 && !input.signal.aborted) {
          dropped.set(topic, { agent, session: input.resume, failed: true, ...(FULL.test(failed) ? { full: true } : {}) });
          console.warn(`[arcadia] ${slug}: ${agent.label} couldn't resume its session for ${threadKey(about)} (${failed}); starting a fresh one from the topic's record.`);
          target = await retarget(agent, true);
          continue;
        }
        break;
      }
      if (target.input.signal.aborted) return { final, failed, agent, hash: target.hash };
      if (failed && unavailable && !acted) {
        const until = unavailable === "usage" ? restUntil(failed, now()) : null;
        if (until) {
          try {
            opts.rest?.set(agent.id, until);
          } catch {
            // Not remembered: the next turn tries it first again.
          }
        }
        skipped.push({ id: agent.id, label: agent.label, why: unavailable, message: failed, ...(until ? { until } : {}) });
        console.warn(`[arcadia] ${slug}: ${agent.label} couldn't answer (${unavailable}): ${failed}`);
        if (i < plan.tryOrder.length - 1) continue;
        // The last one allowed: with others passed over, the note says why each couldn't; alone, its own words.
        return { final: "", failed: skipped.length > 1 ? noneLine(skipped, now(), zone) : failed, agent: null };
      }
      if (failed) return { final, failed, agent, hash: target.hash };
      if (tokens) sessions.setTokens(topic, tokens);
      // Only the agent that answered keeps the topic's session: another agent's next turn starts fresh from the topic's record.
      for (const other of agents) if (other !== agent) sessionsOf(other).delete(topic);
      // Agents set aside for usage that come before this one in the operator's order were passed over too.
      const passed = plan.listed.slice(0, plan.listed.indexOf(agent)).filter((a) => !skipped.some((s) => s.id === a.id) && restingUntil(a)).map((a) => ({ id: a.id, label: a.label, why: "usage" as const, message: "", until: restingUntil(a)! }));
      const over = [...passed, ...skipped];
      noteHandoff(slug, topic, held, agent, over.length > 0);
      if (over.length && final.trim()) {
        const line = `\n\n${switchLine(agent.label, over, now(), zone)}`;
        final = `${final.trimEnd()}${line}`;
        onEvent({ kind: "delta", text: line });
      }
      return { final, failed: null, agent, hash: target.hash };
    }
    return { final: "", failed: noneLine(skipped, now(), zone), agent: null };
  };


  /** The reply without its [L12] citations, and an "applied" mark for each cited learning in force here (counted as used). */
  const applied = (text: string, slug: string, messageId: string): { text: string; marks: LearnedMark[] } => {
    // With learning off, a reply's words are left exactly as written.
    if (!opts.learned) return { text, marks: [] };
    const cited = takeCitations(text);
    if (cited.ids.length === 0) return { text: cited.text, marks: [] };
    try {
      const used = opts.learned.markUsed(cited.ids, { project: slug, messageId }, opts.selfSlug);
      return { text: cited.text, marks: used.map((l) => ({ id: l.id, change: "applied", text: l.text, scope: l.scope })) };
    } catch {
      return { text: cited.text, marks: [] };
    }
  };

  /**
   * Moves a turn into the thread of the task it started. The operator's words
   * go with it (appended again under the same id; the newest copy counts). A
   * turn that began in a thread of its own (a card, a step) leaves a line each
   * way: the new thread opens with a link back, the old one gets a link forward.
   */
  const moveInto = async (slug: string, said: ConversationMessage, from: About, taskId: string): Promise<About> => {
    const to: About = { kind: "task", id: taskId };
    if (threadKey(from) === threadKey(to)) return to;
    try {
      // The old thread's name, read before the words leave it.
      const fromTitle = (await opts.source.conversation(slug).catch(() => [])).find((m) => m.id === said.id)?.thread?.title ?? "the earlier thread";
      // Work it started settles where it lives: no routing question stays on it.
      await opts.log.append({ ...said, about: to, ...(said.route ? { route: { sure: true, by: said.route.by } } : {}) });
      if (threadKey(from) === threadKey({ kind: "topic", id: GENERAL_TOPIC })) return to;
      const names = await readNames(opts.source, slug);
      const toTitle = names.tasks.find((t) => t.id === taskId)?.title ?? "the new task";
      // Just before the operator's words, so it is the new thread's first line.
      const before = new Date(Date.parse(said.at) - 1).toISOString();
      await opts.log.append({ id: id(), project: slug, at: before, from: { kind: "system" }, parts: [{ kind: "text", text: `Started from ${mdLink(fromTitle, threadHref(slug, from))}` }], about: to });
      await opts.log.append({ id: id(), project: slug, at: now().toISOString(), from: { kind: "system" }, parts: [{ kind: "text", text: `Carried on in ${mdLink(toTitle, threadHref(slug, to))}` }], about: from });
    } catch (error) {
      // The work started either way; a line that couldn't be written only leaves the words where they were.
      console.warn(`[arcadia] ${slug}: moving the turn into its task's thread failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return to;
  };

  /**
   * Where a message sent with no thread named is filed (threadRoute.ts). A new
   * topic is started first; a router that fails leaves it in General, sure of
   * nothing, so the turn is never held up.
   */
  const routeTurn = async (slug: string, text: string): Promise<RoutedMessage | null> => {
    if (!opts.router) return null;
    try {
      const routed = await opts.router.route(slug, text);
      if (!routed.newTopic) return routed;
      if (!opts.source.addThread) return { about: { kind: "topic", id: GENERAL_TOPIC }, route: { ...routed.route, sure: false } };
      const topic = await opts.source.addThread(slug, { title: routed.newTopic });
      return { ...routed, about: topic.about };
    } catch (error) {
      console.warn(`[arcadia] ${slug}: routing a message failed: ${error instanceof Error ? error.message : String(error)}`);
      return { about: { kind: "topic", id: GENERAL_TOPIC }, route: { sure: false, by: "none", choices: [] } };
    }
  };

  /** The Learned note repeated corrections propose, as a mark on the reply; null when there is none or learning is off. */
  const proposeRouting = async (slug: string, messageId: string): Promise<LearnedMark | null> => {
    if (!opts.learned || !opts.router) return null;
    try {
      const text = await opts.router.proposal(slug);
      if (!text) return null;
      const { learning, outcome } = opts.learned.capture({ text, kind: "preference", scope: `project:${slug}`, by: "rowan", how: "noticed", evidence: ["The operator moved these messages by hand in the room."], ref: { project: slug, messageId } });
      // Only ever proposed: a preference waits for the operator (learned.ts decide).
      return outcome === "proposed" && learning.state === "proposed" ? { id: learning.id, change: "proposed", text: learning.text, scope: learning.scope } : null;
    } catch {
      return null;
    }
  };

  /**
   * Hands one turn out to several threads (Claude Projects' fan-out): the
   * operator's words and the reply stay in the thread they were said in, and
   * each task's thread opens with a "Started from" line linking back there,
   * which the thread view draws as the forwarded words (task.ask).
   */
  const fanOut = async (slug: string, said: ConversationMessage, from: About, taskIds: string[]): Promise<void> => {
    try {
      const fromTitle = (await opts.source.conversation(slug).catch(() => [])).find((m) => m.id === said.id)?.thread?.title ?? (threadKey(from) === GENERAL_KEY ? "General" : "the earlier thread");
      // Just before the operator's words, so it is each new thread's first line.
      const before = new Date(Date.parse(said.at) - 1).toISOString();
      for (const taskId of taskIds) {
        await opts.log.append({ id: id(), project: slug, at: before, from: { kind: "system" }, parts: [{ kind: "text", text: `Started from ${mdLink(fromTitle, threadHref(slug, from))}` }], about: { kind: "task", id: taskId } });
      }
    } catch (error) {
      // The work started either way; a line that couldn't be written only leaves a thread without its link back.
      console.warn(`[arcadia] ${slug}: linking new threads to the turn that started them failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const startIdea = async (slug: string, messageId: string) => {
    if (!opts.actions) throw new OperatorError("unavailable", "Starting work is off on this host.");
    const project = await opts.source.project(slug);
    const existing = project.tasks.find((task) => task.conversationIdea?.messageId === messageId);
    if (existing) return { taskId: existing.id, status: existing.status };
    const messages = await opts.source.conversation(slug);
    const original = messages.find((message) => message.id === messageId && message.project === slug && message.from.kind === "operator");
    const about = original?.about;
    if (!original || !about || threadKey(about) === GENERAL_KEY) throw new OperatorError("not_found", "This saved idea is no longer in its thread.");
    const key = threadKey(about);
    const inThread = messages.filter((message) => message.project === slug && (message.thread?.key ?? (message.about && threadKey(message.about))) === key);
    if (!inThread.includes(original) || !inThread.some((message) => message.from.kind === "persona" && message.parts.some((part) => part.kind === "start-idea" && part.messageId === messageId))) {
      throw new OperatorError("not_found", "This thread has no Start offer for that message.");
    }
    const words = original.parts.filter((part) => part.kind === "text").map((part) => part.text).join("\n").trim();
    const followUps = inThread.slice(inThread.indexOf(original) + 1).filter((message) => message.from.kind === "operator");
    // Keep the original and the recent refinements within a bounded worker brief.
    const context = [original, ...followUps.slice(-4)].flatMap((message) => message.parts.flatMap((part) => {
      if (part.kind === "text" && !confirmsIdea(part.text)) return [part.text.slice(0, 4000)];
      return part.kind === "picture" ? [`asset:${part.project}/${part.key}`] : [];
    })).join("\n\n");
    const task = await opts.source.startTask(slug, {
      title: words ? ideaTitle(words) : "Review the shared pictures",
      ask: words || "Review the pictures I shared in this thread.",
      acceptance: [words ? "Deliver and verify the work requested by the confirmed idea and its thread. If the intended result is unclear, ask before making changes." : "Describe what the pictures show and ask what should happen next."],
      conversationIdea: { messageId, context }
    });
    return { taskId: task.id, status: task.status };
  };

  const startingIdeas = new Map<string, { messageId: string; result: ReturnType<typeof startIdea> }>();
  const chat: CoordinatorChat & { streamTurn(slug: string, input: TurnInput | string, res: ServerResponse): Promise<void>; reportTurn(slug: string, report: CoordinatorReport): Promise<"reported" | "fallback" | "busy"> } = {
    status: () => ({ live: true, persona, ...(opts.actions ? { actions: true } : {}) }),
    turns: () => busy.size + waiting,
    answering: (slug) => busy.has(slug),
    async startIdea(slug, messageId) {
      const existing = startingIdeas.get(slug);
      if (existing?.messageId === messageId) return existing.result;
      if (busy.has(slug)) throw new OperatorError("conflict", "Wait for the coordinator’s reply, then start the idea.");
      busy.add(slug);
      const result = inLane(slug, () => startIdea(slug, messageId));
      startingIdeas.set(slug, { messageId, result });
      try {
        return await result;
      } finally {
        startingIdeas.delete(slug);
        busy.delete(slug);
      }
    },

    async stream(slug, input, _req, res) {
      // A second message waits its turn rather than being refused; one whose sender left while it waited is never sent.
      let left = false;
      const early = () => {
        if (!res.writableFinished) left = true;
      };
      res.on("close", early);
      try {
        await inLane(slug, () => (left ? Promise.resolve() : chat.streamTurn(slug, input, res)));
      } finally {
        res.off("close", early);
      }
    },

    /** One operator turn, run when its Project's lane reaches it (inLane). */
    async streamTurn(slug: string, input: TurnInput | string, res: ServerResponse): Promise<void> {
      const { text, about, pictures: keys = [] } = typeof input === "string" ? ({ text: input } as TurnInput) : input;
      // Validate before the stream opens, so a bad request is a plain JSON error.
      const project = await opts.source.project(slug);
      busy.add(slug);
      let aboutRead: ReturnType<typeof readAbout> | undefined;
      try {
        // The item and pictures are read from the records and the store, never taken from the page's words.
        aboutRead = about
          ? readAbout(about, { slug, project, board: about.kind === "step" ? await opts.source.board().catch(() => null) : null, cards: about.kind === "card" ? await opts.source.cards({ project: slug }) : [] })
          : undefined;
        if (keys.length && !opts.pictures) throw new OperatorError("unavailable", "Pictures are off on this host.");
        if (keys.some((held) => !opts.pictures!.held(held))) throw new OperatorError("not_found", "A picture has expired or was never added. Add it again.");
      } catch (error) {
        busy.delete(slug);
        throw error;
      }
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableFinished) abort.abort();
      };
      res.on("close", onClose);
      try {
        const plan = candidates();
        // The whole conversation, for where a message goes; the turn itself sees only its topic's record (prepare, below).
        const [thread, cards] = await Promise.all([opts.source.conversation(slug), opts.source.cards({ project: slug })]);
        const visionBrief = opts.source.prepareVisionBrief?.(slug);
        /** Lines for this turn beyond what prepare reads; another agent taking the turn over gets them too. */
        const extras = visionBrief?.lines.length ? [`Vision follow-ups for ${coordinatorName()}. Keep mechanical follow-ups in existing work. Bring portfolio judgment to the normal briefing.`, ...visionBrief.lines] : [];
        const marks: LearnedMark[] = [];
        // Clara's TLDR skin: the whole message is "TLDR", so the turn also gets what needs the operator, what finished and what is stuck.
        // Clara's recap ("Catch me up"): the same snapshot over a longer window, told as the week's story.
        const skin = isTldrAsk(text) ? ("tldr" as const) : isRecapAsk(text) ? ("recap" as const) : undefined;
        let snapshot: string[] | undefined;
        if (skin) {
          const board = await opts.source.board().catch(() => null);
          const since = skin === "recap" ? recapSince(thread, now()) : tldrSince(thread, now());
          if (skin === "recap" && recapScope(text) === "all") {
            // "Catch me up" on every project: the same lists, over each Project the portfolio holds.
            const { projects, unread, allCards } = await readEveryProject(slug, project, cards);
            snapshot = portfolioRecapSnapshot({ projects: projects.map((p) => ({ project: p, approvals: readApprovals(p) })), cards: allCards, board, since, now: now(), unread });
            for (const p of projects) snapshot.push(...(opts.source.milestoneRecap?.(p.slug, since.toISOString()) ?? []).map((line) => `${p.title}: ${line}`));
          } else snapshot = tldrSnapshot({ kind: skin, project, cards, board, since, now: now(), approvals: readApprovals(project) });
          if (skin === "recap") {
            if (recapScope(text) !== "all") snapshot.push(...(opts.source.milestoneRecap?.(slug, since.toISOString()) ?? []));
            // What Arcadia finished without the operator over the window, counted from the triage record; an unread record says so.
            let handled: string | null;
            try {
              handled = handledLine(handledOf(await opts.source.triage?.(since.toISOString())), now());
            } catch {
              handled = handledLine(handledOf(undefined, true), now());
            }
            if (handled) snapshot.push(handled);
          }
        }
        // Kept in the workspace only now, just before the message that cites them is written.
        const pictures = keys.map((held) => {
          const kept = opts.pictures!.keep(slug, held);
          return { key: kept.key, type: kept.type, data: kept.bytes.toString("base64"), ref: pictureRef(kept) };
        });
        const parts: MessagePart[] = [{ kind: "text", text }];
        if (about) parts.push({ kind: "about", about });
        // Every message of the turn knows its thread: what the operator asked about, else where the router files it, else General.
        const zone = project.settings.timeZone ?? "America/Los_Angeles";
        const intent = conversationIntent(text);
        const confirmation = confirmsIdea(text);
        const schedule = opts.source.captureSchedule && readSchedule(text, now(), zone);
        // A reminder or repeating job inside a longer message ("1) fix X 3) remind me Friday at 3 pm to Y"):
        // saved through the same captureSchedule, while Rowan still takes the message's other asks.
        const inside = opts.source.captureSchedule && !schedule && !skin ? scheduleAsks(text, now(), zone) : [];
        const currentThread = about ?? { kind: "topic" as const, id: GENERAL_TOPIC };
        const prior = thread.filter((message) => threadKey(message.about ?? { kind: "topic", id: GENERAL_TOPIC }) === threadKey(currentThread) && message.from.kind !== "system").slice(-2);
        const [original, question] = prior;
        const originalWords = original?.parts.find((part) => part.kind === "text")?.text;
        // The operator answers the one question their last schedule ask got: when it runs, or what a reminder is about.
        const asked = !(schedule && "time" in schedule) && !inside.length && opts.source.captureSchedule && original?.from.kind === "operator" && originalWords && question?.from.kind === "persona"
          ? SCHEDULE_QUESTIONS.find((q) => question.parts.some((part) => part.kind === "text" && part.text.includes(q))) : undefined;
        const followUp = asked && originalWords ? scheduleFollowUp(asked, originalWords, text, now(), zone) : null;
        const followsSchedule = !!followUp;
        const routed = about || skin || schedule || followsSchedule ? null : await routeTurn(slug, text);
        const contextual = routed?.route.by === "follow-up" || routed?.route.by === "reply";
        const selectedWork = about && about.kind !== "topic";
        const feedback = intent === "correction" || intent === "suggestion";
        const relayTarget = about ?? (feedback && routed?.route.sure ? routed.about : undefined);
        const relay = routed?.relay ?? (relayTarget ? workerRelay(relayTarget, project.tasks) : undefined);
        let turnThread: About = about ?? routed?.about ?? { kind: "topic", id: GENERAL_TOPIC };
        const offerInThread = (threadAbout: About) => [...thread].reverse().find((message) =>
          (message.thread?.key ?? (message.about && threadKey(message.about))) === threadKey(threadAbout) && message.parts.some((part) => part.kind === "start-idea")
        )?.parts.find((part) => part.kind === "start-idea");
        const earlierOffer = opts.actions && !routed?.route.question ? offerInThread(turnThread) : undefined;
        const hasThread = threadKey(turnThread) !== GENERAL_KEY;
        const openOffer = earlierOffer && !project.tasks.some((task) => task.conversationIdea?.messageId === earlierOffer.messageId);
        const previousOffer = earlierOffer && (confirmation || (hasThread && openOffer)) ? earlierOffer : undefined;
        const latest = thread.filter((message) => message.from.kind !== "system" && (message.thread?.key ?? threadKey(message.about ?? { kind: "topic", id: GENERAL_TOPIC })) === threadKey(turnThread)).at(-1);
        const accepted = (!previousOffer || (confirmation && !openOffer)) && latest?.from.kind === "persona" && latest.from.persona === persona
          ? acceptedWorkOffer(text, latest.parts.filter((part) => part.kind === "text").map((part) => part.text).join("\n")) : null;
        const continuesWork = intent === "unclear" && hasThread && (contextual || selectedWork) && !previousOffer;
        const workerNote = feedback && !!relay;
        const isIdea = intent === "idea" || (intent === "suggestion" && !workerNote) || (intent === "unclear" && !!pictures.length && !continuesWork);
        const keepIdea = !!opts.actions && !!opts.source.addThread && isIdea && !skin && !schedule && !followsSchedule && !routed?.route.question && !confirmation;
        if (keepIdea && !hasThread) {
          turnThread = (await opts.source.addThread!(slug, { title: ideaTitle(text) })).about;
        }
        /** The tasks verbs started this turn, in order: one takes the turn over; several each get a thread of their own under the reply. */
        const began: string[] = [];
        for (const p of pictures) parts.push({ kind: "picture", project: slug, key: p.key, type: p.type, alt: `Picture the operator added (${p.ref})` });
        // Read before the operator's words are written, so they go in as their words, not as history.
        const { resume, context, memory } = await prepare(slug, project, plan.tryOrder[0], turnThread);
        const said: ConversationMessage = { id: id(), project: slug, at: now().toISOString(), from: { kind: "operator" }, parts, about: turnThread, ...(routed ? { route: routed.route } : {}) };
        await opts.log.append(said);

        res.statusCode = 200;
        res.setHeader("content-type", "text/event-stream; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.setHeader("x-accel-buffering", "no");
        res.flushHeaders?.();
        emit(res, { kind: "said", message: said });

        if (routed?.route.question) {
          const reply: ConversationMessage = { id: id(), project: slug, at: now().toISOString(), from: { kind: "persona", persona }, parts: [{ kind: "text", text: routed.route.question }], about: turnThread, route: routed.route };
          await opts.log.append(reply);
          emit(res, { kind: "reply", message: reply });
          res.end();
          return;
        }

        if (confirmation && previousOffer && !accepted) {
          let part: MessagePart;
          let result: string;
          try {
            const task = await startIdea(slug, previousOffer.messageId);
            part = { kind: "ref", ref: { kind: "task", id: task.taskId } };
            result = task.status === "needs-you" ? "The work is ready for your answer on its card." : "Here’s the work from this idea.";
          } catch (error) {
            part = previousOffer;
            result = error instanceof Error ? error.message : String(error);
          }
          const reply: ConversationMessage = { id: id(), project: slug, at: now().toISOString(), from: { kind: "persona", persona }, parts: [{ kind: "text", text: result }, part], about: turnThread };
          await opts.log.append(reply);
          emit(res, { kind: "reply", message: reply });
          res.end();
          return;
        }

        // Saved before Rowan's turn, so Rowan reads it back and never saves it twice or says Operator can't.
        const savedInside: string[] = [];
        for (const [index, ask] of inside.entries()) {
          try {
            const line = opts.source.captureSchedule?.(slug, index ? `${said.id}:${index}` : said.id, ask.words);
            if (line) savedInside.push(line);
          } catch (error) {
            savedInside.push(`The reminder “${ask.words}” wasn't saved (${error instanceof Error ? error.message : String(error)}).`);
          }
        }
        if (savedInside.length) {
          extras.push(
            `Arcadia already took the reminder or repeating job in this message; your reply will open with what it told the operator: ${savedInside.map((line) => `“${line}”`).join(" ")}`,
            "Don't save it again, repeat it or say you can't do reminders. Answer the message's other asks."
          );
          emit(res, { kind: "delta", text: `${savedInside.join("\n")}\n\n` });
        }
        if (keepIdea) extras.push("This turn is a saved idea. Reply briefly to the idea. Arcadia will offer Start, so don't promise work or mention a task as started.");
        if (accepted) extras.push(`The operator accepted your latest offer in this thread: “${accepted}”. Use their answer as the quote when starting this work.`);
        const verbs = !skin && (intent === "request" || continuesWork || workerNote || accepted) ? opts.actions?.({ slug, operatorWords: text, messageId: said.id, stepCode: aboutRead?.stepCode, about: turnThread, scheduled: savedInside, onLearned: (mark) => void marks.push(mark), onStarted: (taskId) => void (began.includes(taskId) || began.push(taskId)), followUpTaskId: relay?.taskId }) : undefined;
        const actions = workerNote ? verbs?.filter((verb) => verb.name === "tell_worker") : accepted ? verbs?.filter((verb) => verb.name === "start_task") : verbs;
        const turn: CoordinatorTurnInput = {
          slug,
          projectTitle: project.title,
          cwd: project.repoPath,
          text,
          context: [...context, ...extras],
          resume,
          signal: abort.signal,
          // A follow-up keeps every verb ("yes, do that" may start work or save a preference); tell_worker stays on the routed task (followUpTaskId).
          actions,
          skin,
          snapshot,
          memory: memory.lines.length ? memory.lines : undefined,
          about: relay ? [...(aboutRead?.lines ?? []), ...relayLines(relay, actions?.some((action) => action.name === "tell_worker") ?? false)] : aboutRead?.lines.length ? aboutRead.lines : contextual
            ? [`This follows up on the latest exchange in “${thread.find((m) => m.thread?.key === threadKey(turnThread))?.thread?.title ?? threadKey(turnThread)}”. Answer in that context.`]
            : undefined,
          pictures: pictures.length ? pictures.map(({ type, data, ref }) => ({ type, data, ref })) : undefined,
          awayMinutes: awayMinutes(thread, now())
        };
        let scheduled: string | null | undefined;
        let unsaved: string | null = null;
        try {
          if (schedule || followUp) scheduled = opts.source.captureSchedule?.(slug, followUp ? `${original.id}${followUp.index ? `:${followUp.index}` : ""}` : said.id, followUp ? followUp.words : text, followUp?.clarification);
        } catch (error) {
          // The reply has already started, so a failed save is answered in it. The model isn't asked: it could say the job was saved.
          unsaved = `the schedule wasn't saved (${error instanceof Error ? error.message : String(error)})`;
        }
        if (scheduled) emit(res, { kind: "delta", text: scheduled });
        const retarget = async (agent: CoordinatorAgent, fresh?: boolean) => {
          const again = await prepare(slug, project, agent, turnThread, said.id, fresh);
          return { input: { ...turn, resume: again.resume, context: [...again.context, ...extras], memory: again.memory.lines.length ? again.memory.lines : undefined }, hash: again.memory.hash };
        };
        const { final, failed, agent: answeredBy, hash } = scheduled || unsaved ? { final: scheduled ?? "", failed: unsaved, agent: null, hash: undefined } : await run(slug, turnThread, plan, { input: turn, hash: memory.hash }, retarget, (ev) => {
          if (ev.kind === "delta") emit(res, { kind: "delta", text: ev.text });
          else if (ev.kind === "tool") emit(res, { kind: "tool", name: ev.name });
        });
        // One piece of work started this turn takes it over: the words, the reply and the verb's note all live in the new task's thread.
        // Several stay where they were said, and each new thread opens with where it came from (fanOut).
        const turnAbout = began.length === 1 ? await moveInto(slug, said, turnThread, began[0]) : turnThread;
        if (began.length > 1) await fanOut(slug, said, turnThread, began);
        const assignmentParts: MessagePart[] = [];
        if (began.length) {
          const current = await opts.source.project(slug).catch(() => null);
          const tasks = new Map(current?.tasks.map((task) => [task.id, task]));
          const assignments = began.flatMap((id) => {
            const task = tasks.get(id);
            return task ? [recordedAssignment(task, tasks)] : [];
          });
          assignmentParts.push({ kind: "started", tasks: began, assignments });
        }
        if (abort.signal.aborted && !final.trim() && !keepIdea) {
          // What the turn saved still gets its mark, so the operator can see it and undo it.
          await opts.log.append({ id: id(), project: slug, at: now().toISOString(), from: { kind: "system" }, parts: [{ kind: "text", text: `${savedInside.length ? `${savedInside.join("\n")}\n\n` : ""}The operator left before the coordinator answered.` }, ...(marks.length ? [{ kind: "learned" as const, marks }] : []), ...assignmentParts], about: turnAbout });
          return;
        }

        // The persisted Start offer is available even when the model couldn't reply.
        const modelAnswered = !failed && !!final.trim();
        const answered = modelAnswered || keepIdea;
        const replyId = id();
        const cited = modelAnswered ? applied(final.trim(), slug, replyId) : { text: "", marks: [] };
        // What was saved from inside the message leads the reply, failed turn or not.
        const savedLead = savedInside.length ? `${savedInside.join("\n")}\n\n` : "";
        // Moving messages by hand again and again may only propose a Learned note; the operator keeps it or not.
        if (routed) {
          const mark = await proposeRouting(slug, said.id);
          if (mark && !marks.some((m) => m.id === mark.id)) marks.push(mark);
        }
        // Rowan names work, never ids: a known one becomes its thread's name as a link.
        const said_ = answered ? { ...cited, text: nameIds(cited.text, await readNames(opts.source, slug)) } : cited;
        const allMarks = [...marks, ...said_.marks];
        const replyText = keepIdea
          ? [said_.text, previousOffer ? "Added to the existing idea in this thread." : "Saved here. Press Start or ask me to start it when you’re ready."].filter(Boolean).join("\n\n")
          : answered ? said_.text : `The coordinator couldn't answer: ${failed ?? "no reply"}. Try again.`;
        const reply: ConversationMessage = {
          id: replyId,
          project: slug,
          at: now().toISOString(),
          from: answered ? { kind: "persona", persona } : { kind: "system" },
          parts: [
            { kind: "text", text: savedLead + replyText },
            ...(keepIdea && !previousOffer ? [{ kind: "start-idea" as const, messageId: said.id }] : []),
            ...(allMarks.length ? [{ kind: "learned" as const, marks: allMarks }] : []),
            ...outputsPart(modelAnswered ? ownOutputs(slug, said_.text) : []),
            ...assignmentParts
          ],
          about: turnAbout
        };
        await opts.log.append(reply);
        if (modelAnswered && visionBrief && !abort.signal.aborted) opts.source.acknowledgeVisionBrief?.(visionBrief.occurrences);
        recordOutputs(reply);
        // The coordinator has seen up to the operator's words; anything added during its turn is news next time.
        const topic = topicKey(slug, turnThread);
        if (modelAnswered && !scheduled && answeredBy && sessionsOf(answeredBy).get(topic)) sessionsOf(answeredBy).markSeen(topic, said.id, hash);
        // Work this turn started took the turn into its own thread: the session that started it follows, so a follow-up there reaches the session that knows the work.
        if (answeredBy && threadKey(turnAbout) !== threadKey(turnThread)) sessionsOf(answeredBy).move(topic, topicKey(slug, turnAbout));
        if (!res.writableEnded) {
          emit(res, answered ? { kind: "reply", message: reply } : { kind: "error", message: failed ?? "no reply", reply });
          res.end();
        }
      } finally {
        busy.delete(slug);
        res.off("close", onClose);
      }
    },

    async ask(slug, text) {
      // A message from a chat app waits its turn like one from the app.
      const sink = new EventSink();
      const openCards = async () => new Set((await opts.source.cards({ project: slug, open: true }).catch(() => [])).map((card) => card.id));
      const cardsBefore = await openCards();
      // A turn from a chat app has no browser to close it, so a hung turn is closed after askTimeoutMs.
      let timedOut = false;
      const timer = setTimeout(() => ((timedOut = true), sink.close()), opts.askTimeoutMs ?? 600_000);
      try {
        await chat.stream(slug, { text }, {} as IncomingMessage, sink as unknown as ServerResponse);
      } catch (error) {
        if (error instanceof OperatorError && error.code === "conflict") return { busy: true };
        return { failed: error instanceof Error ? error.message : String(error) };
      } finally {
        clearTimeout(timer);
      }
      if (timedOut) return { failed: "the turn ran too long and was stopped. Try again, or ask in the Operator app." };
      const raised = [...(await openCards())].filter((id) => !cardsBefore.has(id)).length;
      const last = [...sink.events].reverse().find((ev) => ev.kind === "reply" || ev.kind === "error");
      if (last?.kind === "reply") return { reply: chatReplyText(last.data.message, raised) || `(${coordinatorName()} sent an empty reply.)` };
      // A failed turn may still have saved a learning or raised a card: say so after the reason.
      const reason = typeof last?.data.message === "string" ? last.data.message : "no reply";
      const kept = last?.data.reply ? chatReplyText({ parts: ((last.data.reply as ConversationMessage).parts ?? []).filter((part) => part.kind !== "text") }, raised) : raised ? chatReplyText({ parts: [] }, raised) : "";
      return { failed: kept ? `${reason}\n${kept}` : reason };
    },

    async report(slug, report) {
      // A report never holds up the operator: with a turn running or waiting, the host tries again later.
      if (busy.has(slug) || lanes.has(slug)) return "busy";
      return inLane(slug, () => chat.reportTurn(slug, report));
    },

    /** A report turn, in its Project's lane. */
    async reportTurn(slug: string, report: CoordinatorReport): Promise<"reported" | "fallback" | "busy"> {
      busy.add(slug);
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), opts.reportTimeoutMs ?? 120_000);
      try {
        const topicAbout = report.about ?? { kind: "topic" as const, id: GENERAL_TOPIC };
        if (report.exact) {
          await opts.log.append({ id: id(), project: slug, at: now().toISOString(), from: { kind: "system" }, parts: [{ kind: "text", text: report.fallback }, ...(report.parts ?? [])], about: topicAbout });
          return "reported";
        }
        const project = await opts.source.project(slug);
        const plan = candidates();
        const { thread, inTopic, resume, context, memory } = await prepare(slug, project, plan.tryOrder[0], topicAbout);
        // Only the verbs that need no operator words (raise_card): a report has no operator message to quote.
        const verbs = opts.actions?.({ slug, operatorWords: "", about: report.about }).filter((verb) => report.verbs?.includes(verb.name));
        let outcome: { final: string; failed: string | null; agent: CoordinatorAgent | null; hash?: string };
        const base: CoordinatorTurnInput = { slug, projectTitle: project.title, cwd: project.repoPath, text: report.text, context, resume, signal: abort.signal, actions: verbs?.length ? verbs : undefined, memory: memory.lines.length ? memory.lines : undefined, awayMinutes: awayMinutes(thread, now()) };
        const retarget = async (agent: CoordinatorAgent, fresh?: boolean) => {
          const again = await prepare(slug, project, agent, topicAbout, undefined, fresh);
          return { input: { ...base, resume: again.resume, context: again.context, memory: again.memory.lines.length ? again.memory.lines : undefined }, hash: again.memory.hash };
        };
        try {
          outcome = await run(slug, topicAbout, plan, { input: base, hash: memory.hash }, retarget);
        } catch (error) {
          outcome = { final: "", failed: error instanceof Error ? error.message : String(error), agent: null };
        }
        const answered = !outcome.failed && !abort.signal.aborted && !!outcome.final.trim();
        const replyId = id();
        const said = answered ? applied(outcome.final.trim(), slug, replyId) : { text: report.fallback, marks: [] };
        const message: ConversationMessage = {
          id: replyId,
          project: slug,
          at: now().toISOString(),
          from: answered ? { kind: "persona", persona } : { kind: "system" },
          parts: reportParts(answered ? ownOutputs(slug, said.text) : [], [{ kind: "text", text: nameIds(said.text, await readNames(opts.source, slug)) }, ...(said.marks.length ? [{ kind: "learned" as const, marks: said.marks }] : []), ...(report.parts ?? [])]),
          about: topicAbout
        };
        await opts.log.append(message);
        recordOutputs(message);
        // It has seen everything up to the report; its own reply is in its session.
        const last = inTopic.at(-1);
        const topic = topicKey(slug, topicAbout);
        if (answered && last && outcome.agent && sessionsOf(outcome.agent).get(topic)) sessionsOf(outcome.agent).markSeen(topic, last.id, outcome.hash);
        return answered ? "reported" : "fallback";
      } finally {
        clearTimeout(timer);
        busy.delete(slug);
      }
    }
  };
  return chat;
}

/** A follow-up in a running task's thread can reach that worker. */
export function relayLines(relay: { taskId: string; title: string }, canTellWorker: boolean): string[] {
  return [
    `This message follows up on the latest exchange about “${relay.title}” (task ${relay.taskId}).`,
    ...(canTellWorker ? ["If the operator asks for a change to this work, pass the words to this running worker with tell_worker, then say in one line what happened. If they ask a question, answer it yourself. Anything else they ask for takes your other verbs as usual."] : [])
  ];
}

function emit(res: ServerResponse, ev: CoordinatorEvent): void {
  if (res.writableEnded) return;
  const { kind, ...data } = ev;
  res.write(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** What happened in the thread after `seenId` (all of the recent window if it isn't there), at most `limit` messages. */
export function unseen(thread: ConversationMessage[], seenId: string | undefined, limit: number): ConversationMessage[] {
  const i = seenId ? thread.findIndex((m) => m.id === seenId) : -1;
  return (i >= 0 ? thread.slice(i + 1) : thread).slice(-limit);
}

/** One conversation message as plain lines for the coordinator; a card says what it asks and how it was answered. */
export function describe(message: ConversationMessage, cards: DecisionCard[]): string[] {
  const who = message.from.kind === "operator" ? "Operator" : message.from.kind === "persona" ? `Coordinator (${message.from.persona})` : "System";
  const lines: string[] = [];
  const words = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ").trim();
  if (words) lines.push(`${who}: ${words}`);
  for (const part of message.parts) {
    if (part.kind === "card") {
      const card = cards.find((c) => c.id === part.cardId);
      if (!card) continue;
      const options = card.options.map((o) => `${o.label} (option id ${o.id})`).join(" / ");
      const answer = card.answer
        ? `answered: ${card.options.find((o) => o.id === card.answer!.optionId)?.label ?? "acknowledged"}${card.answer.note ? ` (note: ${card.answer.note})` : ""}`
        : options
          ? "still open"
          : "for information";
      lines.push(`Card raised: "${card.title}" (card id ${card.id})${options ? `, options ${options}` : ""}; ${answer}.`);
    } else if (part.kind === "ref") {
      const ref = part.ref;
      lines.push(`${who} pointed to ${ref.kind} ${ref.kind === "doc" ? ref.path : ref.id}.`);
    } else if (part.kind === "link") lines.push(`${who} linked ${part.url}.`);
    else if (part.kind === "about") lines.push(`${who} was asking about ${part.about.kind === "step" ? `Focus Board step ${part.about.code}` : `${part.about.kind} ${part.about.id}`}.`);
    else if (part.kind === "picture") lines.push(`${who} added a picture (${pictureRef(part)}).`);
    else if (part.kind === "outputs") lines.push(`Outputs under it: ${part.items.map((o) => `${o.title} (${o.kind}${o.url ? `, ${o.url}` : o.asset ? `, asset:${message.project}/${o.asset}` : ""})`).join("; ")}.`);
  }
  return lines;
}

function answeredLine(card: DecisionCard): string {
  const label = card.options.find((o) => o.id === card.answer?.optionId)?.label ?? "acknowledged";
  return `Operator answered the card "${card.title}": ${label}${card.answer?.note ? ` (note: ${card.answer.note})` : ""}.`;
}

/** A session that held a topic; `full` when it ran out of room, with the input its last turn carried. */
interface Held { agent: CoordinatorAgent; session: string; failed?: true; full?: true; tokens?: number }

/** An agent's words for a session that has no room left for the turn. */
const FULL = /prompt is too long|context[ _](?:window|length)|maximum context|too many tokens|exceeds? the (?:model'?s )?context/i;

/** One topic of one Project's conversation: `<slug>|<thread key>`. Each has its own session. */
export function topicKey(slug: string, about: About): string {
  return `${slug}|${threadKey(about)}`;
}
const topicThread = (topic: string) => topic.slice(topic.indexOf("|") + 1);

/** The thread a message is drawn in. */
const keyOf = (m: ConversationMessage): string => m.thread?.key ?? (m.about ? threadKey(m.about) : GENERAL_KEY);

/**
 * What a fresh session is told of its topic before the topic's messages: that
 * it holds this one topic, the work started in it and the decisions raised
 * for that work. Nothing from the Project's other topics.
 */
export function topicLines(project: Pick<LoopProject, "title" | "tasks">, about: About, messages: ConversationMessage[], cards: DecisionCard[]): string[] {
  const key = threadKey(about);
  const title = messages.find((m) => m.thread?.key === key)?.thread?.title ?? (key === GENERAL_KEY ? "General" : key);
  const lines = [`This session holds one topic of the ${project.title} conversation, “${title}”. What follows is that topic's own record; other topics have sessions of their own.`];
  const taskIds = new Set<string>(about.kind === "task" ? [about.id] : []);
  const shown = new Set<string>();
  for (const m of messages) {
    for (const part of m.parts) {
      if (part.kind === "started") for (const t of part.tasks) taskIds.add(t);
      else if (part.kind === "ref" && part.ref.kind === "task") taskIds.add(part.ref.id);
      else if (part.kind === "card") shown.add(part.cardId);
    }
  }
  for (const task of project.tasks.filter((t) => taskIds.has(t.id))) lines.push(`Work in this topic: “${task.title}” (task ${task.id}), ${task.status}.`);
  for (const card of cards.filter((c) => !shown.has(c.id) && ((about.kind === "card" && c.id === about.id) || (c.taskId !== null && taskIds.has(c.taskId))))) {
    const answer = card.answer ? `answered: ${card.options.find((o) => o.id === card.answer!.optionId)?.label ?? "acknowledged"}${card.answer.note ? ` (note: ${card.answer.note})` : ""}` : card.options.length ? "still open" : "for information";
    lines.push(`Decision in this topic: "${card.title}" (card id ${card.id}); ${answer}.`);
  }
  return lines;
}

interface HeldSession { session: string; project: string; thread: string; seen?: string; memory?: string; tokens?: number }

/**
 * Per topic of a Project: the runtime's session id, so the topic resumes
 * across turns and restarts, the last message it saw, so a resumed turn is
 * told what was added since, and how much input its last turn carried, so a
 * full one is replaced before it runs out. A file written before topics had
 * sessions holds one per Project; each becomes that Project's General topic.
 */
class SessionMap {
  private readonly map = new Map<string, HeldSession>();
  private readonly file: string | null;

  constructor(dir?: string, runtime?: string) {
    this.file = dir ? join(dir, runtime ? `coordinator-sessions.${runtime.replace(/[^a-z0-9-]/gi, "")}.json` : "coordinator-sessions.json") : null;
    if (this.file && existsSync(this.file)) {
      try {
        for (const [k, v] of Object.entries(JSON.parse(readFileSync(this.file, "utf8")) as Record<string, unknown>)) {
          const topic = k.includes("|") ? k : `${k}|${GENERAL_KEY}`;
          const project = topic.slice(0, topic.indexOf("|"));
          const thread = topicThread(topic);
          if (typeof v === "string") this.map.set(topic, { session: v, project, thread });
          else if (v && typeof (v as { session?: unknown }).session === "string") {
            const { seen, memory, tokens } = v as { seen?: unknown; memory?: unknown; tokens?: unknown };
            this.map.set(topic, {
              session: (v as { session: string }).session,
              project,
              thread,
              seen: typeof seen === "string" ? seen : undefined,
              memory: typeof memory === "string" ? memory : undefined,
              tokens: typeof tokens === "number" && Number.isFinite(tokens) ? tokens : undefined
            });
          }
        }
      } catch {
        // A damaged file only costs resumption; topics start fresh from their records.
      }
    }
  }

  get(topic: string): string | undefined {
    return this.map.get(topic)?.session;
  }
  seen(topic: string): string | undefined {
    return this.map.get(topic)?.seen;
  }
  set(topic: string, session: string): void {
    const cur = this.map.get(topic);
    if (cur?.session === session) return;
    // A new session hasn't seen anything yet; markSeen follows its first reply.
    this.map.set(topic, { session, project: topic.slice(0, topic.indexOf("|")), thread: topicThread(topic) });
    this.save();
  }
  /** The hash of the docs index the session last saw (memory.ts). */
  memory(topic: string): string | undefined {
    return this.map.get(topic)?.memory;
  }
  tokens(topic: string): number | undefined {
    return this.map.get(topic)?.tokens;
  }
  setTokens(topic: string, tokens: number): void {
    const cur = this.map.get(topic);
    if (!cur || cur.tokens === tokens) return;
    this.map.set(topic, { ...cur, tokens });
    this.save();
  }
  markSeen(topic: string, id: string, memory?: string): void {
    const cur = this.map.get(topic);
    if (!cur) return;
    this.map.set(topic, { ...cur, seen: id, ...(memory ? { memory } : {}) });
    this.save();
  }
  /** The topic's session now holds another thread (the task its turn started); one already there is kept. */
  move(from: string, to: string): void {
    const cur = this.map.get(from);
    if (!cur || this.map.has(to)) return;
    this.map.delete(from);
    this.map.set(to, { ...cur, project: to.slice(0, to.indexOf("|")), thread: topicThread(to) });
    this.save();
  }
  delete(topic: string): void {
    if (this.map.delete(topic)) this.save();
  }
  private save(): void {
    if (!this.file) return;
    const dir = join(this.file, "..");
    mkdirSync(dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.map), null, 2));
    renameSync(tmp, this.file);
  }
}

/** A runtime with no model behind it: streams a canned reply. For dev and tests. */
export function createEchoRuntime(opts: { delayMs?: number } = {}): CoordinatorRuntime {
  const delay = opts.delayMs ?? 25;
  return {
    async *turn(input) {
      yield { kind: "session", id: `echo-${input.slug}` };
      yield { kind: "tool", name: "Read" };
      const seen = [input.about?.length ? `You're asking about this: ${input.about[0]}` : "", input.pictures?.length ? `I got ${input.pictures.length} picture${input.pictures.length === 1 ? "" : "s"} (${input.pictures.map((p) => p.ref).join(", ")}).` : ""].filter(Boolean).join(" ");
      const reply = `Echo coordinator for ${input.projectTitle}. You said: "${input.text}".${seen ? ` ${seen}` : ""} No model is connected in this mode, so nothing was read or changed.`;
      let sent = "";
      for (const word of reply.split(/(?<= )/)) {
        if (input.signal.aborted) return;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        sent += word;
        yield { kind: "delta", text: word };
      }
      yield { kind: "done", text: sent };
    }
  };
}

/** A report's parts with Rowan's own outputs merged into the worker's outputs part: one Outputs list per message, each output once. */
export function reportParts(own: Output[], parts: MessagePart[]): MessagePart[] {
  const items: Output[] = [];
  for (const part of parts) if (part.kind === "outputs") for (const item of part.items) if (!items.some((o) => o.id === item.id)) items.push(item);
  for (const item of own) if (!items.some((o) => o.id === item.id || (o.asset !== undefined && o.asset === item.asset))) items.push(item);
  return [...parts.filter((part) => part.kind !== "outputs"), ...outputsPart(items)];
}
