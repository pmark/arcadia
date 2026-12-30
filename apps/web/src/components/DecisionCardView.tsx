import { withoutCode } from "../design/titles.ts";
import { useEffect, useRef, useState } from "react";
import { HelpOverTime } from "./HelpOverTime.tsx";
import type { DecisionCard, FixIt, Persona, ProjectSummary } from "../contract/operator.ts";
import { notifyWrote, useBump, useSource, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { isDeliberate } from "../design/deliberate.ts";
import { answerSoon, answerStateOf, sendNow, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { Mark } from "./Mark.tsx";
import { Scope } from "./Scope.tsx";
import { ExtLink } from "./ExtLink.tsx";
import { CardEvidence } from "./CardEvidence.tsx";
import { CardPattern } from "./CardPattern.tsx";
import { askAbout, askMark } from "../client/composer.ts";
import { aboutLabel } from "../client/ask.ts";
import { Markdown } from "./Markdown.tsx";
import { CopyBlock } from "./CopyBlock.tsx";
import { settingsHref } from "../design/settingsRows.ts";
import { namedCard } from "../contract/personaNames.ts";

/** Longer than about one sentence, a card's body is a record: folded behind "Read the full record". */
const SHORT_BODY = 160;

/**
 * DESIGN.md §6.4: only a Card asks for anything. One question, up to four
 * options with a one-line consequence, a marked recommendation, answered in
 * place, then sealed with who and when. Answer buttons never take the brand
 * accent (DESIGN.md §4).
 *
 * One tap answers (client/answerSoon.ts): the answer waits a few seconds with
 * Undo, then goes. Asks that must always be asked (risky permission asks, and
 * permission asks without everyday words) keep the deliberate form: pick, then
 * Answer.
 */
/** True when a card keeps pick-then-Answer instead of one tap (design/deliberate.ts, shared with the Project compass). */
export { isDeliberate };

type DecisionCardProps = {
  card: DecisionCard;
  project?: Pick<ProjectSummary, "title" | "brand"> | null;
  people?: Persona[];
  compact?: boolean;
  /** Show "Ask about this" (the card goes on its room composer's chip). Off inside a sheet, which has its own. */
  ask?: boolean;
  /** The protected focus screen keeps navigation in the current task. */
  showRecoveryLink?: boolean;
};

export function DecisionCardView(props: DecisionCardProps) {
  // The card reads with the operator's agent names; what is answered is still its stored record.
  return <ReviewedCard key={props.card.id} {...props} card={namedCard(props.card)} />;
}

function ReviewedCard(props: DecisionCardProps) {
  const { card } = props;
  const [revision, setRevision] = useState(card.selectionRevision);
  if (!card.answer && card.selectionRevision !== revision) {
    return <div className="stack" role="status">
      <p>This request changed.</p>
      <button type="button" className="btn" onClick={() => {
        if (answerStateOf(card.id)?.pending.members || undoAnswer(card.id)) setRevision(card.selectionRevision);
      }}>Review this request again</button>
    </div>;
  }
  return <DecisionCardBody key={revision} {...props} />;
}

function DecisionCardBody({ card, project, compact = false, ask = true, showRecoveryLink = true }: DecisionCardProps) {
  const { run, busy, error } = useWrite();
  const source = useSource();
  const bump = useBump();
  const [selection, setSelection] = useState<{ cardId: string; optionId: string } | null>(null);
  const choice = selection?.cardId === card.id ? selection.optionId : null;
  const soon = usePendingAnswer(card.id);
  const [note, setNote] = useState("");
  const [noting, setNoting] = useState(false);
  const sealed = !!card.answer;
  // Answered elsewhere (another device, voice, Arcadia) while one waited here: the waiting one is dropped, never sent.
  useEffect(() => {
    if (sealed && soon && !soon.pending.members && soon.kind !== "sending") undoAnswer(card.id);
  }, [sealed, soon, card.id]);
  const status = card.answer?.by === "arcadia" ? "idle" : sealed ? "done" : card.kind === "failed" ? "failed" : card.kind === "done" ? "done" : "attention";
  // DESIGN.md §6.4: up to four options. If the loop sends more, keep the
  // recommended one in view; the rest stay reachable behind "More".
  const [more, setMore] = useState(false);
  // A broken setup: no options and no Answer; Arcadia closes it when its check passes.
  if (card.kind === "fix-it" && card.fixIt) {
    const view = !sealed && soon ? (
      <div className="stack">
        <h2>{withoutCode(card.title)}</h2>
        <PendingStrip state={soon} cardId={card.id} />
      </div>
    ) : <FixItCardView card={card} fixIt={card.fixIt} project={project} />;
    return project ? (
      <Scope kind="project" brand={project.brand}>
        {view}
      </Scope>
    ) : (
      view
    );
  }
  const recommended = card.options.find((o) => o.id === card.recommended);
  const firstFour = card.options.slice(0, 4);
  const shown = more ? card.options : recommended && !firstFour.includes(recommended) ? [...card.options.slice(0, 3), recommended] : firstFour;
  const info = card.options.length === 0;
  const outage = card.kind === "product-outage";
  const qid = `card-q-${card.id}`;
  const artifacts = card.artifacts ?? [];
  // DESIGN.md §5: one plain sentence on screen; a worker's longer record waits behind a fold.
  // A permission card ("permit:…") shows the worker's exact command right above Allow, so it is never folded.
  const permit = card.questionKey.startsWith("permit:");
  // The ask in everyday words, when the host wrote them: the sentence leads, the request moves behind "Details".
  // Everyday words only with the exact request beside them: an older card without it reads as it always did.
  const plain = card.plain?.request ? card.plain : undefined;
  const safe = plain?.safe.optionId ?? null;
  const recordOnly = !outage && !sealed && !permit && !plain && (artifacts.length > 0 || card.body.length > SHORT_BODY);
  // A link the evidence already shows isn't repeated in the footer.
  const shownLinks = new Set(artifacts.flatMap((a) => (a.kind === "link" ? [a.url] : [])));
  const deliberate = isDeliberate(card);
  const oneTap = !deliberate && !info;
  // One tap: the option's label answers; the note, when one is open, goes with it.
  const tap = (o: { id: string; label: string; consequence: string }) => {
    const words = note.trim() || undefined;
    answerSoon({ cardId: card.id, optionId: o.id, label: o.label, consequence: o.consequence }, async () => {
      await source.answerCard(card.id, { optionId: o.id, note: words, expectedRevision: card.selectionRevision });
      bump();
      notifyWrote();
    });
  };

  const body = (
    <article className="panel card stack card-surface" data-kind={card.kind} data-permission={permit ? "" : undefined} data-sealed={sealed ? "" : undefined} aria-labelledby={qid}>
      <CardPattern loading={busy || soon?.kind === "sending"} />
      <div className="row">
        <StatusGlyph status={status} size="lg" />
        {project && <Mark brand={project.brand} size="md" fallback={project.title} project={card.project} />}
        <h3 id={qid} className="t-heading grow">
          {plain ? plain.sentence : withoutCode(card.title)}
        </h3>
      </div>
      {!sealed && <DecisionScope card={card} />}
      {!sealed && !compact && <HelpOverTime help={card.help} />}
      {artifacts.length > 0 && !sealed && <CardEvidence cardId={card.id} artifacts={artifacts} />}
      {card.body && (outage
        ? <p className="t-small">{card.body}</p>
        : !recordOnly && !plain && (permit ? sealed : !compact) && <Markdown text={card.body} compact className="t-small" />)}
      {outage && showRecoveryLink && <a className="btn" href={href({ name: "vision", project: card.project })}>Follow customer recovery</a>}

      {sealed ? (
        <>
          <Sealed card={card} />
          <DecisionDetails card={card} />
        </>
      ) : (
        <>
          {soon && (oneTap || soon.pending.members) ? (
            <PendingStrip state={soon} cardId={card.id} />
          ) : oneTap ? (
          <div className="options" role="group" aria-label="Answer with one tap">
            {shown.map((o) => {
              const marked = plain ? safe === o.id : card.recommended === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  className="option option-tap"
                  data-recommended={marked ? "" : undefined}
                  data-quiet={marked ? undefined : ""}
                  onClick={() => tap(o)}
                >
                  <span className="row">
                    <span className="option-label grow">{o.label}</span>
                    {marked && (
                      <span className="t-label recommend" title="Recommended">
                        <span aria-hidden="true">★ </span>
                        {plain ? `Safe pick${plain.safe.label !== o.label ? `: ${plain.safe.label}` : ""}` : "Recommended"}
                        <span className="sr-only">, recommended</span>
                      </span>
                    )}
                  </span>
                  <span className="option-consequence">{o.consequence}</span>
                </button>
              );
            })}
            {card.options.length > shown.length && (
              <button type="button" className="btn btn-quiet" onClick={() => setMore(true)}>
                {card.options.length - shown.length} more
              </button>
            )}
          </div>
          ) : !info && (
          <div className="options" role="radiogroup" aria-label="Options">
            {shown.map((o) => (
              <button
                key={o.id}
                type="button"
                className="option"
                role="radio"
                aria-checked={choice === o.id}
                data-recommended={(plain ? safe === o.id : card.recommended === o.id) ? "" : undefined}
                onClick={() => setSelection({ cardId: card.id, optionId: o.id })}
              >
                <span className="option-dot" aria-hidden="true" />
                <span className="row">
                  <span className="option-label grow">{o.label}</span>
                  {safe === o.id ? (
                    <span className="t-label recommend" title="Recommended">
                      <span aria-hidden="true">★ </span>Safe pick{plain && plain.safe.label !== o.label ? `: ${plain.safe.label}` : ""}<span className="sr-only">, recommended</span>
                    </span>
                  ) : (
                    !plain && card.recommended === o.id && (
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
          {!info && !soon && <ReplyTiming deliberate={deliberate} />}
          <DecisionDetails card={card} />
          {card.body && !compact && recordOnly && (
            <details className="record">
              <summary className="t-small">Read the full record</summary>
              <Markdown text={card.body} compact className="t-small" />
            </details>
          )}
          {noting && !soon && (
            <textarea className="field" rows={2} placeholder="Add a note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
          )}
          <div className="spread">
            <div className="row-tight">
              {card.links.filter((url) => !shownLinks.has(url)).map((url) => (
                <ExtLink key={url} url={url} className="btn btn-quiet" />
              ))}
              {!noting && !soon && !outage && (
                <button type="button" className="btn btn-quiet" onClick={() => setNoting(true)}>
                  Add note
                </button>
              )}
              {ask && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  data-ask-about={askMark({ kind: "card", id: card.id })}
                  // A question about the card, never its answer: it goes to the room's composer; the options stay here.
                  onClick={() => void askAbout({ slug: card.project, about: { kind: "card", id: card.id }, label: aboutLabel({ kind: "card", id: card.id }, { card }) })}
                >
                  Ask about this
                </button>
              )}
            </div>
            {!oneTap && !outage && (
            <button
              type="button"
              className="btn btn-answer"
              disabled={(!info && !choice) || busy}
              onClick={() => void run((s) => s.answerCard(card.id, { optionId: info ? null : choice, note: note.trim() || undefined, expectedRevision: card.selectionRevision }))}
            >
              {busy ? "Sending…" : info ? "Seen" : "Answer"}
            </button>
            )}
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


/**
 * The answer between the tap and the send: what was chosen and what it does,
 * Undo, and a bar that runs out. Undo takes focus, so a keyboard or screen
 * reader is one key from taking it back.
 */
export function PendingStrip({ state, cardId }: { state: NonNullable<ReturnType<typeof usePendingAnswer>>; cardId: string }) {
  const undo = useRef<HTMLButtonElement>(null);
  const waiting = state.kind === "waiting";
  useEffect(() => {
    if (waiting) undo.current?.focus({ preventScroll: true });
  }, [waiting]);
  const { pending } = state;
  const grouped = !!pending.members;
  const left = Math.max(0, pending.due - Date.now());
  return (
    <div className="answer-soon stack" data-state={state.kind}>
      <div className="row">
        <StatusGlyph status={state.kind === "failed" ? "failed" : "working"} size="sm" />
        <p className="grow t-small" role="status">
          {state.kind === "waiting" ? "Reply pending" : state.kind === "sending" ? "Sending" : "Couldn't send"} <b className="option-label">“{pending.label}”</b>
          {state.kind === "failed" ? `: ${state.error.message}` : "."}
          {waiting && (grouped ? " Undo cancels the answer for the whole group." : " Undo cancels this reply before it sends.")}
        </p>
        {state.kind === "waiting" && (
          <button ref={undo} type="button" className="btn btn-quiet" onClick={() => undoAnswer(cardId)} aria-label={grouped ? "Undo the group answer" : "Undo, keep the question open"}>
            Undo
          </button>
        )}
        {state.kind === "failed" && (
          <>
            <button type="button" className="btn btn-quiet" onClick={() => undoAnswer(cardId)}>
              Cancel
            </button>
            <button type="button" className="btn btn-answer" onClick={() => void sendNow(cardId)}>
              Try again
            </button>
          </>
        )}
      </div>
      {state.kind !== "failed" && <p className="t-small option-consequence">{pending.consequence}</p>}
      {waiting && (
        <span className="answer-soon-bar" aria-hidden="true">
          <span key={pending.due} style={{ animationDuration: `${left}ms` }} />
        </span>
      )}
    </div>
  );
}

export function ReplyTiming({ deliberate }: { deliberate: boolean }) {
  return (
    <p className="t-small">
      {deliberate
        ? "Confirming sends your choice immediately."
        : "You have five seconds to undo a reply. If you leave or reload this page, Arcadia tries to send it right away."}
      {" Once sent, any work it starts needs to be reversed separately."}
    </p>
  );
}

/**
 * A fix-it card (docs/design/fix-it-cards/README.md): a crimson ✕ and what
 * broke, chips for what it blocks, exactly one action (a copyable step, a link
 * to its Settings row, or an outside link) and a footer naming the check that
 * will close it. Sealed by Arcadia, it shows the green circle and "Fixed: …".
 */
function FixItCardView({ card, fixIt, project }: { card: DecisionCard; fixIt: FixIt; project?: Pick<ProjectSummary, "title" | "brand"> | null }) {
  const qid = `card-q-${card.id}`;
  const sealed = !!card.answer;
  const { run, busy, error } = useWrite();
  // "This check is wrong" asks for one optional line of what is really true, then stops the warning.
  const [disputing, setDisputing] = useState(false);
  const [note, setNote] = useState("");
  // Only a dispute carries the operator's words; a note typed and then cancelled never rides on "It's fixed".
  const answer = (optionId: "fixed" | "check-wrong") => void run((s) => s.answerCard(card.id, { optionId, note: optionId === "check-wrong" ? note.trim() || undefined : undefined, expectedRevision: card.selectionRevision }));
  const byYou = card.answer?.by === "operator";
  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sealedTitle = !byYou ? card.answer?.note ?? withoutCode(card.title) : card.answer?.optionId === "check-wrong" ? `You said this check is wrong: ${withoutCode(card.title)}` : `You said it's fixed: ${withoutCode(card.title)}`;
  const action = fixIt.action;
  const checked = new Date(fixIt.checkedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sentence = `Fix-it. ${withoutCode(card.title)}. Blocks ${fixIt.blocks.join(", ")}. ${
    action.kind === "copy" ? `${action.lead} run: ${action.text}.` : `${action.label}.`
  } Closes itself when ${fixIt.closesWhen}.`;
  return (
    <article
      className="panel card stack fix-it card-surface"
      data-kind="fix-it"
      data-check={fixIt.check}
      data-sealed={sealed ? "" : undefined}
      role="region"
      aria-labelledby={qid}
      aria-description={sealed ? undefined : sentence}
    >
      <CardPattern loading={busy} />
      <div className="row">
        <StatusGlyph status={sealed ? "done" : "failed"} size="lg" />
        {project && <Mark brand={project.brand} size="md" fallback={project.title} project={card.project} />}
        <h3 id={qid} className="t-heading grow">
          {sealed ? sealedTitle : withoutCode(card.title)}
        </h3>
        <span className="t-label">Fix-it · setup</span>
      </div>
      {!sealed && (
        <>
          <div className="row-tight fix-it-blocks">
            <span className="t-label">Blocks</span>
            <ul className="row-tight" aria-label="What it blocks">
              {fixIt.blocks.map((b) => (
                <li key={b} className="fix-it-chip t-small">
                  <span aria-hidden="true">■ </span>
                  {b}
                  <span className="sr-only"> (blocked)</span>
                </li>
              ))}
            </ul>
          </div>
          {action.kind === "copy" ? (
            <div className="stack fix-it-action">
              <p className="t-small">{action.lead}</p>
              <CopyBlock text={action.text} />
            </div>
          ) : action.kind === "settings" ? (
            <a className="btn btn-answer fix-it-action" href={settingsHref(card.project, action.row, action.field)}>
              {action.label} ›
            </a>
          ) : (
            <a className="btn btn-answer fix-it-action" href={action.url} target="_blank" rel="noreferrer">
              {action.label} ›
            </a>
          )}
          {fixIt.saidFixedAt && (
            <p className="t-small fix-it-said">
              You said this was fixed at <time dateTime={fixIt.saidFixedAt}>{time(fixIt.saidFixedAt)}</time>, but the check still fails. If it works for you, tell Arcadia the check is wrong.
            </p>
          )}
          {disputing ? (
            <div className="stack fix-it-dispute">
              <textarea
                className="field"
                rows={2}
                placeholder="What's really true? (optional, e.g. Tailscale is on and connected)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-label="What's really true"
              />
              <div className="row-tight">
                <button type="button" className="btn btn-answer" disabled={busy} onClick={() => answer("check-wrong")}>
                  Stop this warning
                </button>
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setDisputing(false)}>
                  Cancel
                </button>
              </div>
              <p className="t-small">Arcadia keeps your words on the card and stays quiet about this until its check passes once.</p>
            </div>
          ) : (
            <div className="row-tight fix-it-answers">
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => answer("fixed")}>
                {busy ? "Checking…" : "It's fixed"}
              </button>
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setDisputing(true)}>
                This check is wrong
              </button>
            </div>
          )}
          {error && (
            <p className="t-small" role="alert">
              <StatusGlyph status="failed" size="sm" /> {error.message}
            </p>
          )}
        </>
      )}
      <p className="t-small fix-it-footer">
        {sealed && byYou && card.answer?.optionId === "check-wrong" ? (
          <>
            Closed by you · <time dateTime={card.answer.answeredAt}>{time(card.answer.answeredAt)}</time>. Arcadia stays quiet about this until its check passes once
            {fixIt.passedAt ? <> (it passed at <time dateTime={fixIt.passedAt}>{time(fixIt.passedAt)}</time>)</> : null}.
            {card.answer.note && <> Your words: “{card.answer.note}”</>}
          </>
        ) : sealed && byYou ? (
          <>Closed by you · <time dateTime={card.answer!.answeredAt}>{time(card.answer!.answeredAt)}</time>. If the check still fails, a new card says so.</>
        ) : sealed ? (
          <>Closed by Arcadia: its check passed · <time dateTime={card.answer!.answeredAt}>{time(card.answer!.answeredAt)}</time></>
        ) : (
          <>
            Closes itself when {fixIt.closesWhen} · checked <time dateTime={fixIt.checkedAt}>{checked}</time>
          </>
        )}
      </p>
      <details className="record">
        <summary className="t-small">Details</summary>
        <p className="t-small">
          Check: <code>{fixIt.command}</code>
        </p>
        {fixIt.output && <pre className="t-small">{fixIt.output}</pre>}
        <p className="t-small">First seen <time dateTime={fixIt.firstSeenAt}>{new Date(fixIt.firstSeenAt).toLocaleString()}</time></p>
        {action.kind === "copy" && <p className="t-small">This is a step for you, not a button: Arcadia never sees your password or opens your Mac to the network itself.</p>}
      </details>
    </article>
  );
}

/** The scope and exact request come from the card, including where its effects may reach. */
export function DecisionScope({ card }: { card: DecisionCard }) {
  const plain = card.plain;
  const permit = card.questionKey.startsWith("permit:");
  const legacyRequest = permit && !plain?.request && card.body ? <Markdown text={card.body} compact className="t-small" /> : null;
  if (!plain) return legacyRequest;
  const rows: [string, string][] = [
    ...(plain.risk ? [["Risk", plain.risk] as [string, string]] : []),
    [permit ? "What happens and where" : "Happens", plain.happens],
    [permit ? "Reversing the work" : "Undo", plain.undo],
    ["Costs", plain.cost],
    [permit ? "Who can see it" : "Seen by", plain.seenBy],
    ...(plain.why ? [["Why you're asked", plain.why] as [string, string]] : [])
  ];
  return (
    <>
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
        {plain.safe.optionId === null && (
          <div className="plain-fact">
            <dt className="t-label">Safe pick</dt>
            <dd>{plain.safe.label}</dd>
          </div>
        )}
      </dl>
      {plain.request ? (
        <code className="plain-command t-small" tabIndex={0}>
          {plain.request}
        </code>
      ) : legacyRequest}
    </>
  );
}

export function DecisionDetails({ card }: { card: DecisionCard }) {
  if (!card.plain?.request) return null;
  return (
    <details className="record">
      <summary className="t-small">Details</summary>
      <p className="t-small">{withoutCode(card.title)}</p>
      {card.body && <Markdown text={card.body} compact className="t-small" />}
    </details>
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
