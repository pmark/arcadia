import { useState, type ReactNode } from "react";
import type { BoardStep } from "../contract/operator.ts";
import { openRoom } from "../client/composer.ts";
import { useTalk } from "../client/talk.tsx";
import { ASK_WORDS, type AnotherWay } from "../design/anotherWay.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

type Asked = { state: "asking" } | { state: "failed" } | { state: "answered"; storedOnly: boolean };

/**
 * One different way through a step that has been put off twice, beside Later.
 * Pressing it asks the Project's coordinator about this part; when the message
 * is written, the step itself changes and the sheet shows it.
 */
export function AnotherWayOffer({ step, at, way, busy, later, onNotDoing }: { step: BoardStep; at: number; way: AnotherWay; busy: boolean; /** The sheet's own Later, drawn beside the offer. */ later: ReactNode; onNotDoing: () => void }) {
  const { send, error } = useTalk();
  const [asked, setAsked] = useState<Asked | null>(null);
  const ask = async (kind: "write" | "talk") => {
    setAsked({ state: "asking" });
    const sent = send(step.project, ASK_WORDS[kind], { about: { kind: "step", code: step.code, ...(at >= 0 ? { at } : {}) } });
    // Talking happens in the Project's room, where the answer is already arriving.
    if (kind === "talk") openRoom(step.project);
    const result = await sent;
    setAsked(result ? { state: "answered", storedOnly: result.storedOnly } : { state: "failed" });
  };

  const open = asked?.state !== "asking" && asked?.state !== "answered";
  if (way === "needed")
    return (
      <section className="another-way stack" aria-label="Is this still needed?">
        <p>This has come back a few times. Is it still needed?</p>
        <div className="another-way-choices">
          <button type="button" className="btn" disabled={busy} onClick={onNotDoing}>
            No, not doing it
          </button>
          {later}
        </div>
      </section>
    );
  return (
    <section className="another-way stack" aria-label="Another way">
      {open && <p>{way === "write" ? "Writing it is often the slow part. Arcadia can do that for you." : "This has come back a couple of times. There may be an easier way."}</p>}
      <div role="status">
        {asked?.state === "asking" && <p>{way === "write" ? "Being written now. You can leave; it will be waiting here." : "Asking now."}</p>}
        {asked?.state === "answered" && <p>{asked.storedOnly ? "Saved in the conversation. The coordinator is off right now, so nobody has read it yet." : "There's an answer in the conversation."}</p>}
      </div>
      <div className="another-way-choices">
        {open && (
          <button type="button" className="btn" onClick={() => void ask(way)}>
            {way === "write" ? "Write it for me" : "Talk it through"}
          </button>
        )}
        {asked?.state === "answered" && (
          <button type="button" className="btn" onClick={() => openRoom(step.project)}>
            Open the conversation
          </button>
        )}
        {later}
      </div>
      {asked?.state === "failed" && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error?.slug === step.project ? error.error.message : "That didn't go through. Try again."}
        </p>
      )}
    </section>
  );
}
