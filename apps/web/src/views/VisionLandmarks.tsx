import type { IntentionTrace, StageEvidence } from "../../../../src/loop/visionTrace.ts";
import { href, type VisionPlace } from "../client/router.ts";
import { MilestoneQuestion } from "./MilestoneQuestion.tsx";
import { INTENTIONS, LANDMARKS, type VisionEvidence } from "../contract/vision.ts";

const UNKNOWN = "Unknown";
const achievement = (i: IntentionTrace) => i.stage === "recognized" && !i.regression && i.stale.length === 0
  && i.milestone === i.expectedMilestone && (i.next.kind === "none" || i.next.kind === "disposed");

/** Who moves next, and on what, once an intention's steps are done. */
function proofMove({ stage, owner, answer }: Extract<IntentionTrace["next"], { kind: "proof" }>): string {
  if (answer === "did-not-help") return `You said it didn’t help. Find out why · ${owner}`;
  if (answer === "skipped") return `You skipped the question. Look for another real use · ${owner}`;
  switch (stage) {
    case "built": return `Done. Show that it landed · ${owner}`;
    case "reachable": return `Built. Show where it can be used · ${owner}`;
    case "verified-in-use": return owner === "operator" ? "Seen in use. Yours to confirm" : `Built. See it work in real use · ${owner}`;
    case "recognized": return "Seen in use. Yours to say whether it helped";
  }
}

function nextMove(intention: IntentionTrace | undefined) {
  const next = intention?.next;
  switch (next?.kind) {
    case "step": return next.title;
    case "deferred": return `${next.due ? "Due" : "Deferred"} · ${next.reason} · ${next.wake.kind === "date" ? next.wake.on : next.wake.kind === "after-step" ? next.wake.task : next.wake.intention}`;
    case "gap": return `Resolve the evidence gap · ${next.owner}`;
    case "disposed": return `${next.disposition}${next.into ? ` → ${next.into}` : ""}`;
    case "proof": return proofMove(next);
    case "none": return "No next step recorded";
    default: return UNKNOWN;
  }
}

function recorded(mark: StageEvidence | null) {
  return mark ? `${mark.ref} · ${mark.at || UNKNOWN} · ${mark.by}` : UNKNOWN;
}

