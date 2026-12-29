import { useState, type ReactNode } from "react";
import type { BoardStep } from "../contract/operator.ts";
import { openRoom } from "../client/composer.ts";
import { useTalk } from "../client/talk.tsx";
import { ASK_WORDS, type AnotherWay } from "../design/anotherWay.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

type Asked = { state: "asking" } | { state: "failed" } | { state: "sent"; outcome: "answered" | "unread" | "unanswered" };

const SENT_WORDS = {
  answered: "There's an answer in the conversation.",
  unread: "Saved in the conversation. The coordinator is off right now, so nobody has read it yet.",
  unanswered: "Saved in the conversation. No answer came back yet."
};

/**
 * One different way through a step that has been put off twice, beside Later.
 * Pressing it asks the Project's coordinator about this part; when the message
 * is written, the step itself changes and the sheet shows it.
 */
export function AnotherWayOffer({ step, at, way, busy, later, onNotDoing, inline }: { step: BoardStep; at: number; way: AnotherWay; busy: boolean; /** The sheet's own Later, drawn beside the offer. */ later: ReactNode; onNotDoing: () => void; inline?: boolean }) {
  const { send, error, pending } = useTalk();
  const [asked, setAsked] = useState<Asked | null>(null);
  const ask = async (kind: "write" | "talk") => {
    setAsked({ state: "asking" });
    const sent = send(step.project, ASK_WORDS[kind], { about: { kind: "step", code: step.code, ...(at >= 0 ? { at } : {}) } });
    // Talking happens in the Project's room, where the answer is already arriving.
    if (kind === "talk" && !inline) openRoom(step.project);
    const result = await sent;
    setAsked(result ? { state: "sent", outcome: result.storedOnly ? "unread" : result.reply ? "answered" : "unanswered" } : { state: "failed" });
  };
  // This offer's own question may already be on its way from an earlier look at this step: asking again would cut it off.
  const turn = pending[step.project];
  const about = turn?.about;
  const underway = way !== "needed" && turn?.words === ASK_WORDS[way] && !turn.reply && about?.kind === "step" && about.code === step.code;
  const asking = underway || asked?.state === "asking";

  const open = !asking && asked?.state !== "sent";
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
        {asking && <p>{turn?.said && way === "write" ? "Being written now. You can leave and come back." : "Asking now."}</p>}
        {!asking && asked?.state === "sent" && <p>{SENT_WORDS[asked.outcome]}</p>}
      </div>
      <div className="another-way-choices">
        {open && (
          <button type="button" className="btn" disabled={busy} onClick={() => void ask(way)}>
            {way === "write" ? "Write it for me" : "Talk it through"}
          </button>
        )}
        {!inline && !asking && asked?.state === "sent" && (
          <button type="button" className="btn" onClick={() => openRoom(step.project)}>
            Open the conversation
          </button>
        )}
        {later}
      </div>
      {!asking && asked?.state === "failed" && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error?.slug === step.project ? error.error.message : "That didn't go through. Try again."}
        </p>
      )}
    </section>
  );
}
