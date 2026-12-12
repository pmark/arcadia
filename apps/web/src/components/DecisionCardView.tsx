import { useState } from "react";
import type { DecisionCard, Persona, ProjectSummary } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { Mark } from "./Mark.tsx";
import { Scope } from "./Scope.tsx";
import { ExtLink } from "./ExtLink.tsx";
import { CardEvidence } from "./CardEvidence.tsx";
import { openCompanion } from "../client/talk.tsx";
import { aboutLabel } from "../client/ask.ts";
import { Markdown } from "./Markdown.tsx";

/** Longer than about one sentence, a card's body is a record: folded behind "Read the full record". */
const SHORT_BODY = 160;

/**
 * DESIGN.md §6.4: only a Card asks for anything. One question, up to four
 * options with a one-line consequence, a marked recommendation, answered in
 * place, then sealed with who and when. Answer buttons never take the brand
 * accent (DESIGN.md §4).
 */
export function DecisionCardView({
  card,
  project,
  compact = false,
  ask = true
}: {
  card: DecisionCard;
  project?: Pick<ProjectSummary, "title" | "brand"> | null;
  people?: Persona[];
  compact?: boolean;
  /** Show "Ask about this" (opens the companion on this card). Off inside a sheet, which has its own. */
  ask?: boolean;
}) {
  const { run, busy, error } = useWrite();
  const [choice, setChoice] = useState<string | null>(card.recommended);
  const [note, setNote] = useState("");
  const [noting, setNoting] = useState(false);
  const sealed = !!card.answer;
  const status = card.answer?.by === "arcadia" ? "idle" : sealed ? "done" : card.kind === "failed" ? "failed" : card.kind === "done" ? "done" : "attention";
  // DESIGN.md §6.4: up to four options. If the loop sends more, keep the
  // recommended one in view; the rest stay reachable behind "More".
  const [more, setMore] = useState(false);
  const recommended = card.options.find((o) => o.id === card.recommended);
  const firstFour = card.options.slice(0, 4);
  const shown = more ? card.options : recommended && !firstFour.includes(recommended) ? [...card.options.slice(0, 3), recommended] : firstFour;
  const info = card.options.length === 0;
  const qid = `card-q-${card.id}`;
  const artifacts = card.artifacts ?? [];
  // DESIGN.md §5: one plain sentence on screen; a worker's longer record waits behind a fold.
  // A permission card ("permit:…") shows the worker's exact command right above Allow, so it is never folded.
  const permit = card.questionKey.startsWith("permit:");
  const recordOnly = !sealed && !permit && (artifacts.length > 0 || card.body.length > SHORT_BODY);
  // A link the evidence already shows isn't repeated in the footer.
  const shownLinks = new Set(artifacts.flatMap((a) => (a.kind === "link" ? [a.url] : [])));

  const body = (
    <article className="panel card stack" data-kind={card.kind} data-sealed={sealed ? "" : undefined} aria-labelledby={qid}>
      <div className="row">
        <StatusGlyph status={status} size="lg" />
        {project && <Mark brand={project.brand} size="md" fallback={project.title} />}
        <h3 id={qid} className="t-heading grow">
          {card.title}
        </h3>
      </div>
      {artifacts.length > 0 && !sealed && <CardEvidence cardId={card.id} artifacts={artifacts} />}
      {card.body && (!compact || permit) && !recordOnly && <Markdown text={card.body} compact className="t-small" />}

      {sealed ? (
        <Sealed card={card} />
      ) : (
        <>
          {!info && (
          <div className="options" role="radiogroup" aria-label="Options">
            {shown.map((o) => (
              <button
                key={o.id}
                type="button"
                className="option"
                role="radio"
                aria-checked={choice === o.id}
                aria-pressed={choice === o.id}
                data-recommended={card.recommended === o.id ? "" : undefined}
                onClick={() => setChoice(o.id)}
              >
                <span className="option-dot" aria-hidden="true" />
                <span className="row">
                  <span className="option-label grow">{o.label}</span>
                  {card.recommended === o.id && (
                    <span className="t-label recommend" title="Recommended">
                      ★ Recommended
                    </span>
                  )}
                </span>
                <span className="option-consequence">{o.consequence}</span>
              </button>
            ))}
            {card.options.length > shown.length && (
              <button type="button" className="btn btn-quiet" onClick={() => setMore(true)}>
                {card.options.length - shown.length} more
              </button>
            )}
          </div>
          )}
          {card.body && !compact && recordOnly && (
            <details className="record">
              <summary className="t-small">Read the full record</summary>
              <Markdown text={card.body} compact className="t-small" />
            </details>
          )}
          {noting && (
            <textarea className="field" rows={2} placeholder="Add a note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
          )}
          <div className="spread">
            <div className="row-tight">
              {card.links.filter((url) => !shownLinks.has(url)).map((url) => (
                <ExtLink key={url} url={url} className="btn btn-quiet" />
              ))}
              {!noting && (
                <button type="button" className="btn btn-quiet" onClick={() => setNoting(true)}>
                  Add note
                </button>
              )}
              {ask && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => openCompanion({ open: true, slug: card.project, about: { kind: "card", id: card.id }, label: aboutLabel({ kind: "card", id: card.id }, { card }) })}
                >
                  Ask about this
                </button>
              )}
            </div>
            <button
              type="button"
              className="btn btn-answer"
              disabled={(!info && !choice) || busy}
              onClick={() => void run((s) => s.answerCard(card.id, { optionId: info ? null : choice, note: note.trim() || undefined }))}
            >
              {busy ? "Sending…" : info ? "Seen" : "Answer"}
            </button>
          </div>
          {error && (
            <p className="t-small" role="alert">
              <StatusGlyph status="failed" size="sm" /> {error.message}
            </p>
          )}
        </>
      )}
    </article>
  );
  return project ? (
    <Scope kind="project" brand={project.brand}>
      {body}
    </Scope>
  ) : (
    body
  );
}

function Sealed({ card }: { card: DecisionCard }) {
  const answer = card.answer!;
  const option = answer.optionId ? card.options.find((o) => o.id === answer.optionId) : undefined;
  const when = new Date(answer.answeredAt);
  const day = when.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  // Arcadia closes a question nobody can act on any more; it chose nothing, so no option shows and its note is its reason.
  if (answer.by === "arcadia") {
    return (
      <div className="seal" aria-label="Closed by Arcadia">
        <StatusGlyph status="idle" size="md" label="Closed" />
        <div className="grow">
          <div className="option-label">Closed by Arcadia</div>
          {answer.note && <div className="t-small">{answer.note}</div>}
        </div>
        <time className="t-label" dateTime={answer.answeredAt} title={when.toLocaleString()}>
          Arcadia · {day}
        </time>
      </div>
    );
  }
  return (
    <div className="seal" aria-label="Answered">
      <StatusGlyph status="done" size="md" label="Answered" />
      <div className="grow">
        <div className="option-label">{option?.label ?? answer.optionId ?? "Seen"}</div>
        {answer.note && <div className="t-small">“{answer.note}”</div>}
      </div>
      <time className="t-label" dateTime={answer.answeredAt} title={when.toLocaleString()}>
        You · {day}
      </time>
    </div>
  );
}
