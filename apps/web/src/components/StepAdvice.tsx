import type { BoardInstruction, BoardStep } from "../contract/operator.ts";
import { exactLink } from "../../../../src/loop/instructions.ts";
import { hasMinutes, hasRecommendation } from "../../../../src/loop/stepEstimate.ts";

export function actionText(line: BoardInstruction) {
  return line.link && exactLink(line.link) && line.text === `Open ${line.link}` ? "Open the page" : line.text;
}

export function StepDestination({ line }: { line: BoardInstruction }) {
  const url = line.link && exactLink(line.link);
  return url ? (
    <a className="btn instruction-link btn-wrap" href={line.link} target="_blank" rel="noreferrer">
      Open {url.host}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  ) : null;
}

/** The same recorded advice and destination on Focus and in the checklist.
 * A suggestion without a reason is not ready to recommend. */
export function StepAdvice({ line }: { line: BoardInstruction }) {
  return (
    <>
      {line.recommendation && line.reason && (
        <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
          <span className="t-label">Arcadia recommends</span>
          <strong>{line.recommendation}</strong>
          <span className="t-small">{line.reason}</span>
        </div>
      )}
      <StepDestination line={line} />
    </>
  );
}

/**
 * Rowan's estimate for what a plan step of the operator's lacks (src/loop/stepEstimate.ts):
 * a recommendation or a time its own words already name, quoted and marked as
 * Arcadia's, or plainly that there is none and why. Only what the step still
 * lacks shows: the operator's own words, once recorded, always win.
 */
export function StepEstimateNote({ step }: { step: Pick<BoardStep, "estimate" | "minutes" | "instructions" | "doneAt"> }) {
  const estimate = step.estimate;
  if (!estimate || step.doneAt) return null;
  const lines = step.instructions ?? [];
  const advice = !hasRecommendation(lines);
  const time = !hasMinutes(step);
  const parts = [
    advice && estimate.recommendation && (
      <span key="rec" className="stack" style={{ gap: "var(--space-gap-tight)" }}>
        <span className="t-label">Arcadia's estimate: it recommends</span>
        <strong>{estimate.recommendation.text}</strong>
        {estimate.recommendation.reason && <span className="t-small">{estimate.recommendation.reason}</span>}
        <span className="t-small">From the step's own words: “{estimate.recommendation.from}”</span>
      </span>
    ),
    advice && !estimate.recommendation && estimate.noRecommendation && <span key="norec" className="t-small">{estimate.noRecommendation}</span>,
    time && estimate.minutes && (
      <span key="min" className="t-small">
        About {estimate.minutes.value} min, Arcadia's estimate from the step's own words: “{estimate.minutes.from}”
      </span>
    ),
    time && !estimate.minutes && estimate.noMinutes && <span key="nomin" className="t-small">{estimate.noMinutes}</span>
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
      {parts}
    </div>
  );
}
