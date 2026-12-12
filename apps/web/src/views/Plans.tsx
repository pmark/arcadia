import { useState, type ReactNode } from "react";
import type { LoopPlan, LoopTask, Persona, Status } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { href, type Sheet } from "../client/router.ts";
import { canStart, GROUP_WORD, groupPlans, nextStep, PLAN_GROUPS, planLine, STATE_WORD, startWord, type PlanState } from "../design/plans.ts";
import { taskStatus } from "../design/status.ts";
import { Insignia } from "../components/Insignia.tsx";
import { Route } from "../components/Route.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import type { FullProject } from "./Project.tsx";
import { ProjectMap, QuickTask } from "./ProjectMap.tsx";

/** The plan card's state, drawn with the one status vocabulary (DESIGN.md §3): amber only for what needs the operator. */
export const STATE_STATUS: Record<PlanState, Status> = {
  draft: "attention",
  "needs-you": "attention",
  stuck: "failed",
  running: "working",
  "up-next": "waiting",
  paused: "idle",
  done: "done"
};

export const nameFor = (people: Persona[]) => (id: string) => people.find((p) => p.id === id)?.name ?? id;

/**
 * Plans, grouped by what they need: Needs you, Running, Up next, then Done
 * folded to one row. The first running plan is the one featured card; every
 * other plan is a one-line row that opens its card. Start sits on the row so
 * a plan can begin without asking anyone.
 */
export function PlansList({ project, people, current }: { project: FullProject; people: Persona[]; current: Sheet }) {
  const groups = groupPlans(project.plans, project.tasks);
  const [showDone, setShowDone] = useState(false);
  const [byArea, setByArea] = useState(false);
  // Start's answers, by plan: a started or approved plan moves to another group, so the note can't live in its button.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const noteFor = (id: string) => (note: string) => setNotes((n) => ({ ...n, [id]: note }));
  // A note answers the press; once the plan has ended, stuck or needs the operator, its own state says more.
  const stale = (state: PlanState) => state === "done" || state === "stuck" || state === "needs-you";
  const withNote = (id: string, el: ReactNode, state: PlanState) => (
    <div key={id} className="stack plan-item">
      {el}
      {notes[id] && !stale(state) && (
        <p className="t-small plan-note" role="status">
          {notes[id]}
        </p>
      )}
    </div>
  );
  const empty = PLAN_GROUPS.every((g) => groups[g].length === 0);
  // Projects with areas (modules) can still see plans nested by area, the old map.
  const areas = project.modules.length > 0 && (
    <button type="button" className="btn btn-quiet btn-sm plans-areas" aria-pressed={byArea} onClick={() => setByArea(!byArea)}>
      By area
    </button>
  );
  if (byArea)
    return (
      <div className="stack-group plans">
        {areas}
        <ProjectMap project={project} people={people} current={current} />
      </div>
    );
  return (
    <div className="stack-group plans">
      {areas}
      {empty && <p className="t-small muted" style={{ margin: 0 }}>No plans yet. Ask Rowan for one in the conversation.</p>}
      {PLAN_GROUPS.filter((g) => g !== "done" && groups[g].length > 0).map((g) => (
        <section key={g} className="stack plans-group" aria-label={`${GROUP_WORD[g]}, ${groups[g].length}`}>
          <h3 className="t-label plans-group-head" aria-hidden="true">
            {GROUP_WORD[g]} <span className="plans-count">{groups[g].length}</span>
          </h3>
          {groups[g].map(({ plan, state }, i) =>
            withNote(
              plan.id,
              g === "running" && i === 0 ? (
                <FeaturedPlan project={project} people={people} plan={plan} state={state} />
              ) : (
                <PlanRow project={project} people={people} plan={plan} state={state} current={current?.kind === "plan" && current.id === plan.id} onNote={noteFor(plan.id)} />
              ),
              state
            )
          )}
        </section>
      ))}
      {groups.done.length > 0 && (
        <section className="stack plans-group" aria-label={`Done, ${groups.done.length}`}>
          <button type="button" className="node plans-fold" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <StatusGlyph status="done" size="md" label="Done" />
            <span className="grow">{groups.done.length} done</span>
            <span aria-hidden="true">{showDone ? "‹" : "›"}</span>
          </button>
          {showDone &&
            groups.done.map(({ plan, state }) =>
              withNote(plan.id, <PlanRow project={project} people={people} plan={plan} state={state} current={current?.kind === "plan" && current.id === plan.id} onNote={noteFor(plan.id)} />, state)
            )}
        </section>
      )}
      <QuickTask slug={project.slug} />
    </div>
  );
}

