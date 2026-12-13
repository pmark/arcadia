import { useEffect, useRef, useState } from "react";
import type { ConversationMessage, DecisionCard, OperatorSource, Persona, PersonaId } from "../contract/operator.ts";
import { listThreads, noMarks, threadKey, type ThreadSummary } from "../contract/threads.ts";
import type { FlowPr } from "../contract/prFlow.ts";
import { useBump, useOverHttp, useRead, useSource } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { useTalk, useTurn } from "../client/talk.tsx";
import { usePrFlow } from "../client/prFlow.ts";
import { setUi, uiNow, useUi, type Arrival } from "../client/ui.ts";
import { AskBox } from "../components/AskBox.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { ThreadCard } from "../components/ThreadCard.tsx";
import { CloseGlyph } from "../components/VoiceDock.tsx";
import { Failed, Reading } from "../components/Reading.tsx";
import { ageWords, asks, findThreads, kindWord, roomPage, roomThreads, ROOM_FIRST, ROOM_MAX, ROOM_STEP, seenMark, threadGroups } from "../design/room.ts";
import { Message, Streaming } from "./Conversation.tsx";
import type { FullProject } from "./Project.tsx";

/**
 * The room (room/design.md): the head, then a condensed list of threads that
 * shows only what needs the operator or is still going on, then the
 * composer. The only messages on the page are the pair just sent and
 * answered; the whole conversation is under Views > History.
 *
 * The first thread with a question opens in place as its card; answer it and
 * the next one opens. Opening a thread marks it seen (for every client); a
 * finished thread leaves once seen, with an undo. Words that describe the
 * interface ("Threads", "Needs you", "All threads") are accessible names
 * only: what shows is the work itself.
 */
export function Room({ project, people }: { project: FullProject; people: Persona[] }) {
  const slug = project.slug;
  const messages = useRead(`convo:${slug}`, (s) => s.conversation(slug));
  const cards = useRead(`cards:${slug}`, (s) => s.cards({ project: slug }));
  const threads = useRead(`threads:${slug}`, (s) => readThreads(s, slug, project));
  if (!threads.data) return threads.state === "error" ? <Failed error={threads.error} /> : <Reading what="the room" />;
  return <RoomView project={project} people={people} threads={threads.data} messages={messages.data} cards={cards.data ?? []} />;
}

