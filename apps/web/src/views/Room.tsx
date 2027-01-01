import { useWorkPriority } from "../components/WorkPriority.tsx";
import { sharedView } from "../design/sharedNext.ts";
import { withoutCode } from "../design/titles.ts";
import { useEffect, useRef, useState } from "react";
import { isOpenCard, type About, type ConversationMessage, type DecisionCard, type Persona, type PersonaId } from "../contract/operator.ts";
import { threadKey, type ThreadSummary } from "../contract/threads.ts";
import { readThreads, threadsKey } from "../client/threads.ts";
import { go, href, type ThreadSheet } from "../client/router.ts";
import { threadGlyph, threadOfCard } from "../design/thread.ts";
import { STATUS_WORD } from "../design/status.ts";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { ThreadView } from "./ThreadView.tsx";
import type { FlowPr } from "../contract/prFlow.ts";
import { useBump, useOverHttp, useRead, useSource } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { useTalk, useTurn } from "../client/talk.tsx";
import { usePrFlow } from "../client/prFlow.ts";
import { setUi, uiNow, useUi, type Arrival } from "../client/ui.ts";
import { AskBox, returnWord } from "../components/AskBox.tsx";
import { COMPOSER_ABOUT, focusWhenClear, returnFrom, type ComposerAbout } from "../client/composer.ts";
import { DraftPanel } from "../components/DraftPanel.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { ThreadCard } from "../components/ThreadCard.tsx";
import { Failed, Reading } from "../components/Reading.tsx";
import { ageWords, answeredByYou, asks, findThreads, kindWord, roomPage, roomThreads, ROOM_FIRST, ROOM_MAX, ROOM_STEP, seenMark, shippedThreads, threadGroups } from "../design/room.ts";
import { markOf, type MarkOf } from "./Conversation.tsx";
import { RoutedPair } from "./RoutedPair.tsx";
import { receiptsOf, useReceiptVoice } from "../components/Receipt.tsx";
import { routedFold, routedSentence, wordsOf } from "../client/route.ts";
import type { FullProject } from "./Project.tsx";
import { useSheetFocus } from "../components/useSheetFocus.ts";
import { usePromptFloor, useStayPut } from "../client/stayPut.ts";
import { coordinatorName as shownCoordinator } from "../contract/personaNames.ts";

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
export function Room({ project, people, sheet = null }: { project: FullProject; people: Persona[]; sheet?: ThreadSheet | null }) {
  const slug = project.slug;
  const messages = useRead(`convo:${slug}`, (s) => s.conversation(slug));
  const cards = useRead(`cards:${slug}`, (s) => s.cards({ project: slug }));
  const threads = useRead(threadsKey(slug), (s) => readThreads(s, slug, project));
  // The page already leads with this request, in full and with its button: here it is a row, so it is asked once.
  const priority = useWorkPriority();
  const top = priority.data && priority.state !== "error" ? sharedView(priority.data, slug).top : null;
  if (!threads.data) return threads.state === "error" ? <Failed error={threads.error} /> : <Reading what="the room" />;
  const all = cards.data ?? [];
  // The address says which thread is open: #/p/:slug/thread/:key, or a card's sheet, #/p/:slug/card/:id.
  const openKey = !sheet ? null : sheet.kind === "thread" ? sheet.id : threadOfCard(sheet.id, threads.data, all.find((c) => c.id === sheet.id)?.taskId);
  return (
    <RoomView
      project={project}
      people={people}
      threads={threads.data}
      messages={messages.data}
      cards={all}
      openKey={openKey}
      leads={top?.target.kind === "card" ? top.target.id : null}
      onOpen={(key) => go({ name: "project", slug, tab: "map", sheet: key ? { kind: "thread", id: key } : null })}
    />
  );
}

