import type { BoardInstruction } from "../contract/operator.ts";
import { exactLink } from "../../../../src/loop/instructions.ts";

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
