import type { HelpProjection } from "../contract/operator.ts";
import { CopyBlock } from "./CopyBlock.tsx";
import { ExtLink } from "./ExtLink.tsx";

const ATTEMPT_WORDS: Record<HelpProjection["attempts"][number]["state"], string> = {
  started: "Started; waiting for its worker.",
  running: "Running now.",
  done: "Done.",
  failed: "Didn't finish.",
  refused: "Not started: the host refused it.",
  deferred: "Not started yet: a check didn't pass. It is checked again later.",
  unknown: "Result unknown, so nothing more starts for this step."
};

/** Whether a projection has anything to show: a stage reached, or automatic work on record. */
export function helpVisible(help: HelpProjection | undefined): help is HelpProjection {
  return !!help && (help.attempts.length > 0 || (help.suppressed === null && help.stage !== null));
}

/**
 * Help over time (REQ-06): what waiting time has produced for this request, read-only. Work actually completed,
 * proposals and what is still the operator's are three separate lists. Showing it changes nothing.
 */
export function HelpOverTime({ help }: { help: HelpProjection | undefined }) {
  if (!helpVisible(help)) return null;
  const id = `help-${help.requestId.replace(/[^A-Za-z0-9]/g, "").slice(-24)}`;
  const inProgress = help.attempts.filter((attempt) => attempt.state !== "done");
  return (
    <section className="panel-sunken stack" aria-labelledby={id} data-help-stage={help.stage ?? undefined}>
      <h3 id={id} className="t-label" style={{ margin: 0 }}>
        While this waits
      </h3>
      <p className="t-small" style={{ margin: 0 }}>
        {help.mode === "proposal-only" ? "Proposals only: nothing starts by itself." : "A separately approved preparation may run once for this step."}
      </p>

      <div className="stack" aria-label="Done for you">
        <h4 className="t-label" style={{ margin: 0 }}>Done for you</h4>
        {help.completed.length === 0 ? (
          <p className="t-small" style={{ margin: 0 }}>Nothing yet.</p>
        ) : (
          <ul className="t-small">
            {help.completed.map((attempt) => <li key={attempt.key}>{attempt.summary ?? "A preparation finished."}</li>)}
          </ul>
        )}
        {inProgress.map((attempt) => (
          <p key={attempt.key} className="t-small" role="status" style={{ margin: 0 }}>{ATTEMPT_WORDS[attempt.state]}</p>
        ))}
      </div>

      <div className="stack" aria-label="Proposals">
        <h4 className="t-label" style={{ margin: 0 }}>Proposals</h4>
        {help.candidate || help.proposals.length > 0 ? (
          <ul className="t-small">
            {help.candidate && <li>Could go ahead meanwhile: {help.candidate.reason}</li>}
            {help.proposals.map((proposal) => <li key={proposal.revision}>{proposal.text}</li>)}
          </ul>
        ) : (
          <p className="t-small" style={{ margin: 0 }}>{help.routeNote ?? help.candidateNote ?? "None yet."}</p>
        )}
      </div>

      <div className="stack" aria-label="Still yours">
        <h4 className="t-label" style={{ margin: 0 }}>Still yours</h4>
        <ul className="t-small">
          {help.humanSteps.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
      </div>

      {help.gathered && (
        <details>
          <summary className="t-small">Everything for this step in one place</summary>
          <ul className="t-small">
            {help.gathered.instructions.map((line, index) => (
              <li key={`i${index}`}>
                {line.text}
                {line.check ? ` (check: ${line.check})` : ""}
                {line.materials?.length ? <span className="t-small"> · Have to hand: {line.materials.join(", ")}</span> : null}
                {line.command ? <CopyBlock text={line.command} /> : null}
              </li>
            ))}
            {help.gathered.links.map((link) => <li key={link}><ExtLink url={link} /></li>)}
            {help.gathered.checks.map((check) => <li key={`c${check}`}>Check: {check}</li>)}
          </ul>
        </details>
      )}
    </section>
  );
}
