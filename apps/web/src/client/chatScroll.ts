/**
 * How a chat that scrolls in its own box behaves (the thread view; pmark,
 * 2026-12-20: "the scroll behavior is jarring ... it has to feel calm and
 * quick"). The rules every good chat follows:
 *
 * - It opens at the newest line, already there before the first paint: no
 *   jump from the oldest line down.
 * - While the operator is at the end, it stays at the end as lines arrive and
 *   a reply streams in, moved before each paint so nothing flickers.
 * - Once they scroll up to read, nothing moves under them. Coming back to the
 *   end (by hand or with the ↓ button) follows again.
 * - Sending takes them to the end, wherever they were.
 * - A line that arrives on its own (not a whole load at once) rises in
 *   gently: no overshoot, nothing under reduced motion.
 */
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** Within this many pixels of the end counts as at the end (a line's worth of slack). */
export const NEAR_END_PX = 72;
/** More new lines than this at once is a load, not an arrival: they appear without rising in. */
export const ARRIVAL_BATCH = 3;
/** The class a new line wears while it rises in (app.css). */
export const ENTER_CLASS = "tmsg-enter";

/** Whether a box scrolled to `top` is at its end. */
export function nearEnd(box: { scrollTop: number; scrollHeight: number; clientHeight: number }, slack = NEAR_END_PX): boolean {
  return box.scrollHeight - box.clientHeight - box.scrollTop <= slack;
}

/**
 * Keeps `box` (the scrolling element) at its end while the operator is there.
 * `content` is what grows inside it. `open` names what is shown (the thread):
 * a new one opens at its end. Returns `toEnd`, for a send, and `stay`, for
 * a press that opens something above (earlier lines), which stays in view.
 */
export function useChatScroll(box: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, open: string): { toEnd: () => void; stay: () => void } {
  /** Following the end: true until the operator scrolls away from it. */
  const follow = useRef(true);

  // Opens at the end, before the first paint.
  useLayoutEffect(() => {
    const el = box.current;
    follow.current = true;
    if (el) el.scrollTop = el.scrollHeight;
  }, [box, open]);

  useLayoutEffect(() => {
    const el = box.current;
    const inner = content.current;
    if (!el) return;
    // Only the operator scrolls up: the pins below only ever scroll down. So following stops when the box moved up
    // away from the end, and starts again at the end; a scroll event that lands after more content grew in never stops it.
    let last = el.scrollTop;
    const onScroll = () => {
      const top = el.scrollTop;
      if (nearEnd(el)) follow.current = true;
      else if (top < last) follow.current = false;
      last = top;
    };
    // Grown (a line, a streamed word, a picture loading) or the box itself resized (a keyboard): back to the end if following.
    const pin = () => {
      if (follow.current && !nearEnd(el, 1)) {
        el.scrollTop = el.scrollHeight;
        last = el.scrollTop;
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(pin);
    ro?.observe(el);
    if (inner) ro?.observe(inner);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [box, content, open]);

  const toEnd = useCallback(() => {
    const el = box.current;
    follow.current = true;
    if (el) el.scrollTop = el.scrollHeight;
  }, [box]);
  /** The operator asked for something above (earlier lines): stay where they are, not at the end. */
  const stay = useCallback(() => {
    follow.current = false;
  }, []);
  return { toEnd, stay };
}

/**
 * New lines rise in. Every `li[data-id]` in `list` not seen before is new;
 * the ones there when it opened, and `known` (a line drawn before under
 * another key, such as a reply that streamed in), never are.
 */
export function useArrivals(list: RefObject<HTMLElement | null>, open: string, known: (string | null | undefined)[]): void {
  const seen = useRef<{ open: string; ids: Set<string> } | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const lines = [...el.querySelectorAll<HTMLElement>("li[data-id]")];
    const ids = lines.map((li) => li.dataset.id!);
    if (!seen.current || seen.current.open !== open) {
      seen.current = { open, ids: new Set(ids) };
      return;
    }
    const was = seen.current.ids;
    for (const id of known) if (id) was.add(id);
    const fresh = lines.filter((li) => !was.has(li.dataset.id!));
    for (const id of ids) was.add(id);
    if (fresh.length === 0 || fresh.length > ARRIVAL_BATCH) return;
    for (const li of fresh) {
      li.classList.add(ENTER_CLASS);
      const done = (e: Event) => {
        if (e.target !== li) return;
        li.classList.remove(ENTER_CLASS);
        li.removeEventListener("animationend", done);
      };
      li.addEventListener("animationend", done);
    }
  });
}