/** The room drawn from what was read: every thread of the Project, its messages (once read) and its cards. */
export function RoomView({
  project,
  people,
  threads: summaries,
  messages: said,
  cards,
  before
}: {
  project: FullProject;
  people: Persona[];
  threads: ThreadSummary[];
  messages: ConversationMessage[] | undefined;
  cards: DecisionCard[];
  /** Ids already said when the room opened; by default, the first messages read. */
  before?: string[];
}) {
  const slug = project.slug;
  const source = useSource();
  const bump = useBump();
  const { view: prs, act } = usePrFlow();
  const { error } = useTalk();
  const coordinator = useCoordinatorStatus(useOverHttp());
  const pending = useTurn(slug, said);
  const [open, setOpen] = useState<string | null>(null);
  // The row the open thread holds while open (design/room.ts roomThreads).
  const [openAt, setOpenAt] = useState<number | null>(null);
  const [limit, setLimit] = useState(ROOM_FIRST);
  const [all, setAll] = useState(false);
  const [undo, setUndo] = useState<ThreadSummary | null>(null);
  const [merging, setMerging] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);

  // What was already said when the room opened: anything newer from the operator is the pair just routed.
  const known = useRef<Set<string> | null>(before ? new Set(before) : null);
  if (!known.current && said) known.current = new Set(said.map((m) => m.id));

  // Arriving from a step's or card's ask box: open its thread.
  const { arrival } = useUi();
  const here = arrival?.slug === slug ? arrival : null;
  const landed = useRef<Arrival | null>(null);
  useEffect(() => {
    if (!here || landed.current === here) return;
    landed.current = here;
    const key = threadKey(here.about);
    setOpen(key);
    setOpenAt(placeFor(key));
  }, [here]);
  // The way back is for this visit: leaving the room drops it (deferred, so a development remount keeps it).
  useEffect(() => {
    window.clearTimeout(leaving);
    return () => {
      leaving = window.setTimeout(() => {
        if (uiNow().arrival?.slug === slug) setUi({ arrival: null });
      }, 0);
    };
  }, [slug]);

  const byKey = new Map(summaries.map((t) => [t.key, t]));

  // Opening marks seen; a finished thread is put away too, and leaves when it closes.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!open || seen.current === open || !source.markThreadSeen) return;
    const t = byKey.get(open);
    if (!t) return;
    // Opened before it was listed: hold its row now, before the seen mark moves it.
    if (openAt === null) setOpenAt(placeFor(open));
    seen.current = open;
    void source.markThreadSeen(slug, open, seenMark(t)).then(bump, () => {});
  });

  const toggle = (t: ThreadSummary) => {
    const closing = open === t.key;
    const shut = closing ? t : open ? byKey.get(open) : undefined;
    // A finished thread leaves the list as it closes: say which, with a way to put it back.
    if (shut?.done && source.unmarkThreadSeen) setUndo(shut);
    seen.current = null;
    setOpen(closing ? null : t.key);
    setOpenAt(closing ? null : placeFor(t.key));
  };
  const putBack = (t: ThreadSummary) => {
    setUndo(null);
    void source.unmarkThreadSeen?.(slug, t.key).then(bump, () => {});
  };

  // The row a thread holds while open (design/room.ts roomThreads): the row it
  // is drawn at, counted without an open thread that leaves as it closes; one
  // not on screen comes up to the first row its block allows; one not listed
  // yet is placed once it is (the seen effect above).
  const placeFor = (key: string): number | null => {
    const leaving = open && open !== key && !roomThreads(summaries).some((x) => x.key === open) ? open : null;
    const drawn = rows.filter((x) => x.key !== leaving);
    const i = drawn.findIndex((x) => x.key === key);
    if (i >= 0 && i < page.shown) return i;
    return byKey.has(key) ? 0 : null;
  };

  const cardsById = new Map(cards.map((c) => [c.id, c]));
  const rows = roomThreads(summaries, open, openAt);
  const page = roomPage(rows.length, limit);
  // The open thread is always drawn, even when the questions above it fill the rows shown (up to ROOM_MAX).
  const shown = Math.min(Math.max(page.shown, open ? rows.findIndex((t) => t.key === open) + 1 : 0), Math.max(page.shown, ROOM_MAX));
  const more = Math.max(0, Math.min(ROOM_STEP, Math.min(rows.length, ROOM_MAX) - shown));
  // The first question opens in place as its card; an open thread is drawn as its row and messages instead.
  const firstAsk = rows.find((t) => t.key !== open && asks(t) && t.openCardId && cardsById.get(t.openCardId) && !cardsById.get(t.openCardId)!.answer);
  const calm = !rows.some((t) => t.needsYou);
  const working = [...new Set(project.tasks.filter((t) => t.status === "running").map((t) => t.persona))];
  const coordinatorId: PersonaId = coordinator.persona ?? "rowan";
  const coordinatorName = people.find((p) => p.id === coordinatorId)?.name ?? "Rowan";
  const openThread = open ? byKey.get(open) : undefined;

  const mergeFor = (t: ThreadSummary): FlowPr | null => {
    if (!prs.on) return null;
    const taskId = t.about.kind === "task" ? t.about.id : t.about.kind === "card" ? cardsById.get(t.about.id)?.taskId : null;
    const task = taskId ? project.tasks.find((x) => x.id === taskId) : undefined;
    const urls = new Set((task?.pendingMerges ?? []).map(samePr));
    return prs.prs.find((pr) => pr.move === "merge" && urls.has(samePr(pr.url))) ?? null;
  };
  const merge = async (pr: FlowPr) => {
    setMerging(pr.url);
    setMergeError(null);
    try {
      const r = await act({ move: "merge", repo: pr.repo, number: pr.number, headSha: pr.headSha });
      if (!r.ok) setMergeError(r.line);
      bump();
    } catch (e) {
      setMergeError(e instanceof Error ? e.message : String(e));
    } finally {
      setMerging(null);
    }
  };

  const routed = routedPair(said ?? [], known.current, pending?.said ?? null, pending?.reply ?? null);
  const routedKey = routed.said ? (routed.said.thread?.key ?? (routed.said.about ? threadKey(routed.said.about) : null)) : null;
  const routedTitle = routed.said?.thread?.title ?? (routedKey ? byKey.get(routedKey)?.title : undefined) ?? "General";

  return (
    <div className="room">
      {here && (
        <p className="arrival row-tight panel">
          <a className="row-tight grow" href={here.back} onClick={() => setUi({ arrival: null })}>
            <BackGlyph />
            <span>
              <span className="sr-only">Back to </span>
              {here.label}
            </span>
          </a>
          <button type="button" className="btn btn-quiet" aria-label="Dismiss, stay here" title="Stay here" onClick={() => setUi({ arrival: null })}>
            <CloseGlyph />
          </button>
        </p>
      )}

      <section className="room-threads panel" aria-labelledby={`threads-${slug}`}>
        <h2 id={`threads-${slug}`} className="sr-only">
          Threads, {shown} of {rows.length}
        </h2>
        {calm && (
          <p className="room-calm row-tight">
            {working.map((id) => (
              <Insignia key={id} persona={id} size="md" plate people={people} />
            ))}
            <span>Nothing needs you</span>
          </p>
        )}
        <ol className="thread-list" role="list">
          {rows.slice(0, shown).map((t) =>
            firstAsk && t.key === firstAsk.key ? (
              <li key={t.key} className="thread-item" data-asks="">
                <ThreadCard card={cardsById.get(t.openCardId!)!} asker={askerOf(t, cardsById.get(t.openCardId!)!, project)} people={people} />
              </li>
            ) : (
              <li key={t.key} className="thread-item" data-asks={asks(t) ? "" : undefined}>
                <ThreadRow t={t} people={people} open={open === t.key} onToggle={() => toggle(t)} merge={mergeFor(t)} merging={merging} onMerge={(pr) => void merge(pr)} />
                {open === t.key && (
                  <ThreadMessages t={t} messages={(said ?? []).filter((m) => m.thread?.key === t.key)} project={project} people={people} cards={cardsById} />
                )}
              </li>
            )
          )}
        </ol>
        {mergeError && (
          <p className="t-small" role="alert">
            {mergeError}
          </p>
        )}
        <div className="row-tight room-list-foot">
          {more > 0 && (
            <button type="button" className="btn btn-quiet room-more" onClick={() => setLimit((n) => n + ROOM_STEP)} aria-label={`Show ${more} more threads`}>
              <ChevronGlyph />
              <span>{more}</span>
            </button>
          )}
          <span className="grow" />
          {undo && (
            <span className="row-tight room-undo" role="status">
              <span className="room-undo-title">{undo.title}</span>
              <button type="button" className="btn btn-quiet" onClick={() => putBack(undo)} aria-label={`Undo: put ${undo.title} back`}>
                <UndoGlyph />
              </button>
            </span>
          )}
          <button type="button" className="btn btn-quiet room-all" aria-haspopup="dialog" aria-expanded={all} onClick={() => setAll(true)} aria-label={`All threads, ${summaries.length}`}>
            <ListGlyph />
          </button>
        </div>
      </section>

      {routed.said && (
        <section className="room-routed stack" aria-label={`Sent to ${routedTitle}`}>
          <button
            type="button"
            className="ref room-routed-to"
            onClick={() => routedKey && byKey.get(routedKey) && toggle(byKey.get(routedKey)!)}
            aria-label={`Sent to ${routedTitle}: open it`}
          >
            <RouteGlyph />
            <span>{routedTitle}</span>
          </button>
          <ol className="msgs" role="list">
            <Message message={routed.said} project={project} people={people} cards={cardsById} anchor={false} />
            {routed.reply && <Message message={routed.reply} project={project} people={people} cards={cardsById} anchor={false} />}
            {pending && !pending.reply && pending.said?.id === routed.said.id && <Streaming pending={pending} persona={coordinatorId} people={people} />}
          </ol>
        </section>
      )}

      <div className="room-composer">
        <AskBox
          slug={slug}
          about={openThread?.about ?? null}
          name={coordinatorName}
          projectTitle={project.title}
          label={`Talk to ${coordinatorName}${openThread ? ` about ${openThread.title}` : ""}`}
        />
      </div>
      {error?.slug === slug && <Failed error={error.error} />}

      {all && (
        <AllThreads
          threads={summaries}
          people={people}
          onClose={() => setAll(false)}
          onPick={(t) => {
            setAll(false);
            seen.current = null;
            setOpen(t.key);
            setOpenAt(placeFor(t.key));
          }}
        />
      )}
    </div>
  );
}

