import { withoutCode } from "../design/titles.ts";
import { useState, type ReactNode } from "react";
import { SettingsFix } from "../components/SettingsFix.tsx";
import { DraftPanel } from "../components/DraftPanel.tsx";
import type { DesignEntry, DesignState, LoopPlan, LoopProposal, LoopTask, Persona, PlanMove, Status } from "../contract/operator.ts";
import { pictureUrl } from "../contract/ask.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { href, type Sheet } from "../client/router.ts";
import { canStart, GROUP_WORD, groupPlans, isHandLaunched, nextStep, PLAN_GROUPS, planLine, planQueue, STATE_WORD, startWord, type PlanState } from "../design/plans.ts";
import { taskStatus } from "../design/status.ts";
import { Insignia } from "../components/Insignia.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { Route } from "../components/Route.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import type { FullProject } from "./Project.tsx";
import { ProjectMap, QuickTask } from "./ProjectMap.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

/** The plan card's state, drawn with the one status vocabulary (DESIGN.md §3): amber only for what needs the operator. */
export const STATE_STATUS: Record<PlanState, Status> = {
  draft: "waiting",
  "needs-you": "attention",
  stuck: "failed",
  running: "working",
  "up-next": "waiting",
  paused: "idle",
  parked: "idle",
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
  const designs = useRead(`designs:${project.slug}`, (s) => s.designs(project.slug));
  const [showIdeas, setShowIdeas] = useState(false);
  // Up next is the queue: compact rows by default; Reorder shows each row's up and down.
  const [reorder, setReorder] = useState(false);
  // Designs with choices waiting stand with the plans that need the operator; the rest sit with the ideas.
  const choosing = (designs.data ?? []).filter((d) => d.state === "choosing");
  const otherDesigns = (designs.data ?? []).filter((d) => d.state !== "choosing");
  const ideas = project.proposals.filter((p) => p.status === "exploring");
  // "Empty" once designs are known to be none, or couldn't be read (the failure says so beside the hint); never while they load.
  const noDesigns = designs.state !== "reading" && (designs.data ?? []).length === 0;
  const empty = noDesigns && PLAN_GROUPS.every((g) => groups[g].length === 0) && ideas.length === 0;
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
      <DraftPanel project={project.slug} place="plans" />
      {empty &&<p className="t-small muted" style={{ margin: 0 }}>No plans, designs or ideas yet. Ask {coordinatorName()} for a plan in the conversation.</p>}
      {/* Designs are their own read: say when they are loading, failed, or only last read. Plans and ideas stay visible. */}
      {designs.state === "reading" && designs.data === undefined && <Reading what="designs" />}
      {designs.state === "error" && designs.data === undefined && <Failed error={designs.error} />}
      <Stale read={designs} />
      {PLAN_GROUPS.filter((g) => g !== "done" && groups[g].length + (g === "needs-you" ? choosing.length : 0) > 0).map((g) => (
        <section key={g} className="stack plans-group" aria-label={`${GROUP_WORD[g]}, ${groups[g].length + (g === "needs-you" ? choosing.length : 0)}`}>
          <div className="row plans-group-head">
            <h3 className="t-label grow" aria-hidden="true" style={{ margin: 0 }}>
              {GROUP_WORD[g]} <span className="plans-count">{groups[g].length + (g === "needs-you" ? choosing.length : 0)}</span>
            </h3>
            {g === "up-next" && groups[g].length > 1 && (
              <button type="button" className="btn btn-quiet btn-sm" aria-pressed={reorder} onClick={() => setReorder(!reorder)}>
                {reorder ? "Done" : "Reorder"}
              </button>
            )}
          </div>
          {g === "needs-you" && choosing.map((d) => <DesignRow key={d.slug} slug={project.slug} design={d} />)}
          {groups[g].map(({ plan, state }, i) =>
            withNote(
              plan.id,
              g === "running" && i === 0 ? (
                <FeaturedPlan project={project} people={people} plan={plan} state={state} />
              ) : (
                <PlanRow
                  project={project}
                  people={people}
                  plan={plan}
                  state={state}
                  current={current?.kind === "plan" && current.id === plan.id}
                  onNote={noteFor(plan.id)}
                  reorder={reorder && g === "up-next" ? queued(groups[g]) : null}
                />
              ),
              state
            )
          )}
        </section>
      ))}
      {otherDesigns.length + ideas.length > 0 && (
        <section className="stack plans-group" aria-label={`Designs and ideas, ${otherDesigns.length + ideas.length}`}>
          <h3 className="t-label plans-group-head" aria-hidden="true">
            Designs and ideas <span className="plans-count">{otherDesigns.length + ideas.length}</span>
          </h3>
          {otherDesigns.map((d) => (
            <DesignRow key={d.slug} slug={project.slug} design={d} />
          ))}
          {ideas.length > 0 && (
            <button type="button" className="node plans-fold" aria-expanded={showIdeas} onClick={() => setShowIdeas(!showIdeas)}>
              <StatusGlyph status="waiting" size="md" label="Ideas" />
              <span className="grow">
                {ideas.length} {ideas.length === 1 ? "idea" : "ideas"}
              </span>
              <span aria-hidden="true">{showIdeas ? "‹" : "›"}</span>
            </button>
          )}
          {showIdeas && ideas.map((idea) => <IdeaRow key={idea.id} slug={project.slug} idea={idea} current={current?.kind === "proposal" && current.id === idea.id} />)}
        </section>
      )}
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

export const DESIGN_WORD: Record<DesignState, string> = {
  exploring: "Exploring",
  choosing: "Choices for you",
  chosen: "Chosen",
  built: "Built"
};

const DESIGN_STATUS: Record<DesignState, Status> = { exploring: "waiting", choosing: "waiting", chosen: "working", built: "done" };

/** A design: its first picture before its words (or a mark when it has none), what it is, where it stands. Opens its doc. */
function DesignRow({ slug, design }: { slug: string; design: DesignEntry }) {
  // No amber edge: a design choice that truly needs the operator arrives as a card (docs/design/calm/README.md, L2).
  return (
    <div className="plan-row">
      <a className="node grow" href={href({ name: "project", slug, tab: "docs", sheet: { kind: "doc", id: design.path } })} title={design.summary}>
        {design.image ? (
          <img className="design-thumb" src={pictureUrl(design.image)} alt="" loading="lazy" />
        ) : (
          <StatusGlyph status={DESIGN_STATUS[design.state]} size="md" label={DESIGN_WORD[design.state]} />
        )}
        <span className="grow stack" style={{ gap: 0, minWidth: 0 }}>
          <span className="clip-line plan-title">{design.title}</span>
          <span className="t-small clip-line muted">Design · {DESIGN_WORD[design.state]}</span>
        </span>
      </a>
    </div>
  );
}

/** An idea (a proposal still being explored): dashed, one line; its card can make it a plan. */
function IdeaRow({ slug, idea, current }: { slug: string; idea: LoopProposal; current: boolean }) {
  return (
    <a className="node" data-kind="proposal" aria-current={current} href={href({ name: "project", slug, tab: "map", sheet: { kind: "proposal", id: idea.id } })}>
      <StatusGlyph status="waiting" size="md" label="Idea" />
      <span className="grow clip-line">{idea.title}</span>
    </a>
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
  onNote,
  reorder = null
}: {
  project: FullProject;
  people: Persona[];
  plan: LoopPlan;
  state: PlanState;
  current: boolean;
  onNote: (note: string) => void;
  /** Show the row's up and down in place of Start (Up next's Reorder), among these plan ids in order. */
  reorder?: readonly string[] | null;
}) {
  const steps = stepsOf(project, plan);
  const line = planLine(plan, project.tasks, state, nameFor(people));
  // The amber edge only for a plan holding an open card (a needs-you step); drafts and stuck plans stay quiet.
  const needs = state === "needs-you";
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
      {reorder ? <QueueMoves project={project} plan={plan} shown={reorder} /> : canStart(plan, state, project.tasks) && <StartButton project={project} plan={plan} compact onNote={onNote} />}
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
          <span className="grow t-small clip-line">{withoutCode(at.title)}</span>
        </span>
      )}
    </a>
  );
}

