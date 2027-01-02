/**
 * The one conversation with the coordinator, across every Project
 * (docs/design/one-conversation). Folded, it is a small round button in the
 * bottom-right corner. Open, it fills a phone's screen; on a wide one it is a
 * column beside the page, which stays in use (styles: 250-companion.css).
 * Close returns to the same place, and the words being written stay.
 *
 * On the home screen there is no round button: its own message box opens the
 * conversation (views/SayBar.tsx), and steps aside while it is open, so there
 * is only ever one composer. While a Project's room or an open thread is on
 * screen, the button, `/`, voice and "Ask about this" focus that chat's own
 * composer instead (client/composer.ts); going into a room closes the
 * conversation.
 *
 * What needs the operator is counted and answered on the home screen and
 * Everything, never again here. A new message shows a count on the button and
 * one short peek (DESIGN.md §6.5), never an interrupt.
 *
 * Keyboard: `/` opens it with the cursor in the composer, Escape closes it.
 * Voice: "open messages", "close messages". Others ask it to open with
 * `openCompanion()` (client/talk.tsx).
 */
import { withoutCode } from "../design/titles.ts";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ConversationMessage, Persona, PersonaId, Portfolio } from "../contract/operator.ts";
import { useOverHttp, useRead } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { href, parse, usePlace } from "../client/router.ts";
import { setUi, useTalkCovers, useUi } from "../client/ui.ts";
import { sinceClock } from "../design/digest.ts";
import { TALK_DRAFT } from "../client/boxState.ts";
import { companionDrawn, useTalk, useTurn, type CompanionAsk } from "../client/talk.tsx";
import type { About } from "../contract/operator.ts";
import { AskBox } from "./AskBox.tsx";
import { PictureStrip, picturesOf } from "./AskParts.tsx";
import { TOOL_WORDS } from "../views/Conversation.tsx";
import { Failed } from "./Reading.tsx";
import { ThreadArc } from "./ThreadMark.tsx";
import { Insignia } from "./Insignia.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { JumpToEnd } from "./JumpToEnd.tsx";
import { Markdown, plainText } from "./Markdown.tsx";
import { StartedThreads } from "./StartedThreads.tsx";
import { StartIdea } from "./StartIdea.tsx";
import { useAnnouncer } from "../client/announcer.tsx";
import { focusComposer } from "../client/composer.ts";
import { MoveToProject } from "./MoveToProject.tsx";
import { oneConversation } from "../client/oneConversation.ts";
import { answersTo, moveRefusal, pairIds } from "../contract/messageMove.ts";

/** Move shows only on an exchange the host would move: one that started no work and raised no card. */
function movable(messages: ConversationMessage[], id: string): boolean {
  const pair = pairIds(messages, id).flatMap((x) => messages.filter((m) => m.id === x));
  return moveRefusal(pair, { tasks: [] }, "", answersTo(messages, id)) === null;
}

const setTalk = (talk: boolean) => setUi({ talk });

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

/** The home message box's words, kept under the same key, so they go along when the conversation opens. */
export { TALK_DRAFT };

