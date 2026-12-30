import { withoutCode } from "../design/titles.ts";
import { useEffect, useRef, useState } from "react";
import { SettingsFix } from "../components/SettingsFix.tsx";
import type { Persona } from "../contract/operator.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { go, href, type Sheet } from "../client/router.ts";
import { isBlocked, proposalStatus, taskStatus, STATUS_WORD } from "../design/status.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { Route } from "../components/Route.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { Reading, Failed } from "../components/Reading.tsx";
import type { FullProject } from "./Project.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Closeout } from "../components/Closeout.tsx";
import { inline, Markdown } from "../components/Markdown.tsx";
import { SessionNow, TaskSessionView } from "./TaskSession.tsx";
import { InlineAsk } from "../components/InlineAsk.tsx";
import { SheetBack } from "../components/BackButton.tsx";
import { useSheetFocus } from "../components/useSheetFocus.ts";
import { aboutLabel } from "../client/ask.ts";
import { canStart, planState, startBlock, STATE_WORD } from "../design/plans.ts";
import { QueueControls, STATE_STATUS, StartButton, startConsequence } from "./Plans.tsx";
import { PlanRevise } from "./PlanRevise.tsx";
import { canRevise } from "../design/revise.ts";
import { coordinatorName } from "../contract/personaNames.ts";


/** A record opened over the Project, in the Overlay layer. Esc or the scrim closes it. */
export function RecordSheet({ project, people, sheet }: { project: FullProject; people: Persona[]; sheet: NonNullable<Sheet> }) {
  const close = () => go({ name: "project", slug: project.slug, tab: sheet.kind === "doc" ? "docs" : "map", sheet: null });
  // Esc steps back one level: from a task's session to the task, from anything else out of the sheet.
  const escape = () => (sheet.kind === "task" && sheet.session ? go({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: sheet.id } }) : close());
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(escape);
  closeRef.current = escape;
  // Focus the sheet when a record opens, not on every refresh; give focus back on close.
  useSheetFocus(ref, `${sheet.kind}:${sheet.id}:${sheet.session ? "session" : ""}`);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <div className="scrim" onClick={close} aria-hidden="true" />
      <div className="sheet stack-group" role="dialog" aria-modal="true" aria-label={sheet.session ? "task session" : `${sheet.kind} details`} tabIndex={-1} ref={ref}>
        <div className="spread">
          <span className="row-tight">
            <SheetBack />
            <span className="t-label">{sheet.session ? "session" : sheet.kind}</span>
          </span>
          <button type="button" className="btn btn-quiet" onClick={close} aria-label="Close">
            <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {sheet.kind === "task" && sheet.session && <SessionSheet project={project} people={people} id={sheet.id} />}
        {sheet.kind === "task" && !sheet.session && <TaskSheet project={project} people={people} id={sheet.id} />}
        {sheet.kind === "plan" && <PlanSheet key={sheet.id} project={project} people={people} id={sheet.id} />}
        {sheet.kind === "proposal" && <ProposalSheet project={project} id={sheet.id} />}
        {sheet.kind === "doc" && <DocSheet slug={project.slug} path={sheet.id} />}
      </div>
    </>
  );
}

function Missing({ what }: { what: string }) {
  return <Failed error={new Error(`This ${what} isn't in the project any more.`)} />;
}

function SessionSheet({ project, people, id }: { project: FullProject; people: Persona[]; id: string }) {
  const task = project.tasks.find((t) => t.id === id);
  if (!task) return <Missing what="task" />;
  return <TaskSessionView slug={project.slug} task={task} people={people} />;
}

