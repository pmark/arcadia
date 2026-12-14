import { useState } from "react";
import type { LoopPlan, LoopTask } from "../contract/operator.ts";
import { OperatorError } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { Failed } from "../components/Reading.tsx";
import { changed, changeStep, editOf, editProblem, moveStep, revisionOf, type PlanEdit } from "../design/revise.ts";

/**
 * Revise, on a draft plan's sheet: its "Done when" checks and its steps'
 * titles, criteria and order, edited in place, and steps withdrawn, instead
 * of closing the plan and drafting a new one. Nothing changes until Save;
 * Cancel leaves the plan as it was. Starts nothing.
 */
export function PlanRevise({ slug, plan, tasks, onDone }: { slug: string; plan: LoopPlan; tasks: readonly LoopTask[]; onDone: () => void }) {
  const [edit, setEdit] = useState<PlanEdit>(() => editOf(plan, tasks));
  const { run, busy, error } = useWrite();
  const problem = editProblem(edit);
  const dirty = changed(edit, plan, tasks);
  const live = edit.steps.filter((s) => !s.withdrawn);
  const save = () =>
    void run((s) => {
      if (!s.revisePlan) return Promise.reject(new OperatorError("unavailable", "This host can't revise plans yet; update the Arcadia checkout."));
      return s.revisePlan(slug, plan.id, revisionOf(edit));
    }).then((r) => r && onDone());
  return (
    <form
      className="stack plan-revise"
      aria-label={`Revise ${plan.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem && dirty) save();
      }}
    >
      <label className="stack">
        <span className="t-label">Done when (one check per line)</span>
        <textarea className="field" rows={Math.max(2, edit.acceptance.split("\n").length)} value={edit.acceptance} disabled={busy} onChange={(e) => setEdit({ ...edit, acceptance: e.target.value })} />
      </label>
      <h3 className="t-label" style={{ margin: 0 }}>
        Steps, in order
      </h3>
      <ol className="stack" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Steps to revise">
        {edit.steps.map((step) => {
          const at = live.findIndex((s) => s.id === step.id);
          const name = step.title.trim() || "this step";
          if (step.withdrawn)
            return (
              <li key={step.id} className="row plan-revise-step" data-withdrawn="">
                <span className="grow t-small muted">
                  <s>{step.title}</s> will be withdrawn on Save.
                </span>
                <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setEdit(changeStep(edit, step.id, { withdrawn: false }))}>
                  Put back
                </button>
              </li>
            );
          return (
            <li key={step.id} className="stack plan-revise-step">
              <div className="row-tight">
                <span className="t-label" aria-hidden="true">
                  {at + 1}.
                </span>
                <input className="field grow" value={step.title} disabled={busy} aria-label={`Step ${at + 1} title`} onChange={(e) => setEdit(changeStep(edit, step.id, { title: e.target.value }))} />
                <button type="button" className="btn btn-quiet btn-sm" disabled={busy || at === 0} onClick={() => setEdit(moveStep(edit, step.id, "up"))} aria-label={`Move ${name} up`}>
                  <span aria-hidden="true">↑</span>
                </button>
                <button type="button" className="btn btn-quiet btn-sm" disabled={busy || at === live.length - 1} onClick={() => setEdit(moveStep(edit, step.id, "down"))} aria-label={`Move ${name} down`}>
                  <span aria-hidden="true">↓</span>
                </button>
                <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setEdit(changeStep(edit, step.id, { withdrawn: true }))} aria-label={`Withdraw ${name}`}>
                  Withdraw
                </button>
              </div>
              <textarea
                className="field"
                rows={Math.max(2, step.criteria.split("\n").length)}
                value={step.criteria}
                disabled={busy}
                aria-label={`Step ${at + 1} criteria, one per line`}
                onChange={(e) => setEdit(changeStep(edit, step.id, { criteria: e.target.value }))}
              />
            </li>
          );
        })}
      </ol>
      {problem && (
        <p className="t-small plan-note" role="status" style={{ margin: 0 }}>
          {problem}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy || !!problem || !dirty}>
          Save
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={onDone}>
          Cancel
        </button>
        <span className="t-small muted grow">Stays a draft; nothing starts.</span>
      </div>
      {error && <Failed error={error} />}
    </form>
  );
}
