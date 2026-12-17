/**
 * "Ask about this" inside a sheet (a Focus Board step, a task): the same one
 * interaction as a Decision card's (client/composer.ts askAbout). The sheet
 * closes into its Project's room, whose composer takes the item as a
 * removable chip, with a way back to this button. No second composer opens
 * here. A step whose Project isn't set up yet can't be asked about: the
 * button says so in place and shows how to set it up.
 *
 * Voice: "ask about this" presses it (the `arcadia:ask` event).
 */
import { useEffect, useRef, useState } from "react";
import type { About } from "../contract/operator.ts";
import { askAbout, askMark } from "../client/composer.ts";
import { CloseGlyph } from "./VoiceDock.tsx";
import { SetUpProject } from "./SetUpProject.tsx";

export function InlineAsk({ slug, projectTitle, registered, about, label }: { slug: string; projectTitle: string; registered: boolean; about: About; label: string }) {
  const [setup, setSetup] = useState(false);
  const press = useRef<() => void>(() => {});
  press.current = () => (registered ? void askAbout({ slug, about, label }) : setSetup(true));
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      press.current();
    };
    window.addEventListener("arcadia:ask", on);
    return () => window.removeEventListener("arcadia:ask", on);
  }, []);

  if (setup && !registered) {
    return (
      <section className="ask-inline panel-sunken stack" aria-label={`Set up ${projectTitle} to ask about ${label}`}>
        <div className="spread">
          <span className="t-label">{projectTitle} isn't set up yet</span>
          <button type="button" className="btn btn-quiet ask-close" onClick={() => setSetup(false)} aria-label="Close" title="Close">
            <CloseGlyph />
          </button>
        </div>
        <SetUpProject slug={slug} title={projectTitle} />
      </section>
    );
  }
  return (
    <button type="button" className="btn ask-open" data-ask-about={askMark(about)} onClick={() => press.current()}>
      <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.5 3.5 H13.5 V10.5 H7 L4 13 V10.5 H2.5 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      Ask about this
    </button>
  );
}
