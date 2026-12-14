import { useEffect, type RefObject } from "react";

/** What Tab can reach inside a sheet. */
const TABBABLE = "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function tabbables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => !el.closest("[hidden], [inert], [aria-hidden='true']"));
}

/** What names a control across redraws: its id, `data-focus-key`, link or name. */
const KEYS = ["id", "data-focus-key", "href", "aria-label"] as const;
type Opener = { el: HTMLElement; tag: string; attr: (typeof KEYS)[number] | null; value: string | null };

export function remember(el: HTMLElement | null): Opener | null {
  if (!el || el === document.body) return null;
  const attr = KEYS.find((k) => el.getAttribute(k)) ?? null;
  return { el, tag: el.tagName, attr, value: attr ? el.getAttribute(attr) : null };
}

const focusable = (el: HTMLElement) => el.isConnected && !el.closest("[hidden], [inert]");

/** The opener itself, or the control that replaced it when its place redrew. */
function find(o: Opener): HTMLElement | null {
  if (focusable(o.el)) return o.el;
  if (!o.attr) return null;
  return [...document.querySelectorAll<HTMLElement>(o.tag)].find((el) => el.getAttribute(o.attr!) === o.value && focusable(el) && !el.closest('[aria-modal="true"]')) ?? null;
}

function heading(): HTMLElement | null {
  const h = document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("main");
  if (h && !h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
  return h;
}

/** Focus is lost: on nothing, or on something no longer in the page. */
const lost = () => !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;

/**
 * Where focus goes when a sheet closes: the control that opened it (or its
 * redrawn twin), or, when that is gone (the sheet was a link from elsewhere),
 * the page's heading, so VoiceOver resumes at the top of the place underneath
 * and never at the start of the document. Closing can redraw the place a beat
 * later (a route change, a control that was inert under the sheet), so it
 * looks once more after that beat, unless focus has gone somewhere on purpose.
 */
export function returnFocus(opener: Opener | null): void {
  if (typeof document === "undefined") return;
  const target = (opener && find(opener)) ?? heading();
  target?.focus({ preventScroll: true });
  const landed = document.activeElement;
  window.setTimeout(() => {
    if (document.querySelector('[aria-modal="true"]')) return;
    const now = document.activeElement;
    if (!lost() && now !== landed) return;
    const again = (opener && find(opener)) ?? (lost() ? heading() : null);
    if (again && again !== now) again.focus({ preventScroll: true });
  }, 0);
}

/**
 * A modal sheet's focus, the same in every sheet: when it opens, focus moves
 * into it (onto `initial`, or the sheet itself, which carries its name); Tab
 * and Shift-Tab wrap inside it while it is open; when it closes, focus goes
 * back to the control that opened it (see `returnFocus`). `key` names what the
 * sheet shows: a new key is a new opening, a refresh is not.
 */
export function useSheetFocus(ref: RefObject<HTMLElement | null>, key: unknown, initial?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const opener = active && !ref.current?.contains(active) ? remember(active) : null;
    (initial?.current ?? ref.current)?.focus({ preventScroll: true });
    return () => returnFocus(opener);
  }, [key]); // A refresh of the same sheet keeps focus where the operator put it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const sheet = ref.current;
      if (e.key !== "Tab" || e.defaultPrevented || !sheet) return;
      const active = document.activeElement as HTMLElement | null;
      // Another modal over this one (Go to, say) keeps its own Tab.
      const other = active?.closest('[aria-modal="true"]');
      if (other && other !== sheet && !sheet.contains(other)) return;
      const items = tabbables(sheet);
      if (items.length === 0) {
        e.preventDefault();
        sheet.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!active || !sheet.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === sheet)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
}
