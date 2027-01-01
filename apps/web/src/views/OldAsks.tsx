import { useState } from "react";
import { ProjectGroups } from "../components/ProjectGroups.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { useSourceWithRefresh } from "../client/data.tsx";
import { href } from "../client/router.ts";
import type { DecisionCard, ProjectSummary } from "../contract/operator.ts";
import { turnedDownWords } from "../design/nextWords.ts";
import { Part } from "./NextPart.tsx";

/**
 * Requests from agents that nobody answered for a week. Age only asks: nothing
 * starts ticked, and each title opens the whole request. One press turns down
 * what is ticked, one settlement at a time through the card's own Reject, and
 * a refusal stays beside its request.
 */
export function OldAsks({ asks, projectOf, live }: { asks: DecisionCard[]; projectOf: (slug: string) => ProjectSummary | null; live: boolean }) {
  const { source, refresh } = useSourceWithRefresh();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
  const [at, setAt] = useState<{ n: number; of: number } | null>(null);
  const [said, setSaid] = useState("");
  const left = asks.filter(({ id }) => !gone.has(id));
  const chosen = left.filter(({ id }) => ticked.has(id));
  const turnDown = async () => {
    let [done, refused] = [0, 0];
    setFailed({});
    setSaid("");
    for (const [index, card] of chosen.entries()) {
      setAt({ n: index + 1, of: chosen.length });
      try {
        await source.answerCard(card.id, { optionId: "reject", note: "Turned down by the operator: no longer needed", ...(card.selectionRevision ? { expectedRevision: card.selectionRevision } : {}) });
        done++;
        setGone((was) => new Set(was).add(card.id));
      } catch (error) {
        refused++;
        setFailed((was) => ({ ...was, [card.id]: error instanceof Error ? error.message : "It didn't go through." }));
      }
    }
    setAt(null);
    setSaid(turnedDownWords(done, refused));
    refresh();
  };
  if (left.length === 0 && !said) return null;
  return (
    <Part title={left.length === 1 ? "An old request from an agent" : "Old requests from agents"} line={left.length > 0 ? `${left.length === 1 ? "It has" : "They have"} waited over a week. Turn down what you no longer want.` : undefined}>
      {left.length > 0 && <>
        <ProjectGroups items={left} projectOf={projectOf} keyOf={({ id }) => id}>
          {(card) => <>
            <div className="row">
              <label className="row next-pick grow">
                <input type="checkbox" checked={ticked.has(card.id)} disabled={at !== null} onChange={({ target }) => setTicked((was) => {
                  const now = new Set(was);
                  if (target.checked) now.add(card.id);
                  else now.delete(card.id);
                  return now;
                })} />
                <span className="grow next-title">{card.title}</span>
              </label>
              <a className="btn btn-quiet" href={href({ name: "board", step: null, focus: { kind: "card", id: card.id } })} aria-label={`Read “${card.title}”`}>Read it</a>
            </div>
            {failed[card.id] && <p className="t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {failed[card.id]}</p>}
          </>}
        </ProjectGroups>
        <p className="t-small">Turning one down is recorded, and nothing it asked for happens. It can't be undone here, but an agent can ask again.</p>
        <button type="button" className="btn btn-large" disabled={!live || at !== null || chosen.length === 0} onClick={() => void turnDown()}>
          {at ? `Turning down ${at.n} of ${at.of}` : chosen.length === 0 ? "Turn down what I tick" : chosen.length === 1 ? "Turn down this one" : `Turn down these ${chosen.length}`}
        </button>
      </>}
      {said && <p role="status">{said}</p>}
    </Part>
  );
}
