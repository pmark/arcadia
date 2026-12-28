/**
 * The merge button under glass: something is coming that only the operator can
 * merge, and it isn't time. It can't be pressed; a tap turns the glass into a
 * little screen that says what is going on. It lifts by itself (views/cover.ts).
 */
import { useEffect, useState } from "react";
import { useAloud } from "../client/aloud.ts";
import { useOverHttp } from "../client/data.tsx";
import type { FlowPr } from "../contract/prFlow.ts";
import type { Cover } from "../views/cover.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

const LIGHT = { done: "done", now: "working now", bad: "has a problem", wait: "not yet" } as const;
const MARK = { done: "✓", now: "●", bad: "!", wait: "○" } as const;

export function MergeGlass({ cover, aloud, onOpen, onFix }: { cover: Cover; /** It may be spoken. */ aloud: boolean; /** The change it is opened on, or null. */ onOpen: (key: string | null) => void; onFix: (pr: FlowPr) => void }) {
  // Kept by change, so the next one to come starts under plain glass.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === cover.key;
  useEffect(() => {
    if (!open) return;
    onOpen(cover.key);
    return () => onOpen(null);
  }, [open, cover.key, onOpen]);
  useAloud(open && aloud ? `Not yet. ${cover.now}. ${cover.said}` : null, useOverHttp());
  return (
    <div className="merge-glass" data-open={open ? "" : undefined}>
      <button type="button" className="merge-glass-pane" aria-expanded={open} aria-label={open ? undefined : "Launch: not yet. See what's going on."} onClick={() => setOpenOn(open ? null : cover.key)} onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        // It closes the glass alone, not the visit behind it.
        e.preventDefault();
        setOpenOn(null);
      }}>
        {open ? (
          <span className="merge-lcd">
            <span className="merge-lcd-now">{cover.now}</span>
            <span>{cover.said}</span>
            <span className="merge-lcd-lights">
              {cover.lights.map(({ name, light }) => (
                <span key={name} data-light={light}>
                  <span aria-hidden="true">{MARK[light]} </span>{name}<span className="sr-only"> {LIGHT[light]}. </span>
                </span>
              ))}
            </span>
            <span className="merge-lcd-title">“{cover.title}”{cover.more > 0 && ` and ${cover.more} more`}</span>
          </span>
        ) : (
          <span className="merge-glass-under" aria-hidden="true"><StatusGlyph status="waiting" size="lg" label="" /> Launch</span>
        )}
      </button>
      {open && cover.exact && <details className="record"><summary>Details</summary><p>{cover.exact}</p></details>}
      {open && cover.fix && <button type="button" className="btn btn-primary btn-large" onClick={() => onFix(cover.fix!)}>{cover.fix.stage === "needs-fix" ? "Fix it" : "Try again"}</button>}
    </div>
  );
}
