import { useState } from "react";
import type { DecisionCard, Persona, PlainAsk, ProjectSummary } from "../contract/operator.ts";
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
  // The ask in everyday words, when the host wrote them: the sentence leads, the request moves behind "Details".
  const plain = card.plain;
  const safe = plain?.safe.optionId ?? null;
  const recordOnly = !sealed && !permit && !plain && (artifacts.length > 0 || card.body.length > SHORT_BODY);
  // A link the evidence already shows isn't repeated in the footer.
  const shownLinks = new Set(artifacts.flatMap((a) => (a.kind === "link" ? [a.url] : [])));
  // The exact request always stays in view, one compact line above the options: the sentence explains it, never replaces it.
  const fenced = plain && !sealed ? firstFence(card.body) : null;
  // A long request (a whole file to write) shows its start; the rest is under Details.
  const exact = fenced && fenced.length > EXACT_MAX ? `${fenced.slice(0, EXACT_MAX)}…` : fenced;

  // The technical request stays one tap away: the card's own title and the worker's exact words.
  const details = plain && (
    <details className="record">
      <summary className="t-small">Details</summary>
      <p className="t-small">{card.title}</p>
      {card.body && <Markdown text={card.body} compact className="t-small" />}
    </details>
  );

  const body = (
    <article className="panel card stack" data-kind={card.kind} data-sealed={sealed ? "" : undefined} aria-labelledby={qid}>
      <div className="row">
        <StatusGlyph status={status} size="lg" />
        {project && <Mark brand={project.brand} size="md" fallback={project.title} />}
        <h3 id={qid} className="t-heading grow">
          {plain ? plain.sentence : card.title}
        </h3>
      </div>
      {plain && !sealed && <PlainFacts plain={plain} />}
      {exact && (
        <code className="plain-command t-small">
          {exact}
        </code>
      )}
      {artifacts.length > 0 && !sealed && <CardEvidence cardId={card.id} artifacts={artifacts} />}
      {card.body && (!compact || permit) && !recordOnly && !plain && <Markdown text={card.body} compact className="t-small" />}

      {sealed ? (
        <>
          <Sealed card={card} />
          {details}
        </>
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
                data-recommended={card.recommended === o.id || safe === o.id ? "" : undefined}
                onClick={() => setChoice(o.id)}
              >
                <span className="option-dot" aria-hidden="true" />
                <span className="row">
                  <span className="option-label grow">{o.label}</span>
                  {safe === o.id ? (
                    <span className="t-label recommend" title="Recommended">
                      <span aria-hidden="true">★ </span>Safe pick{plain && plain.safe.label !== o.label ? `: ${plain.safe.label}` : ""}<span className="sr-only">, recommended</span>
                    </span>
                  ) : (
                    card.recommended === o.id && (
                      <span className="t-label recommend" title="Recommended">
                        ★ Recommended
                      </span>
                    )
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
          {details}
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

/** The first fenced block of a card's body: a permission card's exact command, file or address (src/loop/permit.ts describeAsk). */
const EXACT_MAX = 400;

export function firstFence(body: string): string | null {
  const match = /(?:^|\n)(`{3,})[^\n`]*\n([\s\S]*?)\n\1(?:\n|$)/.exec(body);
  return match && match[2].trim() ? match[2] : null;
}

/** The four questions every ask answers (Zen Mode §4.3), as a compact description list. */
function PlainFacts({ plain }: { plain: PlainAsk }) {
  const rows: [string, string][] = [
    ["Happens", plain.happens],
    ["Undo", plain.undo],
    ["Costs", plain.cost],
    ["Seen by", plain.seenBy]
  ];
  return (
    <dl className="plain-facts t-small">
      {rows.map(([term, value]) => (
        <div key={term} className="plain-fact">
          <dt className="t-label">{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
      {(plain.tier === "always-ask" || plain.tier === "never-routine") && (
        <div className="plain-fact">
          <dt className="t-label">Rule</dt>
          <dd>Always ask</dd>
        </div>
      )}
    </dl>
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
      <div className="seal" role="group" aria-label="Closed by Arcadia">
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
    <div className="seal" role="group" aria-label="Answered">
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
