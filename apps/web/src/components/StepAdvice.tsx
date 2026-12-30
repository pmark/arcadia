import type { BoardInstruction } from "../contract/operator.ts";

/** The same recorded advice and destination on Focus and in the checklist.
 * A suggestion without a reason is not ready to recommend. */
export function StepAdvice({ line }: { line: BoardInstruction }) {
  const url = line.link && URL.canParse(line.link) ? new URL(line.link) : null;
  return (
    <>
      {line.recommendation && line.reason && (
        <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
          <span className="t-label">Arcadia recommends</span>
          <strong>{line.recommendation}</strong>
          <span className="t-small">{line.reason}</span>
        </div>
      )}
      {url?.protocol === "https:" && !url.username && !url.password && (
        <a className="btn instruction-link btn-wrap" href={line.link} target="_blank" rel="noreferrer">
          Open {url.host}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
    </>
  );
}
