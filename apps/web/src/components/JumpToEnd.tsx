import { useEffect, useState, type RefObject } from "react";

/**
 * The standard "jump to the newest" button for a chat: it shows only while
 * the end of the thread is out of view, and one tap brings it back. `root`
 * is the scrolling box (the companion's body); without it, the page scrolls.
 */
export function JumpToEnd({ end, root, className = "" }: { end: RefObject<HTMLElement | null>; root?: RefObject<HTMLElement | null>; className?: string }) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const el = end.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting), { root: root?.current ?? null });
    io.observe(el);
    return () => io.disconnect();
  }, [end, root]);
  if (!away) return null;
  return (
    <button
      type="button"
      className={`btn jump-end ${className}`}
      aria-label="Jump to the newest message"
      title="Newest"
      onClick={() => {
        const box = root?.current;
        if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
        else end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
      }}
    >
      <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 3 V12 M4 8.5 L8 12.5 L12 8.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