function TaskSheet({ project, people, id }: { project: FullProject; people: Persona[]; id: string }) {
  const task = project.tasks.find((t) => t.id === id);
  const card = useRead(`card-for:${id}`, (s) => s.cards({ project: project.slug, open: true }));
  if (!task) return <Missing what="task" />;
  const byId = new Map(project.tasks.map((t) => [t.id, t]));
  const status = isBlocked(task, byId) ? "blocked" : taskStatus(task.status);
  const plan = project.plans.find((p) => p.id === task.planId);
  const who = people.find((p) => p.id === task.persona);
  const open = card.data?.find((c) => c.id === task.openCardId);
  const met = task.status === "done";
  return (
    <>
      <div className="row">
        <StatusGlyph status={status} size="xl" />
        <div className="grow">
          <h2 className="t-title">{withoutCode(task.title)}</h2>
          <StatusPair status={status} size="sm" />
        </div>
      </div>
      {open && <DecisionCardView key={open.id} card={open} ask={false} />}
      <SessionNow slug={project.slug} task={task} people={people} />
      <section className="stack" aria-label="Acceptance criteria">
        <h3 className="t-label" style={{ margin: 0 }}>
          Done when
        </h3>
        {task.acceptance.length ? (
          <ul className="criteria">
            {task.acceptance.map((a, i) => (
              <li key={i}>
                <StatusGlyph status={met ? "done" : "waiting"} size="md" label={met ? "Met" : "Not yet shown"} />
                <span>{a}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-small" style={{ margin: 0 }}>
            No criteria yet. {coordinatorName()} adds them before the task starts.
          </p>
        )}
      </section>
      <section className="row">
        <Insignia persona={task.persona} size="xl" plate people={people} />
        <div className="stack" style={{ gap: 0 }}>
          <span className="t-heading">{who?.name ?? task.persona}</span>
          <span className="t-small">{who?.purpose}</span>
        </div>
      </section>
      {task.dependsOn.length > 0 && (
        <section className="stack" aria-label="Waits for">
          <h3 className="t-label" style={{ margin: 0 }}>
            Waits for
          </h3>
          {task.dependsOn.map((d) => {
            const dep = byId.get(d);
            return (
              <a key={d} className="node" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: d } })}>
                <StatusGlyph status={dep ? taskStatus(dep.status) : "unknown"} size="md" />
                <span>{dep?.title ?? d}</span>
              </a>
            );
          })}
        </section>
      )}
      {task.attempts.length > 0 && (
        <section className="stack" aria-label="Attempts">
          <h3 className="t-label" style={{ margin: 0 }}>
            Attempts
          </h3>
          {task.attempts.map((a) => (
            <div key={a.id} className="panel-sunken row">
              <Insignia persona={a.persona} size="md" people={people} />
              <div className="grow stack" style={{ gap: 0 }}>
                <span className="t-small" style={{ color: "var(--color-ink-primary)" }}>
                  {a.summary ? inline(a.summary) : "No summary yet."}
                </span>
                <span className="row-tight">
                  {a.links.map((url) => (
                    <ExtLink key={url} url={url} className="t-small link-target" />
                  ))}
                </span>
              </div>
              <time className="t-label" dateTime={a.startedAt}>
                {new Date(a.startedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              </time>
            </div>
          ))}
        </section>
      )}
      {plan && (
        <a className="node" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "plan", id: plan.id } })}>
          <span className="t-label">Plan</span>
          <span>{plan.title}</span>
        </a>
      )}
      <InlineAsk
        key={task.id}
        slug={project.slug}
        projectTitle={project.title}
        registered
        about={{ kind: "task", id: task.id }}
        label={aboutLabel({ kind: "task", id: task.id }, { task })}
      />
    </>
  );
}

function PlanSheet({ project, people, id }: { project: FullProject; people: Persona[]; id: string }) {
  const plan = project.plans.find((p) => p.id === id);
  // Start's answer stays after the button goes (a started plan has no Start).
  const [note, setNote] = useState<string | null>(null);
  // Revise swaps the Done when and steps for their editor until Save or Cancel.
  const [revising, setRevising] = useState(false);
  if (!plan) return <Missing what="plan" />;
  const tasks = project.tasks.filter((t) => t.planId === plan.id && !t.withdrawn).sort((a, b) => a.order - b.order);
  const state = planState(plan, project.tasks);
  // A draft with no steps yet (an idea just promoted) gets its steps from Rowan's draft, not from Revise.
  const revisable = canRevise(plan) && tasks.length > 0;
  const editing = revising && revisable;
  const proposal = project.proposals.find((p) => p.id === plan.proposalId);
  const module = project.modules.find((m) => m.id === plan.moduleId);
  const from = plan.source?.kind === "governed-plan" ? plan.source.path : null;
  return (
    <>
      <div className="row">
        <span className="plan-pill" data-status={STATE_STATUS[state]}>{STATE_WORD[state]}</span>
        {module && <span className="t-label">{module.title}</span>}
      </div>
      <h2 className="t-title" style={{ margin: 0 }}>{plan.title}</h2>
      {plan.outcome && plan.outcome !== plan.title && <p style={{ margin: 0 }}>{plan.outcome}</p>}
      {from && <span className="t-small muted">{from}</span>}
      {!(plan.status === "done" && plan.closeout) && plan.leavesOut && plan.leavesOut.length > 0 && (
        <section className="stack" aria-label="Left out of this plan">
          <h3 className="t-label" style={{ margin: 0 }}>
            Left out of this plan
          </h3>
          <ul className="plan-checks">
            {plan.leavesOut.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {/* A done plan shows how it went; one running again (a step resumed) shows its Done when as before. */}
      {plan.status === "done" && plan.closeout && <Closeout slug={project.slug} closeout={plan.closeout} proposals={project.proposals} />}
      {editing && <PlanRevise slug={project.slug} plan={plan} tasks={project.tasks} onDone={() => setRevising(false)} />}
      {!editing && revisable && (
        <div className="row">
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setRevising(true)}>
            Revise
          </button>
          <span className="t-small muted grow">Edit, reorder or withdraw its steps and Done when checks.</span>
        </div>
      )}
      {!editing && !(plan.status === "done" && plan.closeout) && plan.acceptance && plan.acceptance.length > 0 && (
        <section className="stack" aria-label="Done when">
          <h3 className="t-label" style={{ margin: 0 }}>
            Done when
          </h3>
          {/* Plain bullets: nothing checks these yet, so nothing is drawn as met. */}
          <ul className="plan-checks">
            {plan.acceptance.map((check, i) => (
              <li key={i}>{check}</li>
            ))}
          </ul>
        </section>
      )}
      {!editing && tasks.length > 0 && (
        <h3 className="t-label" style={{ margin: 0 }}>
          Steps
        </h3>
      )}
      {!editing && <Route stops={tasks.map((t) => ({ status: taskStatus(t.status), title: t.title }))} label={plan.title} />}
      {/* Conditional, not [hidden]: .stack sets display:flex, which beats the hidden attribute. */}
      {!editing && (
        <ol className="stack" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Steps">
          {tasks.map((t) => (
            <li key={t.id}>
              <a className="node" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: t.id } })}>
                <StatusGlyph status={taskStatus(t.status)} size="md" />
                <span className="grow">{withoutCode(t.title)}</span>
                <span className="t-label" title={t.acceptance.join("\n")}>
                  {t.acceptance.length} <span className="sr-only">{t.acceptance.length === 1 ? "criterion" : "criteria"}</span>
                  <span aria-hidden="true">✓</span>
                </span>
                <Insignia persona={t.persona} size="md" people={people} />
              </a>
            </li>
          ))}
        </ol>
      )}
      {canStart(plan, state, project.tasks) && (
        <div className="stack">
          <StartButton project={project} plan={plan} onNote={setNote} />
          {!note && <span className="t-small muted">{startConsequence(project, plan)}</span>}
        </div>
      )}
      <QueueControls project={project} plan={plan} />
      {startBlock(plan, state, project.tasks) && (
        <p className="t-small muted" style={{ margin: 0 }}>
          {startBlock(plan, state, project.tasks)}
        </p>
      )}
      {/* A Start note is about the moment after Start: once the plan is done, stuck or needs you, its own state says more. */}
      {note && state !== "done" && state !== "stuck" && state !== "needs-you" && (
        <p className="t-small plan-note" role="status" style={{ margin: 0 }}>
          {note} <SettingsFix slug={project.slug} message={note} />
        </p>
      )}
      {proposal && (
        <a className="node" data-kind="proposal" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "proposal", id: proposal.id } })}>
          <span className="t-label">From idea</span>
          <span>{proposal.title}</span>
        </a>
      )}
    </>
  );
}

