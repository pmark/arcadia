/**
 * What is ready to launch, and nothing else: one big press for all of it, one
 * row each for a single one. Everything else about the pull requests is in the
 * full list, one press on "Details" away (MergeDock.tsx).
 */
import { useEffect, useRef } from "react";
import { mergeAllWords, type FlowPr, type PrFlowView } from "../contract/prFlow.ts";
import type { Portfolio } from "../contract/operator.ts";
import { launchReason } from "../views/launchWords.ts";
import { inPlainWords } from "../views/one.ts";
import { Mark } from "./Mark.tsx";
import { useSheetFocus } from "./useSheetFocus.ts";

export function LaunchList({ view, projects, onLaunch, onDetails, onClose }: { view: PrFlowView; projects: Portfolio["projects"]; onLaunch: (prs: FlowPr[]) => void; onDetails: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  useSheetFocus(ref, "launch");
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && closing.current();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const ready = view.prs.filter(({ owner, stage }) => owner === "operator" && stage === "ready");
  const others = view.prs.length - ready.length;
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet stack-group launch-sheet" role="dialog" aria-modal="true" aria-labelledby="launch-title" tabIndex={-1} ref={ref}>
        <div className="spread">
          <h2 id="launch-title" className="t-title">{ready.length ? "Ready to launch" : "Nothing to launch yet"}</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>Back</button>
        </div>
        {ready.length > 1 && <button type="button" className="btn btn-primary btn-large" onClick={() => onLaunch(ready)}>{mergeAllWords(ready.length, false, "Launch")}</button>}
        {ready.length > 0 && (
          <ul className="merge-list">
            {ready.map((pr) => {
              const project = projects.find(({ slug }) => slug === pr.project);
              const { title } = inPlainWords(pr.title, projects, `Change ${pr.number}`);
              return (
                <li key={`${pr.repo}#${pr.number}`} className="merge-row">
                  {project && <Mark brand={project.brand} size="md" fallback={project.title} project={project.slug} decorative />}
                  <div className="stack grow launch-words">
                    {project && <span className="t-small">{project.title}</span>}
                    <span className="merge-title">{title}</span>
                    <span className="t-small">{launchReason(pr, projects)}</span>
                  </div>
                  <button type="button" className={ready.length > 1 ? "btn" : "btn btn-primary btn-large"} onClick={() => onLaunch([pr])} aria-label={`Launch ${title}`}>Launch</button>
                </li>
              );
            })}
          </ul>
        )}
        {ready.length > 0 && <p className="t-small launch-note">Once it's up, it can't come back down.</p>}
        <button type="button" className="btn btn-quiet" onClick={onDetails}>
          Details{others > 0 ? `, and ${others} other${others === 1 ? "" : "s"}` : ""}
        </button>
      </div>
    </>
  );
}