export function VisionLandmarks({ place, evidence }: { place: VisionPlace; evidence: VisionEvidence | null }) {
  const selected = place.landmark ?? "M0";
  const source = evidence?.sources.flow.readFrom;
  const landmark = evidence?.landmarks.find((l) => l.id === selected);
  const recovered = new Set(evidence?.intentions.map(({ id }) => id));
  const count = INTENTIONS.filter((id) => recovered.has(id)).length;
  const complete = evidence?.status === "complete" && count === INTENTIONS.length;
  const trace = evidence?.trace.intentions ?? [];
  const intention = trace.find((i) => i.id === place.intention && i.milestone === selected);
  const ids = [...new Set([...(landmark?.intentionIds ?? []), ...trace.filter((i) => i.milestone === selected).map((i) => i.id)])].filter((id) => INTENTIONS.includes(id));
  const recoveredMark = evidence?.intentions.find((i) => i.id === place.intention && i.milestone === selected);
  const m0 = evidence?.trace.m0;
  const waiting = m0?.waiting.includes(selected);
  const achieved = complete && (selected === "M0" ? !!m0?.provedAt
    : !waiting && ids.length > 0 && ids.every((id) => trace.some((i) => i.id === id && i.milestone === selected && achievement(i))));
  const observed = trace.filter((i) => i.milestone === selected && !i.regression)
    .flatMap((i) => i.stages["verified-in-use"] ?? []).sort((a, b) => b.at.localeCompare(a.at))[0];
  const target = (id: string, intention?: string) => href({ name: "vision", project: place.project, landmark: id, intention });
  const slug = evidence?.trace.project ?? "arcadia";
  return (
    <section aria-labelledby="vision-landmarks-heading">
      <h2 id="vision-landmarks-heading">Arcadia landmarks</h2>
      {evidence?.vision && <blockquote>{evidence.vision.text}</blockquote>}
      <p>{complete ? "14/14 recovered" : evidence ? `Recovery incomplete · ${count} of 14 intentions retrieved` : "Recovery unknown"}</p>
      <div className="vision-day-route">
        <nav className="vision-landmarks" aria-label="Arcadia landmarks">
          {LANDMARKS.map((id) => {
            const name = evidence?.landmarks.find((l) => l.id === id)?.title;
            return <a key={id} className="btn" href={target(id)} aria-current={selected === id ? "location" : undefined}><span className="vision-stop" aria-hidden="true" /><strong>{id}</strong>{name && <span>{name}</span>}</a>;
          })}
        </nav>
        <div>
          <h3>{selected}{landmark?.title ? ` · ${landmark.title}` : ""}</h3>
          <p><strong>{waiting ? `${selected} waiting on M0` : achieved ? "Achieved" : landmark ? "Pending" : UNKNOWN}</strong></p>
          {m0?.unmet && <p>{m0.unmet}</p>}
          {selected === "M0" && m0?.provedAt && <p>M0.6 proof passed · {m0.provedAt}</p>}
          {selected === "M0" && m0?.proof && <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: m0.proof.task } })}>Inspect M0.6 proof</a>}
          {landmark?.flowPromise && <p>{landmark.flowPromise}</p>}
          <dl className="vision-facts">
            <dt>Observed benefit</dt><dd>{recorded(observed ?? null)}</dd>
            <dt>Next proof</dt><dd>{landmark?.demonstration ?? UNKNOWN}</dd>
          </dl>
          {complete && !waiting && <MilestoneQuestion key={selected} milestone={selected} intentions={trace} />}
          {landmark && <details><summary>Landmark source</summary>
            <p>{evidence?.sources.board.readFrom?.requestId ?? UNKNOWN} · criterion {landmark.boardCriterionIndex + 1}</p>
          </details>}
        </div>
      </div>
      {ids.length > 0 && <nav className="vision-marks" aria-label={`${selected} intentions`}>
        {ids.map((id) => {
          const mark = trace.find((i) => i.id === id);
          return <a key={id} className="btn" href={target(selected, id)} aria-current={place.intention === id ? "location" : undefined}>
            {id} {mark?.name ?? UNKNOWN} · {mark ? achievement(mark) ? "Achieved" : "Pending" : UNKNOWN}
          </a>;
        })}
      </nav>}
      {place.intention && <section aria-labelledby="vision-mark-heading" className="vision-inset">
        <h4 id="vision-mark-heading">{place.intention} · {intention?.name ?? UNKNOWN}</h4>
        {intention && <p>{intention.rationale.recommendation}</p>}
        <dl className="vision-facts">
          <dt>Source</dt><dd>{recoveredMark ? `${recoveredMark.source.requestId} · ${recoveredMark.source.proposalId} · criterion ${recoveredMark.criterionIndex + 1}` : UNKNOWN}</dd>
          <dt>Time window</dt><dd>{recoveredMark && source?.createdAt ? `Since ${source.createdAt} · recorded evidence dates below` : UNKNOWN}</dd>
          <dt>Denominator</dt><dd>{intention && ids.length ? `1 intention of ${ids.length} mapped to ${selected}` : UNKNOWN}</dd>
          <dt>Observation window and sample size</dt><dd>Unknown</dd>
          <dt>Evidence freshness</dt><dd>{intention?.stale.length ? `${intention.stale.length} stale evidence record(s)` : intention?.lastReview ? `Reviewed ${intention.lastReview.at} by ${intention.lastReview.by}` : UNKNOWN}</dd>
          <dt>Source revision</dt><dd>{intention?.source.revision || UNKNOWN}</dd>
          <dt>Comparable baseline</dt><dd>Unknown</dd>
          <dt>Owner</dt><dd>{intention?.owner ?? UNKNOWN}</dd>
          <dt>Next step</dt><dd>{nextMove(intention)}</dd>
          {intention && Object.entries(intention.stages).map(([stage, mark]) => <div key={stage}><dt>{stage.replaceAll("-", " ")}</dt><dd>{recorded(mark)}</dd></div>)}
        </dl>
        {intention?.regression && <p><strong>Open regression</strong> {recorded(intention.regression)}</p>}
        {intention && intention.wins.length > 0 && <ul className="vision-postcards" aria-label="Dated wins">{intention.wins.map((win) => <li key={win.requestId}>
          <strong>{win.stage.replaceAll("-", " ")}</strong><p>{recorded(win)}</p><p>Before and after comparison unknown</p>
        </li>)}</ul>}
        <nav aria-label="Intention records" className="vision-marks">
          <a className="btn" href={href({ name: "activity" })}>Activity</a>
          {intention?.steps.map((step) => <a className="btn" key={step.task} href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: step.task } })}>{step.title}</a>)}
          {[...new Set(intention?.steps.flatMap((step) => evidence?.decisionCards[step.task] ?? []))].map((card) =>
            <a className="btn" key={card} href={href({ name: "project", slug, tab: "map", sheet: { kind: "card", id: card } })}>Decision {card}</a>)}
        </nav>
        {intention?.steps.flatMap((step) => step.decisions).map((decision, index) => <p key={index}>{decision}</p>)}
      </section>}
    </section>
  );
}
