/**
 * Steps that no longer apply (src/loop/setAside.ts): the groups set aside,
 * each with its one line and one tap back; Arcadia's one question about a
 * group it suspects is out of date; and, on a step, "Handled elsewhere" for
 * its launch, project or plan. Nothing here is done or deleted, and nothing
 * here starts any work.
 */
import { useState } from "react";
import type { AsideAsk, AsideGroup, AsideReason, AsideReceipt, AsideScope, Board, BoardStep, OperatorSource } from "../contract/operator.ts";
import { useSourceWithRefresh, useWrite } from "../client/data.tsx";
import { go } from "../client/router.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

/** The groups set aside and the open questions, on Focus. Nothing shows when there are none. */
export function AsideNotices({ board }: { board: Board }) {
  const { run, busy, error } = useWrite();
  const [said, setSaid] = useState<string | null>(null);
  const asks = board.asideAsks ?? [];
  const asides = board.asides ?? [];
  if (!asks.length && !asides.length && !said) return null;
  const act = (fn: (s: OperatorSource) => Promise<AsideReceipt>) => void run(fn).then((receipt) => receipt && setSaid(receipt.line));
  return (
    <section className="panel stack" aria-label="Steps that may no longer apply">
      {said && <p className="t-small" role="status" style={{ margin: 0 }}>{said}</p>}
      {asks.map((ask) => <AskRow key={ask.key} ask={ask} busy={busy} onAnswer={(answer) => act((s) => s.answerAsideAsk!(ask.key, answer))} />)}
      {asides.map((group) => <AsideRow key={group.key} group={group} busy={busy} onBack={() => act((s) => s.bringBackSteps!(group.key))} />)}
      {error && <p className="t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {error.message}</p>}
    </section>
  );
}

function AskRow({ ask, busy, onAnswer }: { ask: AsideAsk; busy: boolean; onAnswer: (answer: "set-aside" | "keep") => void }) {
  const many = ask.codes.length > 1;
  return (
    <div className="stack" style={{ gap: "var(--space-gap-tight)" }} data-aside-ask={ask.key}>
      <p style={{ margin: 0 }}>{ask.question}</p>
      <p className="t-small" style={{ margin: 0 }}>{ask.recommendation}</p>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onAnswer("set-aside")}>
          {many ? "Set them aside (recommended)" : "Set it aside (recommended)"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => onAnswer("keep")}>
          {many ? "Keep them" : "Keep it"}
        </button>
      </div>
    </div>
  );
}

function AsideRow({ group, busy, onBack }: { group: AsideGroup; busy: boolean; onBack: () => void }) {
  const many = group.codes.length > 1;
  return (
    <div className="row" data-aside={group.key}>
      <p className="t-small grow" style={{ margin: 0 }}>{group.line}</p>
      <button type="button" className="btn" disabled={busy} onClick={onBack} aria-label={`Bring back ${many ? `all ${group.codes.length} steps` : "the step"} from ${group.label}`}>
        Bring back
      </button>
    </div>
  );
}

/** What "Handled elsewhere" can set aside from this step: its launch (group), its plan, its project. */
export function asideChoices(step: BoardStep, board: Board): { label: string; scope: AsideScope; reason: AsideReason }[] {
  if (step.kind !== "you" || step.doneAt || step.parked) return [];
  const project = board.projects.find((entry) => entry.slug === step.project)?.title ?? step.project;
  const open = (s: BoardStep) => s.project === step.project && s.kind === "you" && !s.doneAt && !s.parked;
  const inGroup = board.steps.filter((s) => open(s) && s.group === step.group).length;
  const inProject = board.steps.filter(open).length;
  return [
    { label: `The launch “${step.group}” is handled elsewhere${inGroup > 1 ? ` (${inGroup} steps)` : ""}`, scope: { kind: "launch", group: step.group }, reason: "handled-elsewhere" },
    ...(step.planTask ? [
      { label: "Its plan is set aside", scope: { kind: "plan", plan: step.planTask }, reason: "plan-set-aside" } as const,
      { label: "Its plan was replaced", scope: { kind: "plan", plan: step.planTask }, reason: "plan-replaced" } as const
    ] : []),
    { label: `${project} is handled elsewhere${inProject > 1 ? ` (${inProject} steps)` : ""}`, scope: { kind: "project" }, reason: "handled-elsewhere" }
  ];
}

/**
 * On a step's sheet: the operator says its launch, plan or project no longer
 * applies here. Its waiting steps leave the list together; Focus says which
 * left and why, with Bring back.
 */
export function HandledElsewhere({ step, board }: { step: BoardStep; board: Board }) {
  const { run, busy, error } = useWrite();
  const { source } = useSourceWithRefresh();
  const choices = source.setAsideSteps ? asideChoices(step, board) : [];
  if (!choices.length) return null;
  return (
    <details className="record">
      <summary>Handled elsewhere, or no longer applies</summary>
      <p className="t-small" style={{ margin: 0 }}>
        Its waiting steps leave your list together. They are kept, not marked done, and nothing starts because of it. Bring back is one tap on Focus.
      </p>
      <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
        {choices.map((choice) => (
          <button key={`${choice.scope.kind}:${choice.reason}`} type="button" className="btn btn-wrap" disabled={busy}
            onClick={() => void run((s) => s.setAsideSteps!({ project: step.project, scope: choice.scope, reason: choice.reason }))
              .then((receipt) => receipt && go({ name: "board", step: null }))}>
            {choice.label}
          </button>
        ))}
      </div>
      {error && <p className="t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {error.message}</p>}
    </details>
  );
}