/** The ids Reorder moves among: the shown rows the loop's queue holds (never hand-launched work). */
function queued(rows: readonly { plan: LoopPlan }[]): string[] {
  return rows.filter(({ plan }) => !isHandLaunched(plan)).map(({ plan }) => plan.id);
}

/**
 * Up and down for one plan among the plans its group shows (Up next): each
 * moves it past the neighbour you see, so the list changes as pressed. Each
 * end's button is off.
 */
function QueueMoves({ project, plan, shown }: { project: FullProject; plan: LoopPlan; shown: readonly string[] }) {
  const { run, busy, error } = useWrite();
  const at = shown.indexOf(plan.id);
  if (at < 0) return null;
  const queue = shown;
  const move = (to: PlanMove) => void run((s) => s.movePlan(project.slug, plan.id, to, to === "up" ? shown[at - 1] : shown[at + 1]));
  return (
    <span className="row-tight plan-moves">
      <button type="button" className="btn btn-quiet btn-sm" disabled={busy || at === 0} onClick={() => move("up")} aria-label={`Move ${plan.title} up`}>
        <span aria-hidden="true">↑</span>
      </button>
      <button type="button" className="btn btn-quiet btn-sm" disabled={busy || at === queue.length - 1} onClick={() => move("down")} aria-label={`Move ${plan.title} down`}>
        <span aria-hidden="true">↓</span>
      </button>
      {error && (
        <span className="t-small plan-note" role="alert">
          {error.message}
        </span>
      )}
    </span>
  );
}

