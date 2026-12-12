import { useState } from "react";
import type { LoopModule, Persona } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { href, type Sheet } from "../client/router.ts";
import { isBlocked, planStatus, proposalStatus, rollUp, taskStatus } from "../design/status.ts";
import { Insignia } from "../components/Insignia.tsx";
import { Route } from "../components/Route.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import type { FullProject } from "./Project.tsx";
import { FULL_SCOPE } from "../client/labs.ts";

const UNFILED = "__unfiled";

/**
 * Containment as nesting (DESIGN.md §5): module → proposal / plan → task.
 * Each plan is a route of its tasks; proposals are dashed, still ideas.
 */
export function ProjectMap({ project, people, current }: { project: FullProject; people: Persona[]; current: Sheet }) {
  const [adding, setAdding] = useState<string | null>(null);
  // Plans and proposals not filed under a module yet get a place of their own.
  // Beta 1 leaves proposals out: the map shows plans and their tasks only (labs.ts FULL_SCOPE).
  const unfiled = project.plans.some((p) => !p.moduleId) || (FULL_SCOPE && project.proposals.some((p) => !p.moduleId && p.status === "exploring"));
  const modules: LoopModule[] = unfiled ? [...project.modules, { id: UNFILED, title: "Unfiled" }] : project.modules;
  return (
    <div className="stack-group">
      {modules.map((m) => (
        <ModuleNode key={m.id} module={m} project={project} people={people} current={current} adding={adding === m.id} onAdd={(v) => setAdding(v ? m.id : null)} />
      ))}
      <QuickTask slug={project.slug} />
    </div>
  );
}

function ModuleNode({
  module: m,
  project,
  people,
  current,
  adding,
  onAdd
}: {
  module: LoopModule;
  project: FullProject;
  people: Persona[];
  current: Sheet;
  adding: boolean;
  onAdd: (v: boolean) => void;
}) {
  const plans = project.plans.filter((p) => (p.moduleId ?? UNFILED) === m.id).sort((a, b) => a.priority - b.priority);
  const proposals = FULL_SCOPE ? project.proposals.filter((p) => (p.moduleId ?? UNFILED) === m.id && p.status === "exploring") : [];
  const moduleTasks = project.tasks.filter((t) => plans.some((p) => p.id === t.planId));
  const status = rollUp(plans.map((pl) => planStatus(pl.status, project.tasks.filter((t) => t.planId === pl.id))));
  const byId = new Map(project.tasks.map((t) => [t.id, t]));
  const isCurrent = (kind: string, id: string) => current?.kind === kind && current.id === id;

  return (
    <section className="module" aria-label={`Module ${m.title}`}>
      <div className="row">
        <StatusGlyph status={moduleTasks.length || plans.length ? status : "idle"} size="md" />
        <h3 className="t-heading grow">{m.title}</h3>
        {FULL_SCOPE && (
          <button type="button" className="btn btn-quiet" onClick={() => onAdd(!adding)} aria-expanded={adding} title="New proposal in this module">
            <PlusGlyph />
            <span className="sr-only">New proposal</span>
          </button>
        )}
      </div>
      <div className="indent stack">
        {plans.map((pl) => {
          const tasks = project.tasks.filter((t) => t.planId === pl.id).sort((a, b) => a.order - b.order);
          return (
            <div key={pl.id} className="stack">
              <a className="node" data-kind="plan" aria-current={isCurrent("plan", pl.id)} href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "plan", id: pl.id } })}>
                <StatusGlyph status={planStatus(pl.status, tasks)} size="md" />
                <span className="grow">{pl.title}</span>
                {pl.status === "draft" && <span className="t-label">Draft</span>}
              </a>
              {/* One task whose row shows below needs no route; with no row to show, the route is the only progress mark. */}
              {(tasks.length > 1 || (tasks.length === 1 && (pl.status === "done" || tasks[0].status === "done" || tasks[0].status === "skipped"))) && (
                <div style={{ paddingInline: "var(--space-inset-control)" }}>
                  <Route stops={tasks.map((t) => ({ status: taskStatus(t.status), title: t.title }))} label={pl.title} />
                </div>
              )}
              {pl.status !== "done" && (
                <div className="indent stack" style={{ gap: 0 }}>
                  {tasks
                    .filter((t) => t.status !== "done" && t.status !== "skipped")
                    .map((t) => (
                      <a
                        key={t.id}
                        className="node"
                        data-kind="task"
                        aria-current={isCurrent("task", t.id)}
                        href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: t.id } })}
                      >
                        <StatusGlyph status={isBlocked(t, byId) ? "blocked" : taskStatus(t.status)} size="md" />
                        <span className="grow t-small" style={{ color: "var(--color-ink-primary)" }}>
                          {t.title}
                        </span>
                        <Insignia persona={t.persona} size="md" people={people} />
                      </a>
                    ))}
                </div>
              )}
            </div>
          );
        })}
        {proposals.map((pr) => (
          <a
            key={pr.id}
            className="node"
            data-kind="proposal"
            aria-current={isCurrent("proposal", pr.id)}
            href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "proposal", id: pr.id } })}
          >
            <StatusGlyph status={proposalStatus(pr.status)} size="md" label="Proposal, exploring" />
            <span className="grow">{pr.title}</span>
            <span className="t-label">Idea</span>
          </a>
        ))}
        {adding && <NewProposal slug={project.slug} moduleId={m.id === UNFILED ? null : m.id} onDone={() => onAdd(false)} />}
        {plans.length === 0 && proposals.length === 0 && !adding && <p className="t-small muted" style={{ margin: 0 }}>Nothing here yet.</p>}
      </div>
    </section>
  );
}

function NewProposal({ slug, moduleId, onDone }: { slug: string; moduleId: string | null; onDone: () => void }) {
  const { run, busy, error } = useWrite();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  return (
    <form
      className="panel-sunken stack"
      onSubmit={(e) => {
        e.preventDefault();
        void run((s) => s.addProposal(slug, { moduleId, title: title.trim(), body: body.trim() || title.trim() })).then((r) => r && onDone());
      }}
    >
      <input className="field" placeholder="The idea, in a line" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Proposal title" autoFocus />
      <textarea className="field" rows={3} placeholder="Why, and what good looks like (optional)" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Proposal body" />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy || !title.trim()}>
          Save idea
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
      {error && <p className="t-small" role="alert">{error.message}</p>}
    </form>
  );
}

export function QuickTask({ slug }: { slug: string }) {
  const { run, busy, error } = useWrite();
  const [line, setLine] = useState("");
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        const v = line.trim();
        if (!v) return;
        // Clear only if the field still holds what was sent; a newer draft stays.
        void run((s) => s.addTask(slug, v)).then((r) => r && setLine((cur) => (cur.trim() === v ? "" : cur)));
      }}
    >
      <input className="field grow" placeholder="Quick task, one line" value={line} onChange={(e) => setLine(e.target.value)} aria-label="Quick task" />
      <button type="submit" className="btn" disabled={busy || !line.trim()} aria-label="Add task">
        <PlusGlyph />
      </button>
      {error && <span className="t-small" role="alert">{error.message}</span>}
    </form>
  );
}

export function PlusGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3 V13 M3 8 H13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