let leaving = 0;

/** Every thread of the Project, cleared ones too; a host without threads gets them worked out here, with no marks. */
async function readThreads(s: OperatorSource, slug: string, project: FullProject): Promise<ThreadSummary[]> {
  if (!s.threads) {
    const [messages, cards] = await Promise.all([s.conversation(slug), s.cards({ project: slug })]);
    return listThreads({ messages, tasks: project.tasks, cards, marks: noMarks() }, { all: true, limit: 100 }).threads;
  }
  const out: ThreadSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const p = await s.threads(slug, { all: true, limit: 100, cursor });
    out.push(...p.threads);
    if (!p.next) break;
    cursor = p.next;
  }
  return out;
}

/** The operator's newest message since the room opened (or the one in flight), and the answer in its thread. */
export function routedPair(messages: ConversationMessage[], known: Set<string> | null, said: ConversationMessage | null, reply: ConversationMessage | null): { said: ConversationMessage | null; reply: ConversationMessage | null } {
  const stored = said ? (messages.find((m) => m.id === said.id) ?? said) : known ? [...messages].reverse().find((m) => m.from.kind === "operator" && !known.has(m.id)) ?? null : null;
  if (!stored) return { said: null, reply: null };
  if (reply) return { said: stored, reply: messages.find((m) => m.id === reply.id) ?? reply };
  const i = messages.findIndex((m) => m.id === stored.id);
  const answer = i < 0 ? undefined : messages.slice(i + 1).find((m) => m.from.kind !== "operator" && (!stored.thread || !m.thread || m.thread.key === stored.thread.key));
  return { said: stored, reply: answer ?? null };
}

