/**
 * Move between Projects (docs/design/one-conversation): the operator's message
 * and the replies that answered it leave one Project's conversation and join
 * another's, in one step, with no copy left behind. A Move between threads of
 * one Project stays a mark in threads.jsonl (threads.ts); a Move between
 * Projects changes where the words are stored, because each Project's
 * coordinator reads only its own conversation.
 *
 * Only a plain exchange moves. One that raised a card, started work or sent a
 * worker an instruction stays: that work belongs to its Project, and moving
 * the words would not move it.
 */
import { OperatorError, type ConversationMessage } from "./operator.ts";
import { checkThreadKey, foldMarks, parseThreadKey, topicId, topicTitle, withThreads, type ThreadContext, type ThreadEvent, type ThreadKey } from "./threads.ts";

/** POST /projects/:slug/messages/:id/move: which Project, and optionally which of its threads (else a new topic). */
export interface MessageMoveInput {
  to: string;
  key?: ThreadKey;
}

export interface MessageMoved {
  project: string;
  key: ThreadKey;
  title: string;
  /** The operator's message first, then the replies that went with it. */
  ids: string[];
  /** Where it was, for Undo: the same verb with these. */
  from: { project: string; key: ThreadKey };
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function checkMessageMove(body: unknown): MessageMoveInput {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.to !== "string" || !SLUG.test(b.to) || b.to.length > 64) throw new OperatorError("invalid", "to must be a Project");
  if (b.key !== undefined && typeof b.key !== "string") throw new OperatorError("invalid", "key must be a thread");
  return { to: b.to, ...(typeof b.key === "string" ? { key: checkThreadKey(b.key) } : {}) };
}

/** What a message moved here came with. Its new Project's own messages can sit between them, so time order can't say. */
function movedTogether(messages: ConversationMessage[], saidId: string): Set<string> | null {
  const ids = messages.find((m) => m.id === saidId)?.projectMove?.ids;
  return ids ? new Set(ids) : null;
}

/** The operator's message and what answered it in its thread, up to the operator's next message. */
export function pairIds(messages: ConversationMessage[], saidId: string): string[] {
  const i = messages.findIndex((m) => m.id === saidId);
  if (i < 0) return [saidId];
  const together = movedTogether(messages, saidId);
  if (together) return [saidId, ...messages.filter((m) => m.id !== saidId && together.has(m.id)).map((m) => m.id)];
  const key = messages[i].thread?.key;
  const ids = [saidId];
  for (const m of messages.slice(i + 1)) {
    if (m.from.kind === "operator") break;
    if (m.from.kind === "persona" && (!key || !m.thread || m.thread.key === key)) ids.push(m.id);
  }
  return ids;
}

/**
 * Everything that answered the operator's message, in any thread, up to their
 * next message. For one moved here it is what came with it, and any
 * instruction it sent since: the rest belongs to the Project it joined.
 */
export function answersTo(messages: ConversationMessage[], saidId: string): ConversationMessage[] {
  const i = messages.findIndex((m) => m.id === saidId);
  if (i < 0) return [];
  const together = movedTogether(messages, saidId);
  if (together) return messages.filter((m) => m.id !== saidId && (together.has(m.id) || m.workerInstruction?.messageId === saidId));
  const out: ConversationMessage[] = [];
  for (const m of messages.slice(i + 1)) {
    if (m.from.kind === "operator") break;
    out.push(m);
  }
  return out;
}

/**
 * Why this exchange can't leave its Project, or null when it can. `answers`
 * is every reply to the message in any thread: work it started is often
 * announced in the new task's own thread, not beside the message.
 */
export function moveRefusal(pair: ConversationMessage[], ctx: Pick<ThreadContext, "tasks">, title: string, answers: ConversationMessage[] = []): string | null {
  const ids = new Set(pair.map((m) => m.id));
  const all = [...pair, ...answers];
  // Older hosts announce a start as a note that points at the new task.
  const started = (m: ConversationMessage) => m.parts.some((p) => p.kind === "started" || (p.kind === "ref" && p.ref.kind === "task" && m.from.kind !== "operator"));
  if (all.some(started) || ctx.tasks.some((t) => t.conversationIdea && ids.has(t.conversationIdea.messageId))) {
    return `This started work in ${title}. It stays there; say what should change in ${title}.`;
  }
  if (all.some((m) => m.workerInstruction?.messageId === pair[0]?.id) || pair.some((m) => m.workerInstruction)) return `This sent an instruction to work in ${title}. It stays there.`;
  // The coordinator announces a card it raised as a system note beside its reply, not in it.
  const carded = (m: ConversationMessage) => m.parts.some((p) => p.kind === "card");
  if (pair.some((m) => m.id.startsWith("schedule-") || carded(m)) || answers.some((m) => m.from.kind === "system" && carded(m))) return `This raised a card in ${title}. It stays there.`;
  return null;
}

