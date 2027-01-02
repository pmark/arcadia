/**
 * The companion: the coordinator, folded into a small round button in the
 * bottom-right corner, that opens into a panel for what is best answered in
 * words: new messages from any Project's coordinator, the asks that wait on
 * the operator, and a composer to write back. Modelled on Codex's pet.
 *
 * Folded by default, so it never covers the page or the floating merge
 * button, which sits beside it (styles: `.corner`). Attention follows
 * DESIGN.md §6.5: a count badge and one short peek when a message lands
 * (notice), never an interrupt. The Card itself still asks; the companion
 * only points to it.
 *
 * Keyboard: `/` opens it with the cursor in the composer, Escape folds it and
 * returns focus to the button. Voice: "open messages", "close messages".
 * Others ask it to open with `openCompanion()` (client/talk.tsx).
 *
 * It is the shortcut for outside chat. While a Project's room or an open
 * thread is on screen, the button, `/`, voice and "Ask about this" focus that
 * chat's own composer instead (client/composer.ts), so there is only ever one
 * composer; going into a room folds an open panel.
 */
import { withoutCode } from "../design/titles.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConversationMessage, DecisionCard, Persona, PersonaId, Portfolio } from "../contract/operator.ts";
import { useOverHttp, useRead } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { href, usePlace } from "../client/router.ts";
import { companionDrawn, useTalk, useTurn, type CompanionAsk } from "../client/talk.tsx";
import type { About } from "../contract/operator.ts";
import { AskBox } from "./AskBox.tsx";
import { PictureStrip, picturesOf } from "./AskParts.tsx";
import { TOOL_WORDS } from "../views/Conversation.tsx";
import { Failed } from "./Reading.tsx";
import { Insignia } from "./Insignia.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { needsYouNow } from "../design/attention.ts";
import { JumpToEnd } from "./JumpToEnd.tsx";
import { Markdown, plainText } from "./Markdown.tsx";
import { StartedThreads } from "./StartedThreads.tsx";
import { StartIdea } from "./StartIdea.tsx";
import { useAnnouncer } from "../client/announcer.tsx";
import { focusComposer } from "../client/composer.ts";
import { withNames } from "../contract/personaNames.ts";
import { MoveToProject } from "./MoveToProject.tsx";
import { oneConversation } from "../client/oneConversation.ts";
import { answersTo, moveRefusal, pairIds } from "../contract/messageMove.ts";

/** Move shows only on an exchange the host would move: one that started no work and raised no card. */
function movable(messages: ConversationMessage[], id: string): boolean {
  const pair = pairIds(messages, id).flatMap((x) => messages.filter((m) => m.id === x));
  return moveRefusal(pair, { tasks: [] }, "", answersTo(messages, id)) === null;
}

const SEEN_KEY = "arcadia.companion.seen";
const LAST_KEY = "arcadia.companion.project";
/** How many recent messages the panel shows at first; Show earlier adds EARLIER more each time. */
const RECENT = 12;
const EARLIER = 20;
/** How long a peek stays: DESIGN.md's arrival, about five seconds. */
const PEEK_MS = 5000;

type Seen = Record<string, string>;

