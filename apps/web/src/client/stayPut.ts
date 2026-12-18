/**
 * Keeps the room's composer where the operator left it (the Relay chat entry
 * jumping, 2026-12-18).
 *
 * The cause: the composer sits in the page's flow under parts that change
 * while it is in use: the pair just sent appears above it, the reply grows as
 * it streams, the pair folds away, the "About" chip comes off, the live work
 * and thread rows above refresh. Each change pushed the field up or down the
 * screen. Chromium hides some of it with scroll anchoring; Safari (every
 * iPhone browser) has none, so there every change moved the field.
 * And the empty field sized itself to its prompt, two lines on a phone, so
 * the first letter typed shrank it (usePromptFloor, below).
 *
 * The fix: while the composer is in use and on screen, any change in size
 * above it is paid back by scrolling the page the same distance, so the
 * field keeps its pixel and the page moves under it, as in any chat. The
 * operator's own scrolling and the browser revealing the field set a new
 * place; they are never fought. A press or key elsewhere on the page
 * (showing more threads, answering a card) leaves its result where it lands.
 * When a phone keyboard shrinks the viewport over the field, the field is
 * lifted just clear, and set back down when the keyboard goes.
 */
import { useEffect, useRef, type RefObject } from "react";

/** After a press or key outside the composer, changes are the operator's own for this long. */
export const ELSEWHERE_MS = 1_500;
/** Sub-pixel layout noise is not a move. */
const NOISE_PX = 0.5;

export interface PlaceEnv {
  /** The held element's box in the viewport, or null when it isn't drawn. Its bottom edge is what is held. */
  box(): { top: number; bottom: number } | null;
  /** How far the page is scrolled. */
  scrollY(): number;
  /** How far the page can be scrolled now. */
  maxScrollY(): number;
  /** The part of the page on screen, in the same coordinates as `box` (the visual viewport where there is one). */
  view(): { top: number; bottom: number };
  scrollBy(dy: number): void;
  /** True while the operator is using the composer. */
  inUse(): boolean;
  now(): number;
}

export interface PlaceKeeper {
  /** Something on the page changed size: put the held element back. Returns how far the page was scrolled. */
  resized(): number;
  /** The page scrolled. */
  scrolled(): void;
  /** The viewport changed size (a keyboard opened or closed, a window resized). Returns how far the page was scrolled. */
  viewport(): number;
  /** A press or key outside the composer. */
  elsewhere(): void;
}

/**
 * The place is where the field's bottom edge is on screen (`screen`): a
 * message that wraps onto another line grows the field upward, as in any
 * chat, and the field never slides toward a keyboard. A change in size is
 * paid back by scrolling; a scroll the operator makes moves the place by as
 * much. Scrolls are measured by how far the page went since it was last seen
 * (`lastY`), not by where the field is: a browser can report a scroll late,
 * after the next change in size has landed (WebKit does), and the field's
 * position then mixes the two. A scroll the browser makes because the page
 * got shorter (clamping it to the new end) is not the operator's.
 */
export function placeKeeper(env: PlaceEnv): PlaceKeeper {
  let screen: number | null = null;
  let lastY = env.scrollY();
  let elsewhereAt = -Infinity;
  /** Where the field's bottom edge was before a keyboard lifted it, to set it back down when the keyboard goes. */
  let down: number | null = null;
  let lastView = env.view();
  /** The field as it is now is its place. */
  const settle = () => {
    screen = env.box()?.bottom ?? null;
    lastY = env.scrollY();
  };
  settle();
  /** Some of the field shows when its bottom edge is at `bottom`. */
  const onScreen = (bottom: number, height: number, v = env.view()) => {
    return bottom > v.top && bottom - height < v.bottom;
  };
  const scrolled = () => {
    const y = env.scrollY();
    if (y === lastY) return;
    const clamped = y < lastY && y >= env.maxScrollY() - 1;
    if (screen === null) settle();
    else if (!clamped) screen -= y - lastY;
    lastY = y;
  };
  return {
    resized() {
      // A scroll not yet reported counts first.
      scrolled();
      const box = env.box();
      if (screen === null || !box) return (settle(), 0);
      const want = screen;
      const dy = box.bottom - want;
      if (Math.abs(dy) < NOISE_PX || !onScreen(want, box.bottom - box.top) || !env.inUse() || env.now() - elsewhereAt < ELSEWHERE_MS) return (settle(), 0);
      env.scrollBy(dy);
      lastY = env.scrollY();
      // Browsers scroll by whole pixels (WebKit) or stop at the page's end: keep aiming at the same pixel
      // so a fraction left over is paid back next time, unless the page couldn't go that far.
      const after = env.box()?.bottom ?? null;
      screen = after !== null && Math.abs(after - want) < 1 ? want : after;
      return dy;
    },
    scrolled,
    viewport() {
      scrolled();
      const v = env.view();
      const was = lastView;
      const grew = v.bottom - v.top > was.bottom - was.top;
      lastView = v;
      let dy = 0;
      const box = env.box();
      if (box && env.inUse()) {
        if (grew && down !== null) {
          // The keyboard went: back down to where it was (the browser may already have scrolled some of the way).
          dy = box.bottom - down;
          down = null;
        } else if (!grew && box.bottom > v.bottom && screen !== null && onScreen(screen, box.bottom - box.top, was)) {
          // A keyboard came up over the field (some of it was showing a moment ago): lift it just clear.
          dy = Math.ceil(box.bottom - v.bottom);
          down ??= screen;
        }
      }
      if (!env.inUse()) down = null;
      if (dy) env.scrollBy(dy);
      settle();
      return dy;
    },
    elsewhere() {
      elsewhereAt = env.now();
    }
  };
}

