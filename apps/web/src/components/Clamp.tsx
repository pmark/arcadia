import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/**
 * Compact by default: text folds to a few lines with a More button that
 * opens it in place (never a new page). Only the eye is clamped; the whole
 * text is always in the page, so a screen reader or voice read-back gets
 * all of it. The button shows only when something is actually hidden.
 */
export function Clamp({ lines = 3, children, className = "" }: { lines?: number; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === "undefined") return;
    // Watch the content as well as the capped box: a late font swap changes the content's height, not the box's.
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [open, children]);
  return (
    <div className={`clamp-wrap ${className}`}>
      <div ref={box} className="clamp" data-open={open ? "" : undefined} data-over={over && !open ? "" : undefined} style={{ "--clamp-lines": lines } as CSSProperties}>
        {children}
      </div>
      {(over || open) && (
        <button type="button" className="btn btn-quiet btn-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}