function loadSeen(): Seen {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" ? (raw as Seen) : {};
  } catch {
    return {};
  }
}
function saveSeen(seen: Seen) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* storage off: seen lasts this page */
  }
}
function loadLast(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

/** A message's words, for a one-line peek or a compact bubble. */
export function messageWords(m: Pick<ConversationMessage, "parts">, cardTitle: (id: string) => string | undefined = () => undefined): string {
  const text = m.parts
    .flatMap((p) => (p.kind === "text" ? [p.text] : []))
    .join(" ")
    .trim();
  if (text) return text;
  const card = m.parts.find((p) => p.kind === "card");
  if (card) {
    const title = withoutCode(cardTitle(card.cardId) ?? "");
    return title ? `Asks: ${title}` : "Raised a card.";
  }
  return m.parts.some((p) => p.kind === "link") ? "Shared a link." : "Shared a record.";
}

/** A compact bubble: what the coordinator writes reads as Markdown; the operator's own words stay as typed. */
export function BubbleWords({ message, cardTitle }: { message: Pick<ConversationMessage, "parts" | "from">; cardTitle?: (id: string) => string | undefined }) {
  const text = message.parts
    .flatMap((p) => (p.kind === "text" ? [p.text] : []))
    .join("\n\n")
    .trim();
  if (text && message.from.kind !== "operator") {
    return (
      <div className="companion-bubble">
        <Markdown text={text} compact />
      </div>
    );
  }
  return <p className="companion-bubble">{messageWords(message, cardTitle)}</p>;
}

/** Coordinator messages newer than what the operator has seen, oldest first. */
export function unreadOf(messages: ConversationMessage[], seenAt: string | undefined): ConversationMessage[] {
  if (!seenAt) return [];
  return messages.filter((m) => m.from.kind === "persona" && m.at > seenAt);
}

const asking = needsYouNow;

/**
 * Every coordinator message that lands is heard once, wherever the operator is
 * (a reply the live turn already announced is skipped by its key). Drawn by the
 * app shell on every place, the remote and calm home included, so it doesn't
 * depend on the companion being on screen. A Project's thread first read counts
 * as heard, so opening the app starts quiet; a thread whose read failed is left
 * for the next read rather than taken as empty.
 */
export function useMessageAnnouncements(portfolio: Portfolio | null): void {
  const slugs = (portfolio?.projects ?? []).map((p) => p.slug);
  const people = useRead("personas", (s) => s.personas());
  const coordinator = useCoordinatorStatus(useOverHttp());
  const threads = useRead(`announce:${slugs.join(",")}`, async (s) => {
    const all = await Promise.all(slugs.map(async (slug) => [slug, await s.conversation(slug).catch(() => null)] as const));
    return Object.fromEntries(all);
  });
  const cards = useRead("announce:cards", (s) => s.cards({ open: true }));
  const announcer = useAnnouncer();
  const heard = useRef(new Map<string, Set<string>>());
  const crew: Persona[] = people.data ?? [];
  const said = useRef({ crew, coordinatorName: "Coordinator", projects: portfolio?.projects ?? [], cards: cards.data ?? [] });
  said.current = {
    crew,
    coordinatorName: crew.find((p) => p.id === (coordinator.persona ?? "rowan"))?.name ?? "Coordinator",
    projects: portfolio?.projects ?? [],
    cards: cards.data ?? []
  };
  const data = threads.data;
  useEffect(() => {
    if (!data) return;
    const landed: { slug: string; message: ConversationMessage }[] = [];
    for (const [s, msgs] of Object.entries(data)) {
      if (!msgs) continue;
      const ids = msgs.filter((m) => m.from.kind === "persona").map((m) => m.id);
      const known = heard.current.get(s);
      if (!known) {
        heard.current.set(s, new Set(ids));
        continue;
      }
      for (const m of msgs) if (m.from.kind === "persona" && !known.has(m.id)) landed.push({ slug: s, message: m });
      ids.forEach((id) => known.add(id));
    }
    const { crew: people, coordinatorName, projects, cards: open } = said.current;
    const title = (slug: string) => projects.find((p) => p.slug === slug)?.title ?? slug;
    const card = (id: string) => open.find((c) => c.id === id)?.title;
    for (const { slug: s, message } of landed.sort((a, b) => a.message.at.localeCompare(b.message.at))) {
      // A message that only raises a card is heard as the card itself (useCardAnnouncements), not as a message.
      if (!message.parts.some((p) => p.kind === "text" && p.text.trim()) && message.parts.some((p) => p.kind === "card")) {
        announcer.claim(`message:${message.id}`);
        continue;
      }
      const from = message.from;
      const who = (from.kind === "persona" && people.find((p) => p.id === from.persona)?.name) || coordinatorName;
      // Only the message's own key: the sentence says its words, not its cards, so a card it raises
      // stays unclaimed and is still named aloud by the card announcer (useCardAnnouncements).
      announcer.announce(`message:${message.id}`, `New message from ${who} in ${title(s)}: ${plainText(messageWords(message, card))}`);
    }
  }, [data, announcer]);
}

export function Companion({ portfolio }: { portfolio: Portfolio | null }) {
  const place = usePlace();
  const here = place.name === "project" ? place.slug : null;
  const projects = useMemo(() => portfolio?.projects ?? [], [portfolio]);
  const slugs = projects.map((p) => p.slug);
  const titleOf = (slug: string) => projects.find((p) => p.slug === slug)?.title ?? slug;

  const people = useRead("personas", (s) => s.personas());
  const coordinator = useCoordinatorStatus(useOverHttp());
  const persona: PersonaId = coordinator.persona ?? "rowan";
  const crew: Persona[] = people.data ?? [];
  const name = crew.find((p) => p.id === persona)?.name ?? "Coordinator";

  // Every Project's thread, so a message anywhere can reach the operator.
  const threads = useRead(`companion:${slugs.join(",")}`, async (s) => {
    const all = await Promise.all(slugs.map(async (slug) => [slug, await s.conversation(slug).catch(() => [] as ConversationMessage[])] as const));
    return Object.fromEntries(all);
  });
  const cards = useRead("companion:cards", (s) => s.cards({ open: true }));

  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(() => here ?? loadLast());
  // "Work it out": with no Project or item in view, the host reads the message for its Project (askRoute.ts).
  const [auto, setAuto] = useState(() => !here);
  // "Ask about this": the item the companion was opened on, until the operator takes it off.
  const [about, setAbout] = useState<{ about: About; label: string } | null>(null);
  const [seen, setSeen] = useState<Seen>(loadSeen);
  const fab = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  // Where the operator is, the companion talks to that Project.
  useEffect(() => {
    if (here) {
      setTarget(here);
      setAuto(false);
    }
  }, [here]);
  const slug = target && slugs.includes(target) ? target : (here ?? slugs[0] ?? null);
  useEffect(() => {
    if (!slug) return;
    try {
      localStorage.setItem(LAST_KEY, slug);
    } catch {
      /* storage off */
    }
  }, [slug]);

  // Seen: a Project first met counts as read to its newest message, so a
  // fresh browser starts quiet. Its thread is read while it is on screen:
  // the Project's own place, or the open panel.
  const data = threads.data;
  useEffect(() => {
    if (!data) return;
    setSeen((prev) => {
      let next = prev;
      for (const [s, msgs] of Object.entries(data)) {
        const newest = msgs.at(-1)?.at ?? new Date(0).toISOString();
        const reading = s === here || (open && s === slug);
        if (!prev[s] || (reading && newest > prev[s])) next = { ...next, [s]: newest };
      }
      if (next !== prev) saveSeen(next);
      return next;
    });
  }, [data, here, open, slug]);

  const unread = useMemo(() => {
    const out: { slug: string; message: ConversationMessage }[] = [];
    for (const [s, msgs] of Object.entries(data ?? {})) for (const m of unreadOf(msgs, seen[s])) out.push({ slug: s, message: m });
    return out.sort((a, b) => a.message.at.localeCompare(b.message.at));
  }, [data, seen]);
  const asks = (cards.data ?? []).filter(asking).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cardTitle = (id: string) => cards.data?.find((c) => c.id === id)?.title;

  // One peek when a message lands while folded.
  const [peek, setPeek] = useState<{ slug: string; message: ConversationMessage } | null>(null);
  const lastNewest = useRef<string | null>(null);
  const newest = unread.at(-1) ?? null;
  const loaded = !!data && slugs.length > 0;
  useEffect(() => {
    if (!loaded) return;
    const id = newest?.message.id ?? "";
    // What was already waiting when the page opened shows as the badge, not a peek.
    if (lastNewest.current !== null && id && id !== lastNewest.current && !open) setPeek(newest);
    lastNewest.current = id;
  }, [loaded, newest, open]);
  useEffect(() => {
    if (!peek) return;
    const t = window.setTimeout(() => setPeek(null), PEEK_MS);
    return () => window.clearTimeout(t);
  }, [peek]);

  const show = useCallback((on: boolean, to?: string) => {
    if (to) {
      setTarget(to);
      setAuto(false);
    }
    setPeek(null);
    setOpen(on);
  }, []);
  const fold = useCallback(() => {
    const inside = panel.current?.contains(document.activeElement);
    setOpen(false);
    // Unless it opened again meanwhile (a quick `/`), focus goes back to the button.
    if (inside) window.setTimeout(() => !panel.current && fab.current?.focus(), 0);
  }, []);

  // Going into a room or thread folds the panel: the chat's own composer is the one on screen.
  useEffect(() => {
    if (here) setOpen(false);
  }, [here]);
  // So does bringing the room back into view on a phone (it was behind Map, Docs or Crew).
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === "talk" && setOpen(false);
    window.addEventListener("arcadia:pane", on);
    return () => window.removeEventListener("arcadia:pane", on);
  }, []);

  useEffect(() => companionDrawn(), []);
  // Others ask: the conversation's Reply button, voice.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<CompanionAsk>).detail;
      if (d?.open === false) fold();
      else if (focusComposer({ slug: d?.slug, about: d?.about, label: d?.label })) {
        // The room or thread on screen took it: say so to openCompanion, and leave no panel over the chat.
        e.preventDefault();
        setPeek(null);
        setOpen(false);
      } else {
        setAbout(d?.about ? { about: d.about, label: d.label ?? "this" } : null);
        show(true, d?.slug);
      }
    };
    window.addEventListener("arcadia:companion", on);
    return () => window.removeEventListener("arcadia:companion", on);
  }, [show, fold]);

  // `/` goes to the composer on screen: the chat's own, or the companion's, from anywhere that isn't already taking typing.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (focusComposer()) {
        e.preventDefault();
        return;
      }
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (open) field.current?.focus();
      else show(true);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [open, show]);

  // Opening puts the cursor in the composer.
  useEffect(() => {
    if (open) field.current?.focus({ preventScroll: true });
  }, [open, slug]);

  if (!slug) return null;

  const count = unread.length;
  const urgent = asks.length > 0;
  const fabLabel = [
    `${name}, the coordinator.`,
    count ? `${count} new message${count === 1 ? "" : "s"}.` : "",
    urgent ? `${asks.length} card${asks.length === 1 ? "" : "s"} wait${asks.length === 1 ? "s" : ""} for you.` : "",
    // Folded, it opens the panel, or in a room or thread goes to that chat's composer: "Talk" is true of both.
    open ? "Fold." : "Talk."
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="companion">
      {/* What lands is announced through the app's one live region (client/announcer.tsx); the peek is its picture. */}
      {peek && !open && (
        <button type="button" className="companion-peek" onClick={() => show(true, peek.slug)} aria-hidden="true" tabIndex={-1}>
          <span className="t-label">
            {name} · {titleOf(peek.slug)}
          </span>
          <span className="companion-peek-text">{plainText(messageWords(peek.message, cardTitle))}</span>
        </button>
      )}
      {open && (
        <Panel
          ref={panel}
          field={field}
          slug={slug}
          slugs={slugs}
          titleOf={titleOf}
          onTarget={(to) => {
            setAbout(null);
            if (to === null) setAuto(true);
            else {
              setAuto(false);
              setTarget(to);
            }
          }}
          onRouted={setTarget}
          auto={auto && !!coordinator.route && !about}
          canAuto={!!coordinator.route}
          about={about}
          onClearAbout={() => setAbout(null)}
          onFold={fold}
          thread={data?.[slug]}
          all={data}
          seenAt={seen[slug]}
          unread={unread.filter((u) => u.slug !== slug)}
          asks={asks}
          here={here}
          persona={persona}
          name={name}
          people={crew}
          live={coordinator.live}
          actions={!!coordinator.actions}
          cardTitle={cardTitle}
        />
      )}
      <button
        ref={fab}
        type="button"
        className="companion-fab"
        aria-label={fabLabel}
        title={fabLabel}
        aria-expanded={open}
        aria-controls="companion-panel"
        aria-keyshortcuts="/"
        data-open={open ? "" : undefined}
        data-urgent={urgent ? "" : undefined}
        data-unread={count > 0 ? "" : undefined}
        onClick={() => {
          if (open) fold();
          // Unread messages are in the panel; with none, the screen's own box does.
          else if (count === 0 && focusComposer()) setPeek(null);
          else show(true);
        }}
      >
        {open ? (
          <svg className="glyph sz-lg" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 6 L8 10 L12 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <span aria-hidden="true" className="companion-face">
            <Insignia persona={persona} size="lg" people={crew} />
          </span>
        )}
        {!open && count > 0 && (
          <span className="companion-badge" aria-hidden="true">
            {count > 9 ? "9+" : count}
          </span>
        )}
      </button>
    </div>
  );
}