/** The room drawn from what was read: every thread of the Project, its messages (once read) and its cards. */
export function RoomView({
  project,
  people,
  threads: summaries,
  messages: said,
  cards,
  before,
  openKey,
  leads = null,
  onOpen
}: {
  project: FullProject;
  people: Persona[];
  threads: ThreadSummary[];
  messages: ConversationMessage[] | undefined;
  cards: DecisionCard[];
  /** Ids already said when the room opened; by default, the first messages read. */
  before?: string[];
  /** The thread open over the room (from the address); absent, the room keeps it itself. */
  openKey?: string | null;
  /** The request the page above already asks: a row here, never a second card. */
  leads?: string | null;
  /** Open a thread, or (null) go back to the room. */
  onOpen?: (key: string | null) => void;
}) {
  const slug = project.slug;
  const source = useSource();
  const bump = useBump();
  const { view: prs, act } = usePrFlow();
  const { error } = useTalk();
  const coordinator = useCoordinatorStatus(useOverHttp());
  const pending = useTurn(slug, said);
  const [kept, setKept] = useState<string | null>(null);
  const open = openKey !== undefined ? openKey : kept;
  const setOpen = onOpen ?? setKept;
  // The row the open thread holds while open (design/room.ts roomThreads). Kept
  // with its key, so a thread opened or closed by the address (Back, voice)
  // never inherits another thread's row.
  const [held, setHeld] = useState<{ key: string; at: number | null } | null>(null);
  const openAt = open && held?.key === open ? held.at : null;
  const setOpenAt = (key: string | null, at: number | null) => setHeld(key ? { key, at } : null);
  const [limit, setLimit] = useState(ROOM_FIRST);
  const [all, setAll] = useState(false);
  /** What was just put away (one thread closing, or the whole ✓ N row), with a way to put it back. */
  const [undo, setUndo] = useState<{ title: string; threads: ThreadSummary[] } | null>(null);
  const [shippedOpen, setShippedOpen] = useState(false);
  const [merging, setMerging] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  /** The pair just sent, once folded into its row; and whether its question or menu holds it open. */
  const [folded, setFolded] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  /** "Ask about this" while the room is on screen: the item rides on this composer's chip, not a second one. */
  const [askAbout, setAskAbout] = useState<{ about: About; label: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ComposerAbout>).detail;
      if (d?.slug === slug) setAskAbout({ about: d.about, label: d.label });
    };
    window.addEventListener(COMPOSER_ABOUT, on);
    return () => window.removeEventListener(COMPOSER_ABOUT, on);
  }, [slug]);

  // What was already said when the room opened: anything newer from the operator is the pair just routed.
  const known = useRef<Set<string> | null>(before ? new Set(before) : null);
  if (!known.current && said) known.current = new Set(said.map((m) => m.id));

  // Arriving from "Ask about this" (a step, task or card elsewhere): the item
  // rides on this composer's chip, which takes focus; no thread sheet opens over it.
  const { arrival } = useUi();
  const here = arrival?.slug === slug ? arrival : null;
  const landed = useRef<Arrival | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!here || landed.current === here) return;
    landed.current = here;
    setAskAbout({ about: here.about, label: here.label });
    // After the sheet it came from has closed and given focus back, so the composer keeps it.
    focusWhenClear(() => composer.current);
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
  const cardsById = new Map(cards.map((c) => [c.id, c]));
  // A card's sheet with nothing yet said about it still opens: its thread is the card alone.
  if (open?.startsWith("card:") && !byKey.has(open)) {
    const card = cardsById.get(open.slice("card:".length));
    if (card) byKey.set(open, cardThread(card));
  }

  // Opening marks seen; a finished thread is put away too, and leaves when it closes.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!open || seen.current === open || !source.markThreadSeen) return;
    const t = byKey.get(open);
    if (!t) return;
    // Opened before it was listed: hold its row now, before the seen mark moves it.
    if (openAt === null) setOpenAt(open, placeFor(open));
    seen.current = open;
    void source.markThreadSeen(slug, open, seenMark(t)).then(bump, () => {});
  });

  // A finished thread leaves the list as it closes (✕, ⌄, Esc, Back or voice): say which, with a way to put it back.
  const was = useRef(open);
  useEffect(() => {
    const prev = was.current;
    was.current = open;
    if (!prev || prev === open) return;
    if (held && held.key !== open) setHeld(null);
    const shut = byKey.get(prev);
    if (shut?.done && source.unmarkThreadSeen) setUndo({ title: withoutCode(shut.title), threads: [shut] });
  });
  const show = (key: string | null) => {
    seen.current = null;
    setOpenAt(key, key ? placeFor(key) : null);
    setOpen(key);
  };
  const toggle = (t: ThreadSummary) => show(open === t.key ? null : t.key);
  const putBack = (threads: ThreadSummary[]) => {
    setUndo(null);
    if (!source.unmarkThreadSeen) return;
    // Each one on its own: one failure still refreshes the room for the rest.
    void Promise.allSettled(threads.map((t) => source.unmarkThreadSeen!(slug, t.key))).then(bump);
  };
  // The ✓ N row: finished work in one place, put away with one press (each thread seen and cleared, for every client).
  const shipped = shippedThreads(summaries, (t) => answeredByYou(t, (id) => cardsById.get(id))).filter((t) => t.key !== open);
  const clearShipped = () => {
    if (!source.markThreadSeen) return;
    const list = shipped;
    setShippedOpen(false);
    if (source.unmarkThreadSeen) setUndo({ title: titlesOf(list), threads: list });
    void Promise.allSettled(list.map((t) => source.markThreadSeen!(slug, t.key, { clear: true }))).then(bump);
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

  const rows = roomThreads(summaries, open, openAt);
  const page = roomPage(rows.length, limit);
  // The open thread is always drawn, even when the questions above it fill the rows shown (up to ROOM_MAX).
  const shown = Math.min(Math.max(page.shown, open ? rows.findIndex((t) => t.key === open) + 1 : 0), Math.max(page.shown, ROOM_MAX));
  const more = Math.max(0, Math.min(ROOM_STEP, Math.min(rows.length, ROOM_MAX) - shown));
  // The first question opens in place as its card; an open thread is drawn as its row and messages instead.
  const firstAsk = rows.find((t) => t.key !== open && asks(t) && t.openCardId && t.openCardId !== leads && cardsById.get(t.openCardId) && !cardsById.get(t.openCardId)!.answer);
  const calm = !rows.some((t) => t.needsYou);
  const working = [...new Set(project.tasks.filter((t) => t.status === "running").map((t) => t.persona))];
  const coordinatorId: PersonaId = coordinator.persona ?? "rowan";
  const coordinatorName = people.find((p) => p.id === coordinatorId)?.name ?? shownCoordinator();
  // What has happened to each of the operator's messages, under its bubble and said once when voice is on.
  const receipts = said ? receiptsOf(said, project.tasks, pending, coordinator.known && !coordinator.live) : null;
  useReceiptVoice(slug, receipts, people, coordinatorId);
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
  const routedTitle = (routedKey ? byKey.get(routedKey)?.title : undefined) ?? routed.said?.thread?.title ?? "General";
  // The pair folds into its thread's row 30 seconds after the reply lands, or as soon as the operator leaves (the room unmounting starts it over).
  const routedId = routed.said?.id ?? null;
  const replied = !!routed.reply && !!said?.some((m) => m.id === routed.reply!.id);
  useEffect(() => {
    const after = routedId ? routedFold({ replied, left: false, holding }) : null;
    if (typeof after !== "number") return;
    const t = window.setTimeout(() => setFolded(routedId), after);
    return () => window.clearTimeout(t);
  }, [routedId, replied, holding]);
  useEffect(() => {
    if (!routedId) return;
    const away = () => {
      if (routedFold({ replied, left: document.visibilityState === "hidden", holding }) === "now") setFolded(routedId);
    };
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", away);
    return () => {
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("pagehide", away);
    };
  }, [routedId]);
  // The pair carries its thread's mark: once for the run, again only where the answer landed in another thread.
  const routedMark: MarkOf | null = routedKey
    ? { name: byKey.get(routedKey)?.title ?? routedTitle, to: href({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: routedKey } }), needsYou: !!byKey.get(routedKey) && asks(byKey.get(routedKey)!), sky: true }
    : null;
  const replyMark = routed.reply ? markOf(routed.reply, slug, byKey, true) : null;

  // The field stays where the operator has it while they type, send and read the reply (client/stayPut.ts):
  // in use while focus is in the composer or the pair just sent is on the page.
  const composerZone = useRef<HTMLDivElement>(null);
  const pairShown = !!routed.said && folded !== routed.said.id;
  // Still in use for a moment after the pair folds, so its going is paid back too.
  const pair = useRef({ shown: pairShown, goneAt: -Infinity });
  if (pair.current.shown && !pairShown) pair.current.goneAt = performance.now();
  pair.current.shown = pairShown;
  useStayPut(
    composerZone,
    () => composerZone.current?.querySelector<HTMLElement>(".ask-composer") ?? null,
    () => pair.current.shown || performance.now() - pair.current.goneAt < 1_000 || !!composerZone.current?.contains(document.activeElement)
  );
  const prompt = askAbout ? `Ask ${coordinatorName} about this ${returnWord(askAbout.about)}` : `Ask ${coordinatorName} about this project`;
  usePromptFloor(composer, prompt);

  return (
    <div className="room">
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
              <button type="button" className="btn btn-quiet" onClick={() => putBack(undo.threads)} aria-label={`Undo: put ${undo.title} back`}>
                <UndoGlyph />
              </button>
            </span>
          )}
          <button type="button" className="btn btn-quiet room-all" aria-haspopup="dialog" aria-expanded={all} onClick={() => setAll(true)} aria-label={`All threads, ${summaries.length}`}>
            <ListGlyph />
          </button>
        </div>
        {shipped.length > 0 && (
          <div className="room-shipped">
            <div className="thread-row room-shipped-row">
              <button
                type="button"
                className="thread-open"
                aria-expanded={shippedOpen}
                onClick={() => setShippedOpen((v) => !v)}
                aria-label={`${shipped.length} finished: ${titlesOf(shipped)}`}
              >
                <StatusGlyph status="done" size="xs" />
                <span className="thread-title room-shipped-titles">{shipped.length} finished</span>
              </button>
              {source.markThreadSeen && (
                <button type="button" className="btn btn-quiet room-shipped-clear" onClick={clearShipped} aria-label={`Mark all ${shipped.length} seen`} title="Mark all seen">
                  <CheckGlyph />
                </button>
              )}
            </div>
            {shippedOpen && (
              <ol className="thread-list room-shipped-list" role="list">
                {shipped.map((t) => (
                  <li key={t.key} className="thread-item">
                    <ThreadRow t={t} people={people} onToggle={() => show(t.key)} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </section>

      {pairShown && routed.said && (
        <RoutedPair
          key={routed.said.id}
          said={routed.said}
          reply={routed.reply}
          pending={pending}
          messages={said ?? []}
          threads={summaries}
          project={project}
          people={people}
          cards={cardsById}
          coordinator={coordinatorId}
          mark={routedMark}
          replyMark={replyMark}
          receipt={receipts?.get(routed.said.id) ?? null}
          onBusy={setHolding}
        />
      )}
      {/* Polite, and always in the page, so the filing is heard once it lands. */}
      <p className="sr-only" aria-live="polite">
        {routed.said ? routedSentence(routedTitle, wordsOf(routed.said)) : ""}
      </p>

      <DraftPanel project={slug} place="conversation" />
      <div ref={composerZone} className="room-composer" data-composer="room" data-slug={slug}>
        <AskBox
          slug={slug}
          about={askAbout?.about ?? null}
          aboutLabel={askAbout?.label}
          onClearAbout={() => setAskAbout(null)}
          onSent={() => setAskAbout(null)}
          name={coordinatorName}
          projectTitle={project.title}
          to={`${coordinatorName} · ${project.title}`}
          field={composer}
          label={askAbout ? `Ask ${coordinatorName} about ${askAbout.label}` : `Talk to ${coordinatorName}`}
          placeholder={prompt}
          draftKey={`room:${slug}`}
          back={
            here
              ? {
                  href: here.back,
                  label: here.label,
                  about: here.about,
                  onReturn: () => {
                    setUi({ arrival: null });
                    returnFrom(here);
                  },
                  onEarlier: byKey.has(threadKey(here.about)) ? () => show(threadKey(here.about)) : undefined
                }
              : null
          }
        />
      </div>
      {error?.slug === slug && <Failed error={error.error} />}

      {openThread && (
        <ThreadView
          key={openThread.key}
          project={project}
          people={people}
          thread={openThread}
          messages={(said ?? []).filter((m) => m.thread?.key === openThread.key)}
          cards={cardsById}
          coordinator={coordinatorId}
          receipts={receipts}
          onClose={() => show(null)}
        />
      )}

      {all && (
        <AllThreads
          threads={summaries}
          people={people}
          onClose={() => setAll(false)}
          onPick={(t) => {
            setAll(false);
            show(t.key);
          }}
        />
      )}
    </div>
  );
}

let leaving = 0;

/** A card's own thread before anything is said in it: the card, open at its head until answered. */
function cardThread(card: DecisionCard): ThreadSummary {
  const open = isOpenCard(card) ? card.id : null;
  return {
    key: `card:${card.id}`,
    about: { kind: "card", id: card.id },
    title: card.title,
    needsYou: !!open,
    openCardId: open,
    unseen: 0,
    messages: 0,
    lastAt: card.createdAt ?? null,
    lastMessageId: null,
    preview: "",
    cleared: false,
    who: null,
    done: !!card.answer,
    waiting: false
  };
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
  // A task's thread shows its work live (working, waiting, done); the question glyph is the dot's.
  const live = t.about.kind === "task" && !asks(t) ? threadGlyph(t) : null;
  return (
    <div className="thread-row" data-unseen={t.unseen > 0 ? "" : undefined} data-asks={asks(t) ? "" : undefined} data-open={open ? "" : undefined}>
      <button
        type="button"
        className="thread-open"
        aria-expanded={open}
        data-focus-key={t.key}
        onClick={onToggle}
        aria-label={`${withoutCode(t.title)}${age ? `, ${age} ago` : ""}. ${kindWord(t.about)}, ${name}${live && live !== "done" ? `, ${STATUS_WORD[live]}` : ""}${state ? `, ${state}` : ""}`}
      >
        <Insignia persona={who} size="xs" plate people={people} />
        <span className="thread-title">{withoutCode(t.title)}</span>
        {live && <StatusGlyph status={live} size="xs" />}
        {age && " "}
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

/**
 * Every thread, as a sheet on a phone and a pane on a desk: ▲ N, Today,
 * Earlier, waiting N, done N; a search and a way back. No title: its name is
 * for screen readers.
 */
export function AllThreads({ threads, people, onClose, onPick }: { threads: ThreadSummary[]; people: Persona[]; onClose: () => void; onPick: (t: ThreadSummary) => void }) {
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useSheetFocus(sheet, "all-threads", field);
  const groups = threadGroups(findThreads(threads, query));
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div
        ref={sheet}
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

/** The first few titles, for the ✓ N row and its undo (the count says how many). */
function titlesOf(list: ThreadSummary[], max = 3): string {
  const head = list.slice(0, max).map((t) => t.title).join(", ");
  return list.length > max ? `${head}, …` : head;
}

/** ✓ : mark all seen. */
function CheckGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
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
