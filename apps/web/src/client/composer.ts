/**
 * The one composer on screen. A Project's room and an open thread each draw
 * their own composer, marked `data-composer` ("room" or "thread") with the
 * Project's slug in `data-slug`. While one of them is visible, every way of
 * asking for Rowan (the floating button, `/`, voice, "Ask about this") comes
 * here and focuses it, so the floating companion never opens a second
 * composer over the chat. Outside chat the companion opens as before.
 */
import type { About } from "../contract/operator.ts";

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