function ProposalSheet({ project, id }: { project: FullProject; id: string }) {
  const proposal = project.proposals.find((p) => p.id === id);
  const { run, busy, error } = useWrite();
  if (!proposal) return <Missing what="proposal" />;
  const module = project.modules.find((m) => m.id === proposal.moduleId);
  const status = proposalStatus(proposal.status);
  return (
    <>
      <div className="row">
        <StatusGlyph status={status} size="xl" label={`Proposal: ${proposal.status}`} />
        <div className="grow">
          <span className="t-label">{module?.title}</span>
          <h2 className="t-title">{proposal.title}</h2>
          <span className="t-label">{proposal.status === "exploring" ? "Exploring" : STATUS_WORD[status]}</span>
        </div>
      </div>
      <Markdown text={proposal.body} compact />
      {proposal.status === "exploring" && (
        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void run((s) => s.promoteProposal(project.slug, proposal.id)).then(
                (plan) => plan && go({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "plan", id: plan.id } })
              )
            }
          >
            Promote to plan
          </button>
          <span className="t-small">Makes a draft plan. Nothing starts until you approve it.</span>
        </div>
      )}
      {proposal.planId && (
        <a className="node" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "plan", id: proposal.planId } })}>
          <span className="t-label">Became plan</span>
          <span>{project.plans.find((p) => p.id === proposal.planId)?.title ?? proposal.planId}</span>
        </a>
      )}
      {error && <Failed error={error} />}
    </>
  );
}

function DocSheet({ slug, path }: { slug: string; path: string }) {
  const doc = useRead(`doc:${slug}:${path}`, (s) => s.doc(slug, path));
  if (!doc.data) return doc.state === "error" ? <Failed error={doc.error} /> : <Reading what={path} />;
  return (
    <>
      <div>
        <span className="t-label">{doc.data.path}</span>
        <h2 className="t-title">{doc.data.title}</h2>
        {doc.data.revision && (
          <p className="t-small" style={{ margin: 0 }}>
            {`Revision ${doc.data.revision.number}, sha256:${doc.data.revision.sha256.slice(0, 12)}${doc.data.revision.superseded ? ", superseded by a later revision" : ", the latest"}. Kept in the workspace, not in git.`}
          </p>
        )}
      </div>
      <Markdown text={doc.data.markdown.replace(/^#[ \t]+\S[^\n]*(?:\r?\n)+/, "")} />
    </>
  );
}