function stepsOf(project: FullProject, plan: LoopPlan): LoopTask[] {
  return project.tasks.filter((t) => t.planId === plan.id && !t.withdrawn).sort((a, b) => a.order - b.order);
}

function PlanRow({
  project,
  people,
  plan,
  state,
  current,
  onNote
}: {
  project: FullProject;
  people: Persona[];
  plan: LoopPlan;
  state: PlanState;
  current: boolean;
  onNote: (note: string) => void;
}) {
  const steps = stepsOf(project, plan);
  const line = planLine(plan, project.tasks, state, nameFor(people));
  const needs = state === "draft" || state === "needs-you" || state === "stuck";
  return (
    <div className="plan-row" data-need={needs ? "" : undefined}>
      <a className="node grow" aria-current={current} href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "plan", id: plan.id } })}>
        <StatusGlyph status={STATE_STATUS[state]} size="md" label={STATE_WORD[state]} />
        <span className="grow stack" style={{ gap: 0, minWidth: 0 }}>
          <span className="clip-line plan-title">{plan.title}</span>
          <span className="t-small clip-line muted">{line}</span>
        </span>
        {steps.length > 1 && state !== "draft" && !canStart(plan, state, project.tasks) && (
          <span className="plan-route" aria-hidden="true">
            <Route stops={steps.map((t) => ({ status: taskStatus(t.status), title: t.title }))} />
          </span>
        )}
      </a>
      {canStart(plan, state, project.tasks) && <StartButton project={project} plan={plan} compact onNote={onNote} />}
    </div>
  );
}

function FeaturedPlan({ project, people, plan, state }: { project: FullProject; people: Persona[]; plan: LoopPlan; state: PlanState }) {
  const steps = stepsOf(project, plan);
  const at = steps.find((t) => t.status === "running");
  const index = at ? steps.indexOf(at) + 1 : 0;
  return (
    <a className="panel next-up stack plan-featured" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "plan", id: plan.id } })}>
      <span className="row">
        <StatusGlyph status={STATE_STATUS[state]} size="md" label={STATE_WORD[state]} />
        <span className="grow t-heading">{plan.title}</span>
      </span>
      <span className="row">
        <span className="grow">
          <Route stops={steps.map((t) => ({ status: taskStatus(t.status), title: t.title }))} label={plan.title} />
        </span>
        {index > 0 && <span className="t-label">step {index} of {steps.length}</span>}
      </span>
      {at && (
        <span className="row">
          <Insignia persona={at.persona} size="md" people={people} />
          <span className="grow t-small clip-line">{at.title}</span>
        </span>
      )}
    </a>
  );
}

/** Start: approves the plan and launches its next ready step now. The loop's answer is shown word for word. */
export function StartButton({
  project,
  plan,
  compact = false,
  onNote
}: {
  project: FullProject;
  plan: LoopPlan;
  compact?: boolean;
  /** Where the answer goes when the caller keeps it after the button is gone (the sheet). */
  onNote?: (note: string) => void;
}) {
  const { run, busy, error } = useWrite();
  const [own, setOwn] = useState<string | null>(null);
  const note = onNote ? null : own;
  const setNote = onNote ?? setOwn;
  const word = startWord(plan);
  const press = () =>
    void run((s) =>
      s.startPlan(project.slug, plan.id).catch((e: unknown) => {
        // A caller keeping the answer gets the refusal too, word for word.
        onNote?.(e instanceof Error ? e.message : String(e));
        throw e;
      })
    ).then((r) => {
      if (!r) return;
      const started = r.taskId ? project.tasks.find((t) => t.id === r.taskId)?.title : null;
      setNote(r.note ?? (started ? `Started: ${started}` : "Started."));
    });
  return (
    <span className={compact ? "plan-start" : "stack plan-start"}>
      <button type="button" className={compact ? "btn btn-primary btn-sm" : "btn btn-primary"} disabled={busy} onClick={press} aria-label={compact ? `${word} ${plan.title}` : undefined}>
        {word}
      </button>
      {(note || (error && !onNote)) && (
        <span className="t-small plan-note" role="status">
          {error ? error.message : note}
        </span>
      )}
    </span>
  );
}

/** What Start will do, in one line, before it is pressed. */
export function startConsequence(project: FullProject, plan: LoopPlan): string {
  const first = nextStep(plan.id, project.tasks);
  const now = first ? `Starts "${first.title}" now` : "Approves it";
  return plan.status === "paused" ? `${now}, and lets its steps run again.` : `${now}. The loop carries on with the rest while it is on.`;
}

