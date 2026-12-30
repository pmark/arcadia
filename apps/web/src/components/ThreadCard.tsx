import { withoutCode } from "../design/titles.ts";
import { useEffect, useState } from "react";
import type { DecisionCard, Persona, PersonaId } from "../contract/operator.ts";
import { notifyWrote, useBump, useSource, useWrite } from "../client/data.tsx";
import { answerSoon, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { DecisionDetails, DecisionScope, isDeliberate, PendingStrip, ReplyTiming } from "./DecisionCardView.tsx";
import { CardEvidence } from "./CardEvidence.tsx";
import { CardPattern } from "./CardPattern.tsx";
import { Insignia } from "./Insignia.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { namedCard } from "../contract/personaNames.ts";

/**
 * A question, opened in place in the room's thread list: an amber edge, ▲,
 * who asks, the question, its evidence and options with ★ on the recommended one.
 *
 * A routine question answers with one tap (client/answerSoon.ts: a few
 * seconds with Undo, then it goes). One that must always be asked keeps the
 * deliberate form: pick, then ✓, with the exact request in view.
 */
export function ThreadCard({ card: stored, asker, people }: { card: DecisionCard; asker: PersonaId; people: Persona[] }) {
  // Read with the operator's agent names; answers go by the stored card's ids.
  const card = namedCard(stored);
  const source = useSource();
  const bump = useBump();
  const { run, busy, error } = useWrite();
  const soon = usePendingAnswer(card.id);
  const [selection, setSelection] = useState<{ cardId: string; optionId: string } | null>(null);
  const choice = selection?.cardId === card.id ? selection.optionId : null;
  const sealed = !!card.answer;
  // Answered elsewhere while one waited here: the waiting one is dropped, never sent.
  useEffect(() => {
    if (sealed && soon && !soon.pending.members && soon.kind !== "sending") undoAnswer(card.id);
  }, [sealed, soon, card.id]);

  const plain = card.plain?.request ? card.plain : undefined;
  const question = plain ? plain.sentence : withoutCode(card.title);
  const starred = plain ? plain.safe.optionId : card.recommended;
  const deliberate = isDeliberate(card);
  const permit = card.questionKey.startsWith("permit:");
  const artifacts = card.artifacts ?? [];
  const who = people.find((p) => p.id === asker);
  const askerName = who ? who.name : asker[0].toUpperCase() + asker.slice(1);
  const qid = `thread-card-${card.id}`;

  const tap = (o: { id: string; label: string; consequence: string }) =>
    answerSoon({ cardId: card.id, optionId: o.id, label: o.label, consequence: o.consequence }, async () => {
      await source.answerCard(card.id, { optionId: o.id });
      bump();
      notifyWrote();
    });

  return (
    <article className="thread-card stack card-surface" data-permission={permit ? "" : undefined} aria-label={`Card from ${askerName}: ${question}`}>
      <CardPattern loading={busy || soon?.kind === "sending"} />
      <div className="row thread-card-head">
        <StatusGlyph status="attention" size="md" label="Needs you" />
        <Insignia persona={asker} size="md" plate people={people} />
        <h3 id={qid} className="t-heading grow thread-card-q">
          {question}
        </h3>
      </div>
      <DecisionScope card={card} />
      {artifacts.length > 0 && <CardEvidence cardId={card.id} artifacts={artifacts} />}
      {card.kind === "product-outage" ? (
        <p className="t-small">{card.body}</p>
      ) : soon && !deliberate ? (
        <PendingStrip state={soon} cardId={card.id} />
      ) : card.options.length === 0 ? (
        <button type="button" className="option thread-card-seen" disabled={busy} onClick={() => void run((s) => s.answerCard(card.id, { optionId: null }))} aria-label="Seen">
          <CheckGlyph />
        </button>
      ) : (
        <div className="options" role={deliberate ? "radiogroup" : "group"} aria-labelledby={qid}>
          {card.options.map((o) => {
            const star = starred === o.id;
            return (
              <button
                key={o.id}
                type="button"
                className={deliberate ? "option" : "option option-tap"}
                role={deliberate ? "radio" : undefined}
                aria-checked={deliberate ? choice === o.id : undefined}
                data-recommended={star ? "" : undefined}
                data-quiet={star ? undefined : ""}
                onClick={() => (deliberate ? setSelection({ cardId: card.id, optionId: o.id }) : tap(o))}
              >
                <span className="row-tight">
                  {star && (
                    <span className="thread-card-star" aria-hidden="true">
                      ★
                    </span>
                  )}
                  <span className="option-label grow">{o.label}</span>
                  {star && plain && (
                    <span className="t-label recommend">Safe pick{plain.safe.label !== o.label ? `: ${plain.safe.label}` : ""}</span>
                  )}
                </span>
                <span className="option-consequence">{o.consequence}</span>
                {star && <span className="sr-only">Recommended.</span>}
              </button>
            );
          })}
        </div>
      )}
      {!soon && card.options.length > 0 && <ReplyTiming deliberate={deliberate} />}
      <DecisionDetails card={card} />
      {deliberate && card.options.length > 0 && (
        <div className="row thread-card-send">
          <button
            type="button"
            className="btn btn-answer"
            disabled={!choice || busy}
            aria-label={choice ? `Answer: ${card.options.find((o) => o.id === choice)?.label ?? choice}` : "Answer: pick an option first"}
            onClick={() => void run((s) => s.answerCard(card.id, { optionId: choice }))}
          >
            <CheckGlyph />
          </button>
        </div>
      )}
      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}
    </article>
  );
}

function CheckGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