function askerOf(t: ThreadSummary, card: DecisionCard, project: FullProject): PersonaId {
  return (card.taskId ? project.tasks.find((x) => x.id === card.taskId)?.persona : undefined) ?? t.who ?? "rowan";
}

const samePr = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();

/**
 * One thread in 52 units: who (an 18-unit insignia plate), what, its age and
 * a dot. The title is bold while unseen; amber only where a question waits.
 * Merge is the only action a row carries.
 */
export function ThreadRow({
  t,
  people,
  open = false,
  onToggle,
  merge = null,
  merging = null,
  onMerge,
  now = Date.now()
}: {
  t: ThreadSummary;
  people: Persona[];
  open?: boolean;
  onToggle: () => void;
  merge?: FlowPr | null;
  merging?: string | null;
  onMerge?: (pr: FlowPr) => void;
  now?: number;
}) {
  const who: PersonaId = t.who ?? "rowan";
  const name = people.find((p) => p.id === who)?.name ?? who[0].toUpperCase() + who.slice(1);
  const age = ageWords(t.lastAt, now);
  const state = asks(t) ? "Needs you" : t.unseen > 0 ? `${t.unseen} unseen` : t.done ? "done" : "";
  return (
    <div className="thread-row" data-unseen={t.unseen > 0 ? "" : undefined} data-asks={asks(t) ? "" : undefined} data-open={open ? "" : undefined}>
      <button
        type="button"
        className="thread-open"
        aria-expanded={open}
        onClick={onToggle}
        aria-label={`${kindWord(t.about)}: ${t.title}, ${name}${age ? `, ${age} ago` : ""}${state ? `, ${state}` : ""}`}
      >
        <Insignia persona={who} size="xs" plate people={people} />
        <span className="thread-title">{t.title}</span>
        {age && <span className="thread-age t-small">{age}</span>}
        <span className="thread-dot" data-on={t.needsYou ? "" : undefined} aria-hidden="true" />
      </button>
      {merge && onMerge && (
        <button type="button" className="btn thread-merge" disabled={merging === merge.url} onClick={() => onMerge(merge)} aria-label={`Merge ${merge.title}`}>
          Merge
        </button>
      )}
    </div>
  );
}