/**
 * The plan sheet's place in the queue: "2 of 5 started plans" (or drafts), up, down, to the
 * top, and Pause for a started plan. Autopilot takes the first started plan
 * with a step ready; Start takes this one now.
 */
export function QueueControls({ project, plan }: { project: FullProject; plan: LoopPlan }) {
  const { run, busy, error } = useWrite();
  // Moves stay among the plan's own kind, the rows the operator sees together: started plans
  // (Up next and paused) or drafts. Each move goes past a named neighbour, so a hidden plan never eats a click.
  const started = (p: LoopPlan) => p.status === "approved" || p.status === "paused";
  const queue = planQueue(project.plans).filter((p) => started(p) === started(plan));
  const at = queue.findIndex((p) => p.id === plan.id);
  if (at < 0) return null;
  const move = (to: PlanMove, past: LoopPlan) => void run((s) => s.movePlan(project.slug, plan.id, to, past.id));
  return (
    <section className="stack plan-queue" aria-label="Queue">
      <div className="row-tight">
        <span className="t-small grow">
          {at + 1} of {queue.length} {started(plan) ? "started plans" : "drafts"}
        </span>
        {at > 1 && (
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => move("up", queue[0])}>
            To the top
          </button>
        )}
        <button type="button" className="btn btn-quiet btn-sm" disabled={busy || at === 0} onClick={() => move("up", queue[at - 1])} aria-label="Move up">
          <span aria-hidden="true">↑</span>
        </button>
        <button type="button" className="btn btn-quiet btn-sm" disabled={busy || at === queue.length - 1} onClick={() => move("down", queue[at + 1])} aria-label="Move down">
          <span aria-hidden="true">↓</span>
        </button>
        {plan.status === "approved" && (
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => void run((s) => s.pausePlan(project.slug, plan.id))}>
            Pause
          </button>
        )}
      </div>
      {error && <Failed error={error} />}
    </section>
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
      setNote(r.note ?? (started ? `Started: ${withoutCode(started)}` : "Started."));
    });
  return (
    <span className={compact ? "plan-start" : "stack plan-start"}>
      <button type="button" className={compact ? "btn btn-primary btn-sm" : "btn btn-primary"} disabled={busy} onClick={press} aria-label={compact ? `${word} ${plan.title}` : undefined}>
        {word}
      </button>
      {(note || (error && !onNote)) && (
        <span className="t-small plan-note" role="status">
          {error ? error.message : note} <SettingsFix slug={project.slug} message={error ? error.message : note} />
        </span>
      )}
    </span>
  );
}

/** What Start will do, in one line, before it is pressed. */
export function startConsequence(project: FullProject, plan: LoopPlan): string {
  const first = nextStep(plan.id, project.tasks);
  const now = first ? `Starts "${withoutCode(first.title)}" now` : "Approves it";
  return plan.status === "paused" ? `${now}, and lets its steps run again.` : `${now}. Autopilot carries on with the rest while it is on.`;
}

