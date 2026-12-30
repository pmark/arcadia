import { withoutCode } from "../design/titles.ts";
import { useEffect, useId, useRef, useState } from "react";
import type { BreakDecision, BreakReason, DecisionBreakView } from "../../../../src/loop/decisionBreak.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { whenWords } from "./protectedFocus.ts";

/** Tomorrow at 09:00 on this device, or two hours from now when that is sooner. */
function returnTimes(now = new Date()) {
  const morning = new Date(now);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  return [
    { label: "Put off two hours", until: new Date(now.getTime() + 2 * 3_600_000).toISOString() },
    { label: "Put off until tomorrow at 9:00", until: morning.toISOString() }
  ];
}

function Facts({ decision }: { decision: BreakDecision }) {
  const { recommendation, happens, why, dueAt, waitingCost, deadlineKnown } = decision;
  return <dl className="stack">
    <div><dt className="t-label">Recommended</dt><dd>{recommendation ? <><strong>{recommendation}</strong>{happens && <> · {happens}</>}</> : "No recommendation recorded."}</dd></div>
    <div><dt className="t-label">Why</dt><dd>{why ?? "No reason recorded."}</dd></div>
    {!recommendation && happens && <div><dt className="t-label">What happens</dt><dd>{happens}</dd></div>}
    <div><dt className="t-label">Deadline</dt><dd>{dueAt ? <time dateTime={dueAt}>{whenWords(dueAt)}</time> : deadlineKnown ? "No deadline recorded." : "Unknown: the work order couldn't be read."}</dd></div>
    <div><dt className="t-label">Cost of waiting</dt><dd>{waitingCost ?? (deadlineKnown ? "No cost of waiting recorded." : "Unknown: the work order couldn't be read.")}</dd></div>
  </dl>;
}

/**
 * The decisions that waited, offered together at a natural break (F06): the
 * end of a focus, today's goal met, or a return, from off duty or to a protected step. Each is
 * answered on its own card. Putting one off or leaving it open answers
 * nothing. Opening the break pings nobody.
 */
export function DecisionBreak({ reason, breakKey, folded = false, focused = false }: {
  reason: BreakReason; breakKey: string; folded?: boolean;
  /** Beside a protected step: folded, and absent when nothing waited. */
  focused?: boolean;
}) {
  const [open, setOpen] = useState(!folded && !focused);
  const [view, setView] = useState<DecisionBreakView | null>(null);
  const preview = useRead(`decision-break:${breakKey}`, (s) => s.decisionBreak?.() ?? Promise.resolve(null));
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const { run, busy, error } = useWrite();
  const offered = useRef<string | null>(null);
  const heading = useId();

  useEffect(() => {
    if (!open || offered.current === breakKey) return;
    offered.current = breakKey;
    void run(async (source) => {
      if (!source.changeDecisionBreak) return null;
      const next = await source.changeDecisionBreak({ offer: reason, key: breakKey });
      setView(next);
      return next;
    });
  }, [open, breakKey, reason, run]);

  const shown = view ?? preview.data ?? null;
  if (preview.state !== "reading" && !preview.data && !view) return null;
  const offeredHere = shown?.current?.key === breakKey;
  // Show the recorded batch on replay. Before looking, only count decisions still waiting for an offer.
  const decisions = shown?.decisions.filter(({ offeredAt }) => offeredAt ? offeredHere : !open && !(reason === "returned" && offeredHere)) ?? [];
  const count = shown ? decisions.length : null;
  const project = (slug: string) => portfolio.data?.projects.find((entry) => entry.slug === slug) ?? null;
  const openCards = cards.data ?? null;
  const putOff = (cardId: string, until: string) => void run(async (source) => {
    const next = await source.changeDecisionBreak!({ putOff: cardId, until });
    setView(next);
    return next;
  });

  if (!open) {
    if (focused && !count) return null;
    return <section className="stack" aria-labelledby={heading}>
      <h2 id={heading}>{count === null ? "Decisions that can wait" : count === 0 ? "No decisions waited for this break" : `${count} ${count === 1 ? "decision waited" : "decisions waited"} for this break`}</h2>
      {!!count && <>
        <p>They can wait until you {focused ? "end this focus" : "choose more work"}. Nothing asks you about them meanwhile.</p>
        <button type="button" className="btn" onClick={() => setOpen(true)}>Look at them now</button>
      </>}
    </section>;
  }

  return <section className="stack" aria-labelledby={heading}>
    <h2 id={heading}>{!shown || (shown.current?.key !== breakKey && busy) ? "Gathering decisions…" : count === 0 ? "No decisions for this break" : `${count} ${count === 1 ? "decision" : "decisions"} for this break`}</h2>
    {decisions.length > 0 && <p>Answer each one on its own, put it off, or leave it open. Leaving one open answers nothing and it isn't asked again.</p>}
    {decisions.map((decision) => {
      const card = openCards?.find(({ id }) => id === decision.cardId);
      const summary = project(decision.project);
      return <section key={decision.cardId} className="panel stack" aria-label={withoutCode(decision.title)}>
        <p className="t-label">{summary?.title ?? decision.project}{decision.backFrom && " · Back as you asked"}</p>
        <h3>{withoutCode(decision.title)}</h3>
        <Facts decision={decision} />
        {card ? <DecisionCardView card={card} project={summary} ask={false} compact />
          : openCards ? <p role="status">No longer open: answered or closed.</p> : <p>Reading the request…</p>}
        {card && <div className="row row-wrap">
          {returnTimes().map(({ label, until }) => <button key={label} type="button" className="btn btn-quiet" disabled={busy}
            onClick={() => putOff(decision.cardId, until)}>{label}</button>)}
        </div>}
      </section>;
    })}
    {!!shown?.putOff.length && <section aria-label="Put off">
      <h3>Put off</h3>
      <ul>{shown.putOff.map(({ cardId, title, project: slug, returnsAt, dueAt }) => <li key={cardId}>
        {withoutCode(title)} · {project(slug)?.title ?? slug} · Returns <time dateTime={returnsAt}>{whenWords(returnsAt!)}</time>
        {dueAt && returnsAt && dueAt < returnsAt && <> · its deadline, <time dateTime={dueAt}>{whenWords(dueAt)}</time>, comes first</>}
      </li>)}</ul>
    </section>}
    {!!shown?.stillOpen.length && <details>
      <summary>{shown.stillOpen.length} still open, asked before, not asked again</summary>
      <ul>{shown.stillOpen.map(({ cardId, title, project: slug }) => <li key={cardId}>{withoutCode(title)} · {project(slug)?.title ?? slug}</li>)}</ul>
    </details>}
    {!!shown?.urgent.length && <p>{shown.urgent.length === 1 ? "One urgent decision follows your focus rules and isn't" : `${shown.urgent.length} urgent decisions follow your focus rules and aren't`} batched here.</p>}
    {error && <p role="alert">{error.message}</p>}
  </section>;
}