/**
 * The verb, written once for every source (the loop host's files and the
 * fixtures' memory). `transfer` writes the moved messages to the target and
 * takes them out of the source; it must leave no copy in the source.
 */
export function messageMover(deps: {
  read(slug: string): Promise<Omit<ThreadContext, "marks">>;
  title(slug: string): Promise<string>;
  events(): ThreadEvent[];
  append(event: ThreadEvent): void;
  now(): string;
  transfer(from: string, to: string, moved: ConversationMessage[]): void;
}) {
  return async (slug: string, messageId: string, input: MessageMoveInput): Promise<MessageMoved> => {
    if (input.to === slug) throw new OperatorError("invalid", "It is already in this Project. Move it to another thread instead.");
    const [here, there, fromTitle] = await Promise.all([deps.read(slug), deps.read(input.to), deps.title(slug)]);
    const placed = withThreads(here.messages, { ...here, marks: foldMarks(deps.events(), slug) });
    const said = placed.find((m) => m.id === messageId);
    if (!said) throw new OperatorError("not_found", "No such message in this Project.");
    if (said.from.kind !== "operator") throw new OperatorError("invalid", "Move your own message; its reply goes with it.");
    const previous = said.projectMove;
    const undo = previous && previous.from.project === input.to && previous.from.key === input.key;
    // A move cut off halfway left its copy there: finish that one, so a reply that came since stays here.
    const begun = there.messages.find((m) => m.id === messageId)?.projectMove;
    const ids = undo ? previous.ids : begun?.from.project === slug ? begun.ids : pairIds(placed, messageId);
    const pair = ids.map((id) => here.messages.find((m) => m.id === id)).filter((m): m is ConversationMessage => !!m);
    if (undo && pair.length !== ids.length) throw new OperatorError("conflict", "Some messages from this move are no longer here.");
    const refused = moveRefusal(pair, here, fromTitle, answersTo(placed, messageId));
    if (refused) throw new OperatorError("conflict", refused);

    const marks = foldMarks(deps.events(), input.to);
    let key = input.key;
    if (!key) {
      const words = said.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ");
      const title = topicTitle(words);
      const taken = new Set([...marks.topics.keys(), ...withThreads(there.messages, { ...there, marks }).map((m) => m.thread!.key)]);
      key = `topic:${topicId(title, (k) => taken.has(k))}`;
      deps.append({ kind: "topic", at: deps.now(), project: input.to, key, title });
    }
    const about = parseThreadKey(key)!;
    const from = { project: slug, key: said.thread?.key ?? key };
    // The words go as they were; what pointed into the old Project (its item, its routing question) does not.
    const moved = pair.map(({ route: _route, thread: _thread, projectMove: _projectMove, ...m }): ConversationMessage => ({
      ...m,
      project: input.to,
      about,
      // Back where it began, it is an ordinary exchange again: a reply that comes later belongs to it.
      ...(m.id === messageId && (!undo || previous.onward) ? { projectMove: { from, ids, ...(previous && !undo ? { onward: true as const } : {}) } } : {}),
      parts: m.parts.filter((p) => p.kind !== "about")
    }));
    deps.transfer(slug, input.to, moved);
    // A mark in the target too, so an older mark there (from an earlier move) never pulls it elsewhere.
    for (const id of ids) deps.append({ kind: "move", at: deps.now(), project: input.to, messageId: id, to: key });
    const after = await deps.read(input.to);
    const title = withThreads(after.messages, { ...after, marks: foldMarks(deps.events(), input.to) }).find((m) => m.id === messageId)?.thread?.title ?? key;
    return { project: input.to, key, title, ids, from };
  };
}
