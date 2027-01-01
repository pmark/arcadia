import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

/** Past this share of its own width, or flung faster than this (px per ms), a card goes. */
const FAR = 0.3;
const FAST = 0.5;
/** Less than this is a tap or a scroll. */
const SLOP = 8;
/** As long as the card takes to leave (styles: .swipe-card[data-leaving]). */
const LEAVES_MS = 160;

export type Side = "left" | "right";

/**
 * A card to swipe away to either side. The same two choices are buttons beside
 * it, so nothing needs a swipe: the arrow keys work on the card as well. Up and
 * down still scroll the page.
 */
export function SwipeCard({ label, left, right, off, leaving, onSwipe, children }: {
  label: string;
  /** What each side means, shown on the card while it is pulled there. */
  left: string;
  right: string;
  off: boolean;
  /** A button sent it off: it leaves the same way. */
  leaving: Side | null;
  onSwipe: (side: Side) => void;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  const from = useRef<{ id: number; x: number; y: number; at: number; held: boolean } | null>(null);
  const [pull, setPull] = useState(0);
  const side: Side | null = pull < -SLOP ? "left" : pull > SLOP ? "right" : null;
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (off || leaving || !event.isPrimary || event.button !== 0) return;
    from.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, held: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = from.current;
    if (!start || start.id !== event.pointerId) return;
    const [x, y] = [event.clientX - start.x, event.clientY - start.y];
    if (!start.held) {
      if (Math.abs(x) < SLOP && Math.abs(y) < SLOP) return;
      // Up or down is the page's own scroll.
      if (Math.abs(y) >= Math.abs(x)) return void (from.current = null);
      start.held = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setPull(x);
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    const start = from.current;
    from.current = null;
    if (!start?.held || start.id !== event.pointerId) return;
    const x = event.clientX - start.x;
    const speed = Math.abs(x) / Math.max(1, event.timeStamp - start.at);
    if (Math.abs(x) > (card.current?.offsetWidth || Infinity) * FAR || (speed > FAST && Math.abs(x) > SLOP * 4)) onSwipe(x < 0 ? "left" : "right");
    else setPull(0);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (off || leaving || event.target !== event.currentTarget || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    onSwipe(event.key === "ArrowLeft" ? "left" : "right");
  };
  return (
    <div ref={card} className="panel swipe-card" role="group" aria-label={label} tabIndex={0} data-held={pull ? "" : undefined} data-side={leaving ?? side ?? undefined} data-leaving={leaving ?? undefined}
      style={pull && !leaving ? { transform: `translateX(${pull}px) rotate(${pull / 30}deg)` } : undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { from.current = null; setPull(0); }} onKeyDown={key}>
      {(leaving ?? side) && <span className="swipe-says t-heading" aria-hidden="true">{(leaving ?? side) === "left" ? left : right}</span>}
      {children}
    </div>
  );
}

/** Lets a card leave before the next one takes its place. */
export function useLeaving(onGone: (side: Side) => void): [Side | null, (side: Side) => void] {
  const [leaving, setLeaving] = useState<Side | null>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (!leaving) return;
    let told = false;
    const go = () => {
      if (!told) gone.current(leaving);
      told = true;
    };
    const timer = setTimeout(() => {
      setLeaving(null);
      go();
    }, LEAVES_MS);
    // Taken off the screen on its way out (a fresh list, another page): the choice was made all the same.
    return () => {
      clearTimeout(timer);
      go();
    };
  }, [leaving]);
  return [leaving, setLeaving];
}