/**
 * Holds `target` (inside `zone`) in place on screen while `inUse()` says so.
 * `zone` is the composer: presses and keys inside it are the composer's own.
 */
export function useStayPut(zone: RefObject<HTMLElement | null>, target: () => HTMLElement | null, inUse: () => boolean): void {
  const read = useRef({ target, inUse });
  read.current = { target, inUse };
  useEffect(() => {
    const root = zone.current;
    if (!root || typeof window === "undefined") return;
    const vv = window.visualViewport;
    const keeper = placeKeeper({
      box() {
        const el = read.current.target();
        if (!el || !el.isConnected) return null;
        const r = el.getBoundingClientRect();
        // display: none (the room behind a phone's views pane) draws nothing.
        return r.width === 0 && r.height === 0 ? null : { top: r.top, bottom: r.bottom };
      },
      scrollY: () => window.scrollY,
      maxScrollY: () => document.documentElement.scrollHeight - window.innerHeight,
      view: () => (vv ? { top: vv.offsetTop, bottom: vv.offsetTop + vv.height } : { top: 0, bottom: window.innerHeight }),
      scrollBy: (dy) => window.scrollBy({ top: dy, left: 0, behavior: "instant" as ScrollBehavior }),
      inUse: () => read.current.inUse(),
      now: () => performance.now()
    });
    const resized = () => keeper.resized();
    const scrolled = () => keeper.scrolled();
    const viewport = () => keeper.viewport();
    const press = (e: Event) => {
      if (!(e.target instanceof Node) || !root.contains(e.target)) keeper.elsewhere();
    };
    // Any change above the field changes the height of the page, the room or the place around it.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resized);
    for (const el of new Set([document.documentElement, document.body, root.closest("main"), root.parentElement])) if (el) ro?.observe(el);
    window.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("resize", viewport);
    vv?.addEventListener("resize", viewport);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", press, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("resize", viewport);
      vv?.removeEventListener("resize", viewport);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", press, true);
    };
  }, [zone]);
}

/**
 * The field never shrinks below its empty height. An empty field sizes
 * itself to its prompt (`field-sizing: content`), which wraps to two lines on
 * a phone ("Ask Rowan about this project"); without a floor the first letter
 * typed shrank it by a line and every send grew it back. The floor is the
 * prompt's height at the field's current width, measured whenever the field
 * is empty, its width changes or its prompt does.
 */
export function usePromptFloor(field: RefObject<HTMLTextAreaElement | null>, prompt: string | undefined): void {
  useEffect(() => {
    const el = field.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = -1;
    const measure = () => {
      el.style.minHeight = "";
      el.style.minHeight = `${el.offsetHeight}px`;
      width = el.clientWidth;
    };
    // With words in it the prompt can't be measured: the floor waits until the field is empty again.
    const check = () => {
      if (!el.value && (el.clientWidth !== width || el.offsetHeight !== parseFloat(el.style.minHeight))) measure();
    };
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (!el.value) measure();
    return () => {
      ro.disconnect();
      el.style.minHeight = "";
    };
  }, [field, prompt]);
}
