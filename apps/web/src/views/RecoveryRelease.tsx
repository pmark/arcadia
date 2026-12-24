import { useEffect, useRef, useState } from "react";
import { href } from "../client/router.ts";
import { PORTFOLIO_VISION } from "./priorityReplay.ts";
import { customerChecks, intakeCases, intakeRefs, observations, portfolioRecovery, portfolioRefs, testResults, tradeOffs } from "./recoveryReplay.ts";

export type EarlierProof = { m1: boolean; m2: boolean; m3: boolean; m4: boolean };

const stages = ["reproduce", "tests", "approval", "customers"] as const;

export function RecoveryRelease({ checkEarlier, onClose }: { checkEarlier: () => EarlierProof; onClose: () => void }) {
  const [stage, setStage] = useState<(typeof stages)[number]>("reproduce");
  const [showTradeOffs, setShowTradeOffs] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = useRef<HTMLHeadingElement>(null);
  const earlier = Object.entries(checkEarlier());
  const ready = earlier.every(([, passed]) => passed);
  const index = stages.indexOf(stage);
  useEffect(() => { (current.current ?? heading.current)?.focus(); }, [stage, ready]);

  const checks = customerChecks(observations, intakeRefs);
  const confirmed = checks.filter(({ status }) => status === "confirmed").length;
  const open = checks.filter((check) => check.status === "open");
  const portfolio = portfolioRecovery(observations, portfolioRefs);
  const projectsWithOpenIssues = portfolio.filter(({ checks }) => checks.some(({ status }) => status === "open"));

  return <div className="stack">
    <header>
      <p className="t-label">Sample recovery release</p>
      <h2 id="walk-away-promise" ref={heading} tabIndex={-1}>My work improves my circumstances</h2>
    </header>
    <ul aria-label="Earlier milestone rechecks">{earlier.map(([id, passed]) => <li key={id}>
      {id.toUpperCase()} {passed ? "rechecked." : "recheck failed. The milestone stays open with Rowan."}
    </li>)}</ul>
    {!ready && <p role="status">M5 waits for the earlier proof.</p>}
    {ready && <>
      <p>Follow a fictional Private Practice Now intake repair through one sample release. All records shown here are synthetic.</p>
      <section aria-label="Reproduction" className="stack">
        <h3>08:45 · Reproduce missing intake forms</h3>
        <p>Sample support record · Two solo clinics reported missing forms. The reproduction also covers a slow phone connection.</p>
        <ul>{intakeCases.map(({ id, reproduction }) => <li key={id}>{id} · {reproduction}</li>)}</ul>
      </section>
      {index >= 1 && <section aria-label="Regression tests" className="stack">
        <h3 ref={stage === "tests" ? current : undefined} tabIndex={-1}>{testResults.filter(({ passed }) => passed).length} of {intakeCases.length} regression tests passed</h3>
        <ul>{testResults.map(({ id, source, passed }) => <li key={id}>{id} · {source} · {passed ? "passed" : "failed"}</li>)}</ul>
      </section>}
      {index >= 2 && <section aria-label="Release record" className="stack">
        <h3 ref={stage === "approval" ? current : undefined} tabIndex={-1}>10:00 · Sample release approval</h3>
        <p>Sample release log · The release lead approved the tested repair for the affected clinics. The same log records the simulated release at 11:00.</p>
      </section>}
      {stage === "reproduce" && <button type="button" className="btn" onClick={() => setStage("tests")}>Read the regression tests</button>}
      {stage === "tests" && <button type="button" className="btn" onClick={() => setStage("approval")}>Read the sample release record</button>}
      {stage === "approval" && <button type="button" className="btn" onClick={() => setStage("customers")}>Check the customer evidence</button>}
      {stage === "customers" && <>
        <section aria-label="Customer recovery" className="stack">
          <h3 ref={current} tabIndex={-1}>{confirmed} of {intakeCases.length} customer recoveries confirmed · {open.length} open {open.length === 1 ? "issue" : "issues"}</h3>
          <ul>{checks.map((check) => <li key={check.id}>
            {check.id} · {check.source}
            {check.status === "open" && <p><strong>Open · {check.owner}.</strong> {check.followUp}</p>}
          </li>)}</ul>
        </section>
        <section aria-label="Economic trade-offs" className="stack">
          <h3>Economic trade-offs</h3>
          <button type="button" className="btn" aria-expanded={showTradeOffs} onClick={() => setShowTradeOffs(!showTradeOffs)}>
            {showTradeOffs ? "Hide sample trade-offs" : "Show sample trade-offs"}
          </button>
          {showTradeOffs && <>
            <p>Financial impact is unknown for both options.</p>
            <dl>{tradeOffs.map(({ factor, repair, beta, source }) => <div key={factor}>
              <dt><strong>{factor}</strong></dt>
              <dd>Intake repair · {repair}</dd>
              <dd>MIDI Opener beta · {beta}</dd>
              <dd>Source · {source}.</dd>
            </div>)}</dl>
          </>}
        </section>
        <section aria-label="Portfolio outcome" className="stack">
          <h3>Customers can trust every release</h3>
          <p>Sample declared portfolio vision · “{PORTFOLIO_VISION}”</p>
          <p>Each Project shows unique customer recovery cases from the same sample afternoon. The recap cites intake-retry again and it counts once.</p>
          <ul>{portfolio.map(({ project, checks }) => <li key={project}>
            <strong>{project}</strong>
            {checks.length === 0 ? <p>Customer recovery unknown · no shareable, comparable check.</p> : <ul>{checks.map((check) => <li key={check.id}>
              {check.status === "open" ? "Open" : "Confirmed"} · {check.id} · {check.source}
            </li>)}</ul>}
          </li>)}</ul>
          {projectsWithOpenIssues.length > 0 && <p>Portfolio follow-up stays open · {projectsWithOpenIssues.map(({ project }) => project).join(", ")}. See the owner and next check under Customer recovery.</p>}
        </section>
      </>}
    </>}
    <p className="t-small">Built, reachable, observed benefit and operator recognition have separate evidence in Vision. This sample walkthrough records none of those stages.</p>
    <button type="button" className="btn" onClick={onClose}>Return to Focus Board</button>
    <a onClick={onClose} href={href({ name: "vision", landmark: "M5" })}>M5 milestone proof</a>
  </div>;
}