export function Companion({ portfolio, button = true }: { portfolio: Portfolio | null; /** The round button: not where the page has its own message box, or shows one thing at a time. */ button?: boolean }) {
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

  const open = useUi().talk;
  const covers = useTalkCovers();
  // Every Project's thread, so a message anywhere can reach the operator. With no button to mark and the conversation closed, nothing is read.
  const idle = !button && !open;
  const threads = useRead(`companion:${idle ? "" : slugs.join(",")}`, async (s) => {
    if (idle) return {};
    const all = await Promise.all(slugs.map(async (slug) => [slug, await s.conversation(slug).catch(() => [] as ConversationMessage[])] as const));
    return Object.fromEntries(all);
  });
  const cards = useRead(`companion:cards${idle ? ":idle" : ""}`, (s) => (idle ? Promise.resolve([]) : s.cards({ open: true })));

  const [target, setTarget] = useState<string | null>(() => here ?? loadLast());
  // "Work it out": with no Project or item in view, the host reads the message for its Project (askRoute.ts).
  const [auto, setAuto] = useState(() => !here);
  // "Ask about this": the item the companion was opened on, until the operator takes it off.
  const [about, setAbout] = useState<{ about: About; label: string } | null>(null);
  const [seen, setSeen] = useState<Seen>(loadSeen);
  const fab = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** What had the focus when it opened. */
  const opener = useRef<Element | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** The page behind left its Project while this was open. */
  const leftOpen = useRef(false);

  // Where the operator is, the companion talks to that Project.
  useEffect(() => {
    if (here) {
      setTarget(here);
      setAuto(false);
      leftOpen.current = false;
    } else if (open) leftOpen.current = true;
    else setAuto(true);
  }, [here]);
  // Left open, it keeps the Project its words are for until it closes.
  useEffect(() => {
    if (open || !leftOpen.current) return;
    leftOpen.current = false;
    setAuto(true);
  }, [open]);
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
  // the Project's own place, or the open conversation, which holds them all.
  const data = threads.data;
  useEffect(() => {
    if (!data) return;
    setSeen((prev) => {
      let next = prev;
      for (const [s, msgs] of Object.entries(data)) {
        const newest = msgs.at(-1)?.at ?? new Date(0).toISOString();
        const reading = s === here || open;
        if (!prev[s] || (reading && newest > prev[s])) next = { ...next, [s]: newest };
      }
      if (next !== prev) saveSeen(next);
      return next;
    });
  }, [data, here, open]);

  const unread = useMemo(() => {
    const out: { slug: string; message: ConversationMessage }[] = [];
    for (const [s, msgs] of Object.entries(data ?? {})) for (const m of unreadOf(msgs, seen[s])) out.push({ slug: s, message: m });
    return out.sort((a, b) => a.message.at.localeCompare(b.message.at));
  }, [data, seen]);
  const cardTitle = (id: string) => cards.data?.find((c) => c.id === id)?.title;

  // One peek when a message lands while folded.
  const [peek, setPeek] = useState<{ slug: string; message: ConversationMessage } | null>(null);
  const lastNewest = useRef<string | null>(null);
  const newest = unread.at(-1) ?? null;
  const loaded = !idle && !!data && Object.keys(data).length > 0;
  useEffect(() => {
    if (!loaded) {
      if (idle) lastNewest.current = null;
      return;
    }
    const id = newest?.message.id ?? "";
    // What was already waiting when the page opened shows as the badge, not a peek.
    if (lastNewest.current !== null && id && id !== lastNewest.current && !open) setPeek(newest);
    lastNewest.current = id;
  }, [loaded, idle, newest, open]);
  useEffect(() => {
    if (!peek) return;
    const t = window.setTimeout(() => setPeek(null), PEEK_MS);
    return () => window.clearTimeout(t);
  }, [peek]);

  const show = useCallback((on: boolean, to?: string) => {
    if (to) {
      setTarget(to);
      setAuto(false);
    } else if (!button) {
      // From the home box it is the same box: its words go to any Project, whatever was chosen before.
      setAuto(true);
      setAbout(null);
    }
    setPeek(null);
    if (!panel.current) opener.current = document.activeElement;
    setTalk(on);
  }, [button]);
  const fold = useCallback(() => {
    const inside = panel.current?.contains(document.activeElement);
    setTalk(false);
    // Unless it opened again meanwhile (a quick `/`), focus goes back to what opens it.
    if (inside) window.setTimeout(() => {
      if (panel.current) return;
      const from = opener.current;
      const main = document.querySelector("main");
      const back = fab.current ?? document.querySelector<HTMLElement>("[data-talk-door]") ?? (from instanceof HTMLElement && from !== document.body && from.isConnected ? from : main);
      // Where nothing on the page opens it, the page itself: focus is never nowhere.
      if (back === main) main?.setAttribute("tabindex", "-1");
      back?.focus({ preventScroll: true });
    }, 0);
  }, []);

  // Gone with its place (the remote, the diary): closed, so nothing else makes room for it.
  useEffect(() => () => setTalk(false), []);
  // What is on its way shows in its Project's turn, whichever box it was written in.
  const { pending } = useTalk();
  const going = slugs.find((s) => pending[s]) ?? null;
  useEffect(() => {
    if (going && auto) setTarget(going);
  }, [going, auto]);
  // Over the whole screen, a link out of the conversation closes it: what it opened is behind.
  const at = href(place);
  const was = useRef(at);
  // "Talk with Arcadia" is this conversation, not a screen: it opens over the page it was asked from, or over home.
  const asked = place.name === "zen-talk";
  useEffect(() => {
    if (!asked) return;
    // A room has its own composer, so from there it opens over home. Never history.back(): that could leave Operator.
    if (was.current === at || parse(was.current).name === "project") was.current = href(parse("#/"));
    show(true);
    window.location.replace(was.current);
  }, [asked, at, show]);
  useEffect(() => {
    if (asked) return;
    if (was.current !== at && covers) setTalk(false);
    was.current = at;
  }, [asked, at, covers]);

  // Going into a room or thread folds the panel: the chat's own composer is the one on screen.
  useEffect(() => {
    if (here) setTalk(false);
  }, [here]);
  // So does bringing the room back into view on a phone (it was behind Map, Docs or Crew).
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === "talk" && setTalk(false);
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
        setTalk(false);
      } else if ([...document.querySelectorAll('[aria-modal="true"]:not(.zen-composer)')].some((m) => !m.contains(panel.current))) {
        // A sheet has the floor, and the conversation would open unseen behind it: nothing opens.
        // The box's own full screen is no sheet: it gives way to the conversation.
        d.blocked = true;
      } else {
        show(true, d?.slug);
        setAbout(d?.about ? { about: d.about, label: d.label ?? "this" } : null);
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
  const fabLabel = [
    `${name}, the coordinator.`,
    count ? `${count} new message${count === 1 ? "" : "s"}.` : "",
    // Folded, it opens the panel, or in a room or thread goes to that chat's composer: "Talk" is true of both.
    open ? "Fold." : "Talk."
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="companion">
      {/* What lands is announced through the app's one live region (client/announcer.tsx); the peek is its picture. */}
      {button && peek && !open && (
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
          auto={auto && !about}
          canAuto={!!coordinator.route}
          about={about}
          onClearAbout={() => setAbout(null)}
          onFold={fold}
          covers={covers}
          thread={data?.[slug]}
          all={data}
          seen={seen}
          name={name}
          people={crew}
          live={coordinator.live}
          cardTitle={cardTitle}
        />
      )}
      {button && <button
        ref={fab}
        type="button"
        className="companion-fab"
        aria-label={fabLabel}
        title={fabLabel}
        aria-expanded={open}
        aria-controls="companion-panel"
        aria-keyshortcuts="/"
        data-open={open ? "" : undefined}
        data-unread={count > 0 ? "" : undefined}
        onClick={() => {
          if (open) fold();
          // Unread messages are in the conversation; with none, the screen's own box does.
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
      </button>}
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
  seen: Seen;
  /** It fills the screen, so the page behind it is out of reach. */
  covers: boolean;
  name: string;
  people: Persona[];
  live: boolean;
  cardTitle: (id: string) => string | undefined;
}

function Panel({ ref, field, slug, slugs, titleOf, onTarget, onRouted, auto, canAuto, about, onClearAbout, onFold, covers, thread, all, seen, name, people, live, cardTitle }: PanelProps) {
  const { error, boxes } = useTalk();
  const box = boxes.of(TALK_DRAFT);
  // With any Project, a failure shows when it is about the last message sent from this box, never one left over from a room.
  const { sentTo } = useSyncExternalStore(box.watch, box.get, box.get);
  const turn = useTurn(slug, thread);
  // Seen marks move as soon as the panel opens; keep the "new" line where it was when it opened.
  const [newSince] = useState(seen);
  const layer = useRef<HTMLDivElement>(null);
  useAlone(layer, covers);

  // Keep the newest line in view as the thread grows or the reply streams in.
  const body = useRef<HTMLDivElement>(null);
  const bodyEnd = useRef<HTMLDivElement>(null);
  const tail = `${Object.values(all ?? {}).reduce((n, messages) => n + messages.length, 0)}:${turn?.text.length ?? 0}:${turn?.reply ? 1 : 0}`;
  useEffect(() => {
    const el = body.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tail]);

  // One conversation: every Project's messages in time order, each labelled with its Project and thread.
  // They stay stored with their own Project (client/oneConversation.ts), so rooms and links keep working.
  const [earlier, setEarlier] = useState(0);
  const feed = oneConversation(all ?? { [slug]: thread ?? [] }).filter(({ message: m }) => m.id !== turn?.said?.id && m.id !== turn?.reply?.id);
  const shown = feed.slice(-(RECENT + earlier));
  const firstNew = shown.find(({ slug: s, message: m }) => m.from.kind === "persona" && newSince[s] && m.at > newSince[s])?.message.id;
  const placeholder = about ? "What about it?" : `Message ${auto || live ? name : titleOf(slug)}`;


  return (
    <div
      ref={(el) => {
        layer.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      id="companion-panel"
      className="companion-panel"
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
      <header className="companion-head">
        <div className="companion-who">
          <h2 id="companion-title" className="t-title">
            {name}
          </h2>
          {/* The Project comes from the words, or from a question when they don't say; the choice shows only once one was chosen. */}
          {!auto && (
            <label className="companion-to t-small">
              <span>in</span>
              <select value={slug} onChange={(e) => onTarget(e.target.value || null)} aria-label="Project to talk about">
                <option value="">any project</option>
                {slugs.map((s) => (
                  <option key={s} value={s}>
                    {titleOf(s)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <button type="button" className="btn btn-quiet companion-close" onClick={onFold} aria-label="Close the conversation">
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className="companion-body stack" ref={body}>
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
          {turn && !turn.said && turn.words && (
            <li className="companion-line" data-from="operator">
              <p className="companion-bubble">{turn.words}</p>
            </li>
          )}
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
        <div ref={bodyEnd} className="companion-body-end" />
        <JumpToEnd end={bodyEnd} root={body} className="jump-end-panel" />
      </div>

      <AskBox
        slug={auto ? null : slug}
        projectChoices={auto && !canAuto ? slugs.map((s) => ({ slug: s, title: titleOf(s) })) : undefined}
        about={about?.about}
        aboutLabel={about?.label}
        onClearAbout={onClearAbout}
        onSent={(to) => auto && onRouted(to)}
        onWent={covers ? onFold : undefined}
        name={name}
        projectTitle={titleOf(slug)}
        titleOf={titleOf}
        placeholder={placeholder}
        field={field}
        id="companion-say"
        rows={1}
        shared={auto}
        draftKey={auto ? TALK_DRAFT : `companion:${slug}`}
      />
      {error && error.slug === (auto ? sentTo : slug) && <Failed error={error.error} />}
    </div>
  );
}

/** While the conversation covers the page, nothing behind it can be reached, by Tab or by a screen reader. What it announces still is. */
function useAlone(layer: React.RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const el = layer.current;
    if (!on || !el) return;
    const quiet: Element[] = [];
    for (let at: Element = el; at.parentElement && at !== document.body; at = at.parentElement)
      for (const other of at.parentElement.children)
        if (other !== at && !other.hasAttribute("inert") && !other.matches("script, style, [aria-live], [role=status]") && !other.querySelector("[data-announcer]")) {
          other.setAttribute("inert", "");
          quiet.push(other);
        }
    return () => quiet.forEach((other) => other.removeAttribute("inert"));
  }, [layer, on]);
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
        <a className="thread-mark companion-mark" href={mark.href}>
          <ThreadArc />
          <span className="thread-mark-name">
            <b>{mark.project}</b> · {mark.thread}
          </span>
        </a>
      )}
      <span className="sr-only">{who}: </span>
      <BubbleWords message={message} cardTitle={cardTitle} />
      {message.parts.map((part, i) => part.kind === "started" && part.assignments
        ? <StartedThreads key={i} slug={message.project} part={part} tasks={[]} people={people} />
        : part.kind === "start-idea" ? <StartIdea key={i} slug={message.project} messageId={part.messageId} /> : null)}
      <PictureStrip pictures={picturesOf(message.parts)} size="sm" />
      {/* A request still open is answered on its own page. */}
      {mark && message.parts.map((part, i) => part.kind === "card" && cardTitle(part.cardId) !== undefined
        ? <a key={i} className="btn companion-answer" href={href({ name: "ask", card: part.cardId })}>Answer it</a> : null)}
      {mark && (
        <div className="companion-foot t-small">
          {move && <MoveToProject message={message} slugs={move.slugs} titleOf={move.titleOf} />}
          <span>
            {from.kind !== "operator" && <span aria-hidden="true">{who} · </span>}
            <time dateTime={message.at}>{sinceClock(message.at, new Date())}</time>
          </span>
        </div>
      )}
    </li>
  );
}
