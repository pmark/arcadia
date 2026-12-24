import { useEffect, useRef, useState } from "react";
import { href } from "../client/router.ts";
import { RecoveryRelease } from "./RecoveryRelease.tsx";
import {
  applyChoice, ASSUMPTION_LABEL, candidates, explainChange, FACTOR_LABEL, loadChoice, PORTFOLIO_VISION, planCycle, plannedDay,
  recommend, saveChoice, type Assumption, type Choice
} from "./priorityReplay.ts";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const ASSUMPTIONS = Object.keys(ASSUMPTION_LABEL) as Assumption[];

/** M4 continues inside the sample walk-away dialog after a met M3 goal. Only the operator's choice is kept. */
export function WhatMatters({ checkEarlier, onClose, store = window.localStorage }: {
  checkEarlier: () => { m1: boolean; m2: boolean; m3: boolean };
  onClose: () => void;
  store?: Store;
}) {
  const [choice, setChoice] = useState<Choice | null>(() => loadChoice(store));
  const [restored] = useState(() => choice);
  const [cycle, setCycle] = useState(() => choice?.cycle ?? 1);
  const [assumption, setAssumption] = useState<Assumption>("as-recorded");
  const [compared, setCompared] = useState(false);
  const [rehearseRecovery, setRehearseRecovery] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [cycle]);

  const proof = checkEarlier();
  const canContinue = proof.m1 && proof.m2 && proof.m3;
  const rec = recommend(assumption);
  const [repair, beta] = candidates(assumption);
  const later = cycle > 1 ? planCycle(cycle, choice, assumption) : null;
  const originalDay = plannedDay();
  const { day, backBurner } = applyChoice(originalDay, choice, assumption);
  const choose = (next: Choice | null) => {
    saveChoice(store, next);
    setChoice(next);
  };

  const protectedBlock = originalDay.find(({ kind }) => kind === "protected");
  const keptBlock = day.find(({ kind }) => kind === "protected");
  const m4 = compared && Boolean(choice && later && later.cycle > choice.cycle
    && later.first.id === (choice.kind === "switch" ? beta.id : rec.pick.id)
    && keptBlock && protectedBlock && keptBlock.work === protectedBlock.work && keptBlock.at === protectedBlock.at);

  if (rehearseRecovery) return <RecoveryRelease checkEarlier={() => ({ ...checkEarlier(), m4 })} onClose={onClose} />;

  return <div className="stack">
    <header>
      <p className="t-label">Sample planning · cycle {cycle}</p>
      <h2 id="walk-away-promise" ref={heading} tabIndex={-1}>I am working on what matters</h2>
    </header>
    <p>{proof.m1 ? "M1 rechecked." : "M1 recheck failed. The milestone stays open."}{" "}
      {proof.m2 ? "M2 rechecked." : "M2 recheck failed. The milestone stays open."}{" "}
      {proof.m3 ? "M3 rechecked · a chosen stop met the goal." : "M3 recheck failed. The milestone stays open."}</p>
    {!canContinue && <p role="status">Rowan owns the failed recheck. Continue once the earlier proof holds.</p>}
    {canContinue && <>
      {restored !== null && choice === restored && cycle === choice.cycle && <p role="status">Kept from before the restart · {choice.kind === "switch" ? "you switched to" : "you captured"} {beta.project} · {beta.work}.</p>}
      <fieldset>
        <legend>Assumption</legend>
        {ASSUMPTIONS.map((value) => <label key={value} className="row">
          <input type="radio" name="m4-assumption" value={value} checked={assumption === value} onChange={() => {
            setAssumption(value);
            if (recommend(value).pick.id !== recommend("as-recorded").pick.id) setCompared(true);
          }} />
          {ASSUMPTION_LABEL[value]}
        </label>)}
      </fieldset>
      <section aria-label="Recommendation" className="stack">
        <h3>Recommended first · {rec.pick.project} · {rec.pick.work}</h3>
        <p>{FACTOR_LABEL[rec.decidedBy]} decides. Factors are compared in this order, not added up.</p>
        <dl>{rec.reasons.map(({ factor, text }) => <div key={factor}><dt>{FACTOR_LABEL[factor]}</dt><dd>{text}</dd></div>)}</dl>
        {assumption !== "as-recorded" && <p role="status">{explainChange("as-recorded", assumption)}</p>}
      </section>
      <section aria-label="Traced to both visions" className="stack">
        <h3>Traced to both visions</h3>
        <p><strong>Portfolio vision</strong> (you declared) · “{PORTFOLIO_VISION}”</p>
        <p><strong>{beta.project} vision</strong> (you declared) · “{beta.projectVision.text}”</p>
        <p><strong>{repair.project} vision</strong> (you declared) · “{repair.projectVision.text}”</p>
        <p className="t-label">Arcadia’s reading (suggested, yours to override)</p>
        <ul>
          <li>{beta.project} · {beta.work}: {beta.projectVision.reading} {beta.portfolioReading}</li>
          <li>{repair.project} · {repair.work}: {repair.projectVision.reading} {repair.portfolioReading}</li>
        </ul>
      </section>
      {later && <section aria-label="Next planning cycle" className="stack">
        <h3>Planning cycle {later.cycle} · first: {later.first.project} · {later.first.work}</h3>
        <p role="status">{later.note}</p>
      </section>}
      <section aria-label="Side work" className="stack">
        <h3>Side work · {beta.project} · {beta.work}</h3>
        {!choice && <>
          <p>Your commitment now is {repair.project} · {repair.work}. Switching displaces it; capturing keeps it.</p>
          <button type="button" className="btn btn-wrap" onClick={() => choose({ kind: "capture", cycle })}>Capture it for later · keep {repair.project} first</button>
          <button type="button" className="btn btn-wrap" onClick={() => choose({ kind: "switch", cycle })}>Switch to it deliberately · displaces {repair.project} · {repair.work}</button>
        </>}
        {choice && <>
          <p role="status">{choice.kind === "switch"
            ? `Your choice · ${beta.project} first. ${repair.project} · ${repair.work} is displaced and stays visible below.`
            : `Captured · ${beta.project} · ${beta.work}. Returns ${beta.returnsAt.toLowerCase()}. Your commitment is unchanged.`}</p>
          <button type="button" className="btn btn-wrap" onClick={() => choose(null)}>Release my choice</button>
        </>}
      </section>
      <section aria-label="Your day" className="stack">
        <h3>Your day</h3>
        <ul>{day.map((block) => <li key={block.work}>
          {block.at} · {block.project} · {block.work} · <strong>{block.kind === "protected" ? "Protected · creative block" : "Planned"}</strong>
          {block.changedByYou && <> · <em>Changed by your choice</em></>}
          {block.displaced && <> · Displaced: {block.displaced}</>}
        </li>)}</ul>
        {backBurner.length > 0 && <><h4>Back burner</h4>
          <ul>{backBurner.map((item) => <li key={item.work}>{item.project} · {item.work} · returns {item.returnsAt.toLowerCase()}</li>)}</ul></>}
        <p className="t-small">The protected block stays as you set it. No recommendation, switch or capture moves it.</p>
      </section>
      <button type="button" className="btn" onClick={() => setCycle(cycle + 1)}>Plan the next cycle</button>
      {m4 && <button type="button" className="btn" onClick={() => setRehearseRecovery(true)}>Rehearse a recovery release</button>}
    </>}
    <p className="t-small">This rehearsal changes no Plan, priority, schedule or vision. Only your choice is kept, in this browser.</p>
    <button type="button" className="btn" onClick={onClose}>Return to Focus Board</button>
    <a onClick={onClose} href={href({ name: "vision", landmark: "M4" })}>M4 milestone proof</a>
  </div>;
}
