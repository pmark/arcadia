/**
 * The one composer on screen. A Project's room and an open thread each draw
 * their own composer, marked `data-composer` ("room" or "thread") with the
 * Project's slug in `data-slug`. While one of them is visible, every way of
 * asking for Rowan (the floating button, `/`, voice, "Ask about this") comes
 * here and focuses it, so the floating companion never opens a second
 * composer over the chat. Outside chat the companion opens as before.
 */
import type { About } from "../contract/operator.ts";
import { threadKey } from "../contract/threads.ts";
import { go } from "./router.ts";
import { setUi, type Arrival } from "./ui.ts";

/** Room: an item to ask about, put on the room composer's chip. */
export const COMPOSER_ABOUT = "arcadia:composer-about";

export interface ComposerAbout {
  slug: string;
  about: About;
  label: string;
}

/** Drawn and not hidden: no ancestor is display:none, visibility:hidden or [hidden]. */
function shown(el: Element): boolean {
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (at.hasAttribute("hidden")) return false;
    const style = window.getComputedStyle(at);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

/**
 * The visible chat composer: inside an open modal sheet only its own (an open
 * thread's), otherwise the room's. Null when no chat is on screen.
 */
export function visibleComposer(): HTMLElement | null {
  const modals = document.querySelectorAll<HTMLElement>('[aria-modal="true"]');
  const scope: ParentNode = modals.length ? modals[modals.length - 1] : document;
  for (const el of scope.querySelectorAll<HTMLElement>("[data-composer]")) if (shown(el)) return el;
  return null;
}

/**
 * Focuses the visible chat composer for this ask and says true, or says false
 * (and changes nothing) when no chat is on screen or the ask is for another
 * Project. An item to ask about goes on the room composer's chip; an open
 * thread is already about its own item.
 */
export function focusComposer(ask: { slug?: string; about?: About; label?: string } = {}): boolean {
  const box = visibleComposer();
  if (!box) return false;
  const slug = box.dataset.slug;
  if (!slug || (ask.slug && ask.slug !== slug)) return false;
  if (ask.about && box.dataset.composer === "room") {
    window.dispatchEvent(new CustomEvent<ComposerAbout>(COMPOSER_ABOUT, { detail: { slug, about: ask.about, label: ask.label ?? "this" } }));
  }
  const field = box.querySelector<HTMLTextAreaElement>("textarea");
  if (!field) return false;
  field.focus({ preventScroll: false });
  return true;
}

/** What an "Ask about this" button carries: the item, its chip's words and its Project. */
export interface AskAbout {
  slug: string;
  about: About;
  label: string;
}

/** The mark on every "Ask about this" button, so the way back can find it again. */
export const askMark = (about: About): string => threadKey(about);

/**
 * "Ask about this", the one interaction for a step, a task and a Decision
 * card, from anywhere (a sheet, the board, the remote): the item goes on the
 * chip of its Project's room composer, which takes focus. With the room
 * already on screen it stays put; otherwise the app goes to the room and
 * keeps the way back (the address it came from, the button and the scroll),
 * so the room can lead back to the source. Says which: "composer" or "room".
 */
export function askAbout(ask: AskAbout): "composer" | "room" {
  if (focusComposer(ask)) return "composer";
  setUi({ arrival: { slug: ask.slug, about: ask.about, label: ask.label, back: window.location.hash || "#/", mark: askMark(ask.about), y: window.scrollY } });
  openRoom(ask.slug);
  return "room";
}

/** Opens a Project's room, on its conversation. */
export function openRoom(slug: string): void {
  go({ name: "project", slug, tab: "map", sheet: null });
  // On a phone the room may be behind Map, Docs or Crew: bring it forward.
  window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }));
}

/**
 * Focuses `el` once no modal sheet is open (a closing sheet hands focus back
 * to its opener first, client useSheetFocus), looking for up to `ms`.
 */
export function focusWhenClear(el: () => HTMLElement | null, ms = 2000): void {
  const end = Date.now() + ms;
  const look = () => {
    const target = el();
    if (target && !document.querySelector('[aria-modal="true"]')) {
      // One more beat: the sheet's own return of focus runs in the tick it closes.
      window.setTimeout(() => target.focus({ preventScroll: false }), 0);
      return;
    }
    if (Date.now() < end) window.setTimeout(look, 25);
  };
  window.setTimeout(look, 0);
}

/**
 * Back to where "Ask about this" was pressed: the address does the place
 * (a sheet reopens from it); this puts focus back on the button it came from
 * once it is drawn again, or the scroll where it was.
 */
export function returnFrom(arrival: Pick<Arrival, "mark" | "y">, ms = 3000): void {
  const end = Date.now() + ms;
  const look = () => {
    const button = arrival.mark ? [...document.querySelectorAll<HTMLElement>("[data-ask-about]")].find((el) => el.dataset.askAbout === arrival.mark) : undefined;
    if (button) {
      button.focus({ preventScroll: false });
      return;
    }
    if (Date.now() < end) window.setTimeout(look, 50);
    else if (arrival.y !== undefined) window.scrollTo(0, arrival.y);
  };
  window.setTimeout(look, 0);
}