interface PanelProps {
  ref: React.Ref<HTMLDivElement>;
  field: React.RefObject<HTMLTextAreaElement | null>;
  slug: string;
  slugs: string[];
  titleOf: (slug: string) => string;
  /** null: let the host work out the Project. */
  onTarget: (slug: string | null) => void;
  /** Where a "work it out" message went, so its reply shows here. */
  onRouted: (slug: string) => void;
  auto: boolean;
  canAuto: boolean;
  about: { about: About; label: string } | null;
  onClearAbout: () => void;
  onFold: () => void;
  thread: ConversationMessage[] | undefined;
  /** Every Project's messages: the one conversation, in time order. */
  all: Record<string, ConversationMessage[]> | undefined;
  seenAt: string | undefined;
  unread: { slug: string; message: ConversationMessage }[];
  asks: DecisionCard[];
  here: string | null;
  persona: PersonaId;
  name: string;
  people: Persona[];
  live: boolean;
  actions: boolean;
  cardTitle: (id: string) => string | undefined;
}

function Panel({ ref, field, slug, slugs, titleOf, onTarget, onRouted, auto, canAuto, about, onClearAbout, onFold, thread, all, seenAt, unread, asks, here, persona, name, people, live, actions, cardTitle }: PanelProps) {
  const { error } = useTalk();
  const turn = useTurn(slug, thread);
  // Seen marks move as soon as the panel opens; keep the "new" line where it was when it opened.
  const [newSince] = useState(seenAt);

  // Keep the newest line in view as the thread grows or the reply streams in.
  const body = useRef<HTMLDivElement>(null);
  const bodyEnd = useRef<HTMLDivElement>(null);
  const tail = `${slug}:${thread?.length ?? 0}:${turn?.text.length ?? 0}:${turn?.reply ? 1 : 0}`;
  useEffect(() => {
    const el = body.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tail]);

  // One conversation: every Project's messages in time order, each labelled with its Project and thread.
  // They stay stored with their own Project (client/oneConversation.ts), so rooms and links keep working.
  const [earlier, setEarlier] = useState(0);
  const feed = oneConversation(all ?? { [slug]: thread ?? [] }).filter(({ message: m }) => m.id !== turn?.said?.id && m.id !== turn?.reply?.id);
  const shown = feed.slice(-(RECENT + earlier));
  const firstNew = shown.find(({ slug: s, message: m }) => s === slug && m.from.kind === "persona" && newSince && m.at > newSince)?.message.id;
  const talkHref = href({ name: "project", slug, tab: "map", sheet: null });
  const placeholder = about ? `What about it?` : auto ? `Ask ${name} anything…` : actions ? `Ask ${name}…` : live ? `Talk to ${name}…` : `Talk to ${titleOf(slug)}…`;

  return (
    <div
      ref={ref}
      id="companion-panel"
      className="companion-panel stack"
      role="dialog"
      aria-modal="false"
      aria-labelledby="companion-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onFold();
        }
      }}
    >
      <header className="row companion-head">
        <Insignia persona={persona} size="lg" plate people={people} />
        <div className="grow stack" style={{ gap: 0, minWidth: 0 }}>
          <h2 id="companion-title" className="t-heading" style={{ margin: 0 }}>
            {name}
          </h2>
          <label className="companion-to t-small">
            <span>in</span>
            <select value={auto ? "" : slug} onChange={(e) => onTarget(e.target.value || null)} aria-label="Project to talk about">
              {canAuto && <option value="">any Project (works it out)</option>}
              {slugs.map((s) => (
                <option key={s} value={s}>
                  {titleOf(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="button" className="btn btn-quiet" onClick={onFold} aria-label="Fold">
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 6 L8 10 L12 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </header>

      <div className="companion-body stack" ref={body}>
        {(asks.length > 0 || unread.length > 0) && (
          <section aria-labelledby="companion-now" className="stack companion-now">
            <h3 id="companion-now" className="t-label" style={{ margin: 0 }}>
              Now
            </h3>
            <ul className="companion-list">
              {groupAsks(asks)
                .slice(0, 3)
                .map((g) => (
                  <AskGroup key={`${g.cards[0].project}\u0000${g.cards[0].title}`} cards={g.cards} label={g.cards[0].project !== slug ? ` · ${titleOf(g.cards[0].project)}` : ""} here={here} onFold={onFold} />
                ))}
              {groupAsks(asks).length > 3 && <li className="t-small">and {groupAsks(asks).length - 3} more</li>}
              {latestPer(unread).map((u) => (
                <li key={u.message.id}>
                  <button type="button" className="ref companion-item" onClick={() => onTarget(u.slug)}>
                    <span className="companion-dot" aria-hidden="true" />
                    <span className="t-label">{titleOf(u.slug)}</span>
                    <span className="companion-item-text">{plainText(messageWords(u.message, cardTitle))}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {feed.length > shown.length && (
          <button type="button" className="btn btn-quiet companion-earlier" onClick={() => setEarlier((n) => n + EARLIER)}>
            Show earlier messages
          </button>
        )}
        <ol className="companion-thread" aria-label="The conversation, every Project">
          {shown.length === 0 && !turn && <li className="t-small">Nothing here yet. Say what you need.</li>}
          {shown.map(({ slug: s, message: m }) => (
            <Line key={m.id} message={m} people={people} fresh={m.id === firstNew} cardTitle={cardTitle} mark={markOf(s, m, titleOf)} move={m.from.kind === "operator" && movable(all?.[s] ?? [], m.id) ? { slugs, titleOf } : undefined} />
          ))}
          {turn?.said && <Line message={turn.said} people={people} cardTitle={cardTitle} mark={markOf(slug, turn.said, titleOf)} />}
          {turn?.reply && <Line message={turn.reply} people={people} cardTitle={cardTitle} mark={markOf(slug, turn.reply, titleOf)} />}
          {turn && !turn.reply && (
            <li className="companion-line" data-from="persona" aria-busy="true">
              {turn.text && (
                <div className="companion-bubble">
                  <Markdown text={turn.text} compact />
                </div>
              )}
              {!turn.text || turn.tool ? (
                <span className="t-label row-tight">
                  <StatusGlyph status="working" size="sm" />
                  {turn.tool ? (TOOL_WORDS[turn.tool] ?? "Working") : "Thinking"}
                </span>
              ) : null}
            </li>
          )}
        </ol>
        {here !== slug && (
          <a className="t-small" href={talkHref} onClick={() => window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }))}>
            Open the whole conversation in {titleOf(slug)}
          </a>
        )}
        <div ref={bodyEnd} className="companion-body-end" />
        <JumpToEnd end={bodyEnd} root={body} className="jump-end-panel" />
      </div>

      <AskBox
        slug={auto ? null : slug}
        about={about?.about}
        aboutLabel={about?.label}
        onClearAbout={onClearAbout}
        onSent={(to) => auto && onRouted(to)}
        onWent={onFold}
        name={name}
        projectTitle={titleOf(slug)}
        titleOf={titleOf}
        placeholder={placeholder}
        field={field}
        id="companion-say"
        draftKey={`companion:${auto ? "auto" : slug}`}
      />
      {actions && <p className="t-small companion-hint">{name} starts the work you ask for. Merges, and anything that can't be undone, wait for your word.</p>}
      {error?.slug === slug && <Failed error={error.error} />}
    </div>
  );
}

/** Cards that ask the same thing in the same Project, together: one row for a worker's three identical asks. */
export function groupAsks(cards: DecisionCard[]): { cards: DecisionCard[] }[] {
  const by = new Map<string, DecisionCard[]>();
  for (const c of cards) {
    const key = `${c.project}\u0000${c.title}`;
    by.set(key, [...(by.get(key) ?? []), c]);
  }
  return [...by.values()].map((list) => ({ cards: list }));
}

/** What tells one ask from another with the same title: the first line of the request it quotes. */
export function askSnippet(card: Pick<DecisionCard, "body">): string {
  const m = /^(`{3,})[^\n]*\n([\s\S]*?)\n\1[ \t]*$/m.exec(card.body ?? "");
  const first = m?.[2].split("\n").find((l) => l.trim())?.trim() ?? "";
  return first.length > 120 ? `${first.slice(0, 119)}…` : first;
}

function openCard(c: DecisionCard, here: string | null, onFold: () => void) {
  // The card is pinned above its Project's thread: show that pane and take focus to it.
  window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }));
  // The newest open card is pinned; an older twin sits where it was raised in the thread.
  window.setTimeout(() => {
    const el = document.getElementById(`pinned-${c.id}`) ?? document.getElementById(`card-${c.id}`);
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
  }, c.project === here ? 0 : 400);
  onFold();
}

function AskRow({ card, label, here, onFold, twin = false }: { card: DecisionCard; label: string; here: string | null; onFold: () => void; twin?: boolean }) {
  const snippet = askSnippet(card);
  // Under its group's row the shared title is said once: each twin shows only what tells it apart.
  if (twin && snippet)
    return (
      <a className="ref companion-item" href={href({ name: "project", slug: card.project, tab: "map", sheet: null })} onClick={() => openCard(card, here, onFold)}>
        <span className="sr-only">Card: {withNames(withoutCode(card.title))}: </span>
        <code className="companion-item-text companion-item-sub">{snippet}</code>
      </a>
    );
  return (
    <a className="ref companion-item" href={href({ name: "project", slug: card.project, tab: "map", sheet: null })} onClick={() => openCard(card, here, onFold)}>
      <StatusGlyph status={card.kind === "failed" || card.kind === "fix-it" ? "failed" : "attention"} size="md" />
      <span className="sr-only">Card: </span>
      <span className="companion-item-text stack">
        <span className="companion-item-line">
          {withNames(withoutCode(card.title))}
          {label}
        </span>
        {snippet && <code className="companion-item-sub">{snippet}</code>}
      </span>
    </a>
  );
}

function AskGroup({ cards, label, here, onFold }: { cards: DecisionCard[]; label: string; here: string | null; onFold: () => void }) {
  const [open, setOpen] = useState(false);
  if (cards.length === 1) {
    return (
      <li>
        <AskRow card={cards[0]} label={label} here={here} onFold={onFold} />
      </li>
    );
  }
  return (
    <li className="stack companion-group">
      <button type="button" className="ref companion-item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <StatusGlyph status={cards.some((c) => c.kind === "failed") ? "failed" : "attention"} size="md" />
        <span className="companion-item-text">
          <span className="sr-only">{cards.length} cards: </span>
          {withoutCode(cards[0].title)}
          {label}
        </span>
        <span className="count" aria-hidden="true">
          ×{cards.length}
        </span>
      </button>
      {open && (
        <ul className="companion-list companion-sublist">
          {cards.map((c) => (
            <li key={c.id}>
              <AskRow card={c} label="" here={here} onFold={onFold} twin />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The newest unread message per Project: one line each. */
function latestPer(unread: { slug: string; message: ConversationMessage }[]) {
  const by = new Map<string, { slug: string; message: ConversationMessage }>();
  for (const u of unread) by.set(u.slug, u);
  return [...by.values()].reverse();
}

/** Where a message lives, for its label: "Orchard · Pricing page", linking to that thread in its room. */
export interface LineMark {
  project: string;
  thread: string;
  href: string;
}

function markOf(slug: string, m: ConversationMessage, titleOf: (slug: string) => string): LineMark {
  const key = m.thread?.key;
  return {
    project: titleOf(slug),
    thread: withoutCode(m.thread?.title ?? "General"),
    href: href({ name: "project", slug, tab: "map", sheet: key ? { kind: "thread", id: key } : null })
  };
}

/** One message as a compact bubble. In the one conversation it carries its Project and thread, and the operator's own can Move. */
export function Line({ message, people, fresh = false, cardTitle, mark, move }: { message: ConversationMessage; people: Persona[]; fresh?: boolean; cardTitle: (id: string) => string | undefined; mark?: LineMark; move?: { slugs: string[]; titleOf: (slug: string) => string } }) {
  const from = message.from;
  const who = from.kind === "persona" ? (people.find((p) => p.id === from.persona)?.name ?? from.persona) : from.kind === "operator" ? "You" : "Arcadia";
  return (
    <li className="companion-line" data-from={from.kind} data-fresh={fresh ? "" : undefined}>
      {fresh && <span className="companion-new t-label">New</span>}
      {mark && (
        <a className="companion-mark t-label" href={mark.href}>
          {mark.project} · {mark.thread}
        </a>
      )}
      <span className="sr-only">{who}: </span>
      <BubbleWords message={message} cardTitle={cardTitle} />
      {message.parts.map((part, i) => part.kind === "started" && part.assignments
        ? <StartedThreads key={i} slug={message.project} part={part} tasks={[]} people={people} />
        : part.kind === "start-idea" ? <StartIdea key={i} slug={message.project} messageId={part.messageId} /> : null)}
      <PictureStrip pictures={picturesOf(message.parts)} size="sm" />
      {move && <MoveToProject message={message} slugs={move.slugs} titleOf={move.titleOf} />}
    </li>
  );
}
