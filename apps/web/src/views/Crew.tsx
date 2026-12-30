import { withoutCode } from "../design/titles.ts";
import { useId, useMemo, useRef, useState } from "react";
import type { Persona, PersonaId } from "../contract/operator.ts";
import { STATUS_WORD, taskStatus } from "../design/status.ts";
import { Insignia } from "../components/Insignia.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { href } from "../client/router.ts";
import { crewGraph, isOpen } from "./crewGraph.ts";
import type { FullProject } from "./Project.tsx";

/**
 * Who's on this Project. Compact: one row per persona holding work, with the
 * idle ones folded behind "N on call". Expanded: the same crew as a ring
 * around the lead, each persona with its count; tap one to list its tasks.
 */
export function Crew({ project, people }: { project: FullProject; people: Persona[] }) {
  const [graph, setGraph] = useState(false);
  const [idleShown, setIdleShown] = useState(false);
  const open = project.tasks.filter(isOpen);
  const holding = (id: string) => open.filter((t) => t.persona === id);
  const order = [...people].sort((a, b) => holding(b.id).length - holding(a.id).length);
  const busy = order.filter((p) => holding(p.id).length > 0);
  const idle = order.filter((p) => holding(p.id).length === 0);

  return (
    <div className="stack">
      <div className="row crew-head">
        <span className="t-label">{busy.length ? `${busy.length} at work` : "Nobody at work"}</span>
        <span className="grow" />
        <button type="button" className="btn btn-quiet" aria-pressed={graph} onClick={() => setGraph(!graph)}>
          {graph ? "List" : "Graph"}
        </button>
      </div>
      {graph ? (
        <CrewGraphView project={project} people={people} />
      ) : (
        <>
          {busy.map((p) => (
            <PersonaRow key={p.id} persona={p} people={people} project={project} />
          ))}
          {idle.length > 0 && (
            <button type="button" className="btn btn-quiet crew-idle" aria-expanded={idleShown} onClick={() => setIdleShown(!idleShown)} title={idle.map((p) => p.name).join(", ")}>
              <span className="row-tight" aria-hidden="true">
                {idle.slice(0, 5).map((p) => (
                  <Insignia key={p.id} persona={p.id} size="sm" />
                ))}
              </span>
              <span>{idleShown ? "Hide" : `${idle.length} on call`}</span>
            </button>
          )}
          {idleShown && idle.map((p) => <PersonaRow key={p.id} persona={p} people={people} project={project} idle />)}
        </>
      )}
    </div>
  );
}

function PersonaRow({ persona: p, people, project, idle = false }: { persona: Persona; people: Persona[]; project: FullProject; idle?: boolean }) {
  const holding = project.tasks.filter(isOpen).filter((t) => t.persona === p.id);
  return (
    <div className="persona panel-sunken" data-idle={idle || undefined}>
      <Insignia persona={p.id} size="lg" plate people={people} />
      <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
        <div className="row">
          <span className="t-heading">{p.name}</span>
          <span className="t-label">{p.title}</span>
        </div>
        <span className="t-small clip-line" title={p.purpose}>
          {p.purpose}
        </span>
        {holding.length > 0 && (
          <div className="row-tight" role="group" aria-label={`${holding.length} open ${holding.length === 1 ? "task" : "tasks"}`}>
            {holding.map((t) => (
              <a key={t.id} className="crew-task" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: t.id } })} title={withoutCode(t.title)}>
                <StatusGlyph status={taskStatus(t.status)} size="sm" label={withoutCode(t.title)} />
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Rows shown when a persona is opened; the rest wait behind "N more". */
const FIRST = 5;

function CrewGraphView({ project, people }: { project: FullProject; people: Persona[] }) {
  const g = useMemo(() => crewGraph(people, project.tasks), [people, project.tasks]);
  const [chosen, setChosen] = useState<PersonaId | null>(null);
  const [all, setAll] = useState(false);
  const at = new Map(g.nodes.map((n) => [n.persona, n]));
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const found = chosen ? at.get(chosen) : undefined;
  // A persona whose work all finished on a refresh has nothing left to list.
  const picked = found && found.tasks.length > 0 ? found : undefined;
  const listId = useId();
  const total = g.nodes.reduce((n, x) => n + x.tasks.length, 0);
  const summary =
    total === 0
      ? "Nobody is at work right now"
      : `${g.nodes
          .filter((n) => n.tasks.length > 0)
          .map((n) => `${name(n.persona)} ${n.tasks.length} open`)
          .join(", ")}`;
  const list = useRef<HTMLUListElement>(null);
  return (
    <div className="stack">
      <div className="crew-graph panel-sunken" role="group" aria-label={summary}>
        <svg className="crew-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {g.edges.map((e) => {
            const a = at.get(e.from)!;
            const b = at.get(e.to)!;
            return <line key={`${e.from}-${e.to}`} x1={a.x * 100} y1={a.y * 100} x2={b.x * 100} y2={b.y * 100} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
        {g.nodes.map((n) => {
          const face = (
            <>
              <span className="crew-plate">
                <Insignia persona={n.persona} size="lg" plate people={people} />
                {n.tasks.length > 0 && (
                  <span className={n.status === "attention" ? "crew-count nav-badge" : "crew-count"} aria-hidden="true">
                    {n.tasks.length}
                  </span>
                )}
              </span>
              <span className="t-label">{name(n.persona)}</span>
            </>
          );
          const style = { left: `${n.x * 100}%`, top: `${n.y * 100}%` };
          if (n.tasks.length === 0)
            return (
              <span key={n.persona} className="crew-node crew-persona" style={style} data-lead={n.lead || undefined} data-above={n.above || undefined}>
                {face}
              </span>
            );
          const on = chosen === n.persona;
          return (
            <button
              key={n.persona}
              type="button"
              className="crew-node crew-persona"
              style={style}
              data-lead={n.lead || undefined}
              data-above={n.above || undefined}
              aria-expanded={on}
              aria-controls={on ? listId : undefined}
              aria-label={`${name(n.persona)}, ${n.tasks.length} open, ${STATUS_WORD[n.status]}`}
              onClick={() => {
                setChosen(on ? null : n.persona);
                setAll(false);
              }}
            >
              {face}
            </button>
          );
        })}
        {total === 0 && <span className="crew-graph-empty t-small" aria-hidden="true">Nobody is at work right now</span>}
      </div>
      {picked && (
        <ul ref={list} id={listId} className="crew-held stack" aria-label={`${name(picked.persona)}'s open tasks`}>
          {(all ? picked.tasks : picked.tasks.slice(0, FIRST)).map((t) => (
            <li key={t.id}>
              <a className="crew-held-row" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: t.id } })}>
                <StatusGlyph status={taskStatus(t.status)} size="sm" />
                <span className="clip-line">{withoutCode(t.title)}</span>
              </a>
            </li>
          ))}
          {!all && picked.tasks.length > FIRST && (
            <li>
              <button
                type="button"
                className="btn btn-quiet crew-more"
                onClick={() => {
                  setAll(true);
                  // This button leaves with the click: hand focus to the first row it uncovered.
                  requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>("a")[FIRST]?.focus());
                }}
              >
                {picked.tasks.length - FIRST} more
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