/** An opened thread's messages, oldest first, right under its row. */
function ThreadMessages({ t, messages, project, people, cards }: { t: ThreadSummary; messages: ConversationMessage[]; project: FullProject; people: Persona[]; cards: Map<string, DecisionCard> }) {
  // A question still open in it is drawn once, as its card at the top, not again where it was raised.
  const open = t.openCardId ? cards.get(t.openCardId) : undefined;
  const rest = open ? new Map([...cards].filter(([id]) => id !== open.id)) : cards;
  if (messages.length === 0 && !open) return null;
  return (
    <div className="thread-body stack">
      {open && <ThreadCard card={open} asker={askerOf(t, open, project)} people={people} />}
      {messages.length > 0 && (
        <ol className="msgs thread-msgs" role="list">
          {messages.map((m) => (
            <Message key={m.id} message={m} project={project} people={people} cards={rest} anchor={false} />
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * Every thread, as a sheet on a phone and a pane on a desk: ▲ N, Today,
 * Earlier, waiting N, done N; a search and a way back. No title: its name is
 * for screen readers.
 */
export function AllThreads({ threads, people, onClose, onPick }: { threads: ThreadSummary[]; people: Persona[]; onClose: () => void; onPick: (t: ThreadSummary) => void }) {
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    field.current?.focus();
    return () => back?.focus?.();
  }, []);
  const groups = threadGroups(findThreads(threads, query));
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div
        className="sheet stack threads-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="All threads"
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <div className="row-tight threads-sheet-head">
          <button type="button" className="btn btn-quiet" onClick={onClose} aria-label="Back to the room">
            <BackGlyph />
          </button>
          <label className="sr-only" htmlFor="threads-find">
            Find a thread
          </label>
          <input id="threads-find" ref={field} className="field grow" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {groups.map((g) => (
          <section key={g.key} className="stack-tight threads-group" aria-label={g.name}>
            <p className="t-small threads-group-word" aria-hidden="true">
              {g.key === "asks" && <span className="threads-group-ask">▲ </span>}
              {g.word}
            </p>
            <ol className="thread-list" role="list">
              {g.threads.map((t) => (
                <li key={t.key} className="thread-item" data-asks={asks(t) ? "" : undefined}>
                  <ThreadRow t={t} people={people} onToggle={() => onPick(t)} />
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}

function BackGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 6 L8 10.5 L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** ≡ : every thread. */
function ListGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4 H13.5 M2.5 8 H13.5 M2.5 12 H13.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function UndoGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.5 3 L2.5 6 L5.5 9 M2.5 6 H10 Q13.5 6 13.5 9.5 Q13.5 13 10 13 H6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** → : where the words just sent went. */
function RouteGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 8 H13 M9 4 L13 8 L9 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
