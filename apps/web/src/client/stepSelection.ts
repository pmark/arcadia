import { useState } from "react";
import type { BoardStep } from "../contract/operator.ts";

type Review = {
  code: string;
  revision: BoardStep["selectionRevision"];
  saved?: { priorRevisions: BoardStep["selectionRevision"][]; step: BoardStep };
};

function scope(step: BoardStep): string {
  return JSON.stringify([step.code, step.project, step.kind, step.title, step.detail, step.instructions,
    step.acceptance, step.persona, step.allowTools, step.planTask, step.revisions]);
}

export function useStepSelection(code: string | undefined, boardStep: BoardStep | undefined) {
  const [reviewed, setReviewed] = useState<Review | null>(null);
  if (code !== reviewed?.code) {
    if (code && boardStep) setReviewed({ code, revision: boardStep.selectionRevision });
    else if (reviewed) setReviewed(null);
  }
  const saved = code === reviewed?.code ? reviewed?.saved : undefined;
  // A poll may still report an earlier local write when two writes finish before it catches up.
  const awaiting = saved && boardStep && boardStep.selectionRevision !== saved.step.selectionRevision &&
    saved.priorRevisions.includes(boardStep.selectionRevision);
  if (reviewed && saved && !awaiting) setReviewed({ code: reviewed.code, revision: reviewed.revision });
  const step = awaiting && saved ? saved.step : boardStep;
  const review = () => {
    if (code && boardStep) setReviewed({ code, revision: boardStep.selectionRevision });
  };
  /** `reworded`: the operator's own press changed the words, so there is nothing left to review. */
  const adopt = (updated: BoardStep, reworded = false) => {
    if (!code || !step || !boardStep || !updated.selectionRevision || updated.selectionRevision === step.selectionRevision || (!reworded && scope(updated) !== scope(step))) return;
    const priorRevisions = [...new Set([...saved?.priorRevisions ?? [], boardStep.selectionRevision, step.selectionRevision])];
    setReviewed({ code, revision: updated.selectionRevision, saved: { priorRevisions, step: updated } });
  };
  return { step, stale: !!code && !!step && reviewed?.revision !== step.selectionRevision, review, adopt };
}
