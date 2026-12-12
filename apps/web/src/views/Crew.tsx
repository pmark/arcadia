import { useEffect, useMemo, useState } from "react";
import type { Persona } from "../contract/operator.ts";
import { taskStatus } from "../design/status.ts";
import { Insignia } from "../components/Insignia.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { href } from "../client/router.ts";
import { crewGraph, isOpen } from "./crewGraph.ts";
import type { FullProject } from "./Project.tsx";

// Same break as app.css's phone rules, in em so it reads the root type size.
const PHONE = "(max-width: 43.75em)";

/**
 * Who's on this Project. Compact: one row per persona holding work, with the
 * idle ones folded behind "N on call". Expanded: the same crew as a
 * force-directed graph, lead in the middle, tasks around whoever holds them.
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
          <div className="row-tight" aria-label={`${holding.length} open tasks`}>
            {holding.map((t) => (
              <a key={t.id} className="crew-task" href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: t.id } })} title={t.title}>
                <StatusGlyph status={taskStatus(t.status)} size="sm" label={t.title} />
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function usePhone() {
  const [phone, setPhone] = useState(() => typeof matchMedia !== "undefined" && matchMedia(PHONE).matches);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const m = matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return phone;
}

function CrewGraphView({ project, people }: { project: FullProject; people: Persona[] }) {
  const phone = usePhone();
  const aspect = phone ? 0.8 : 1;
  const g = useMemo(() => crewGraph(people, project.tasks, aspect), [people, project.tasks, aspect]);
  const at = new Map(g.nodes.map((n) => [n.id, n]));
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const busy = g.nodes.filter((n) => n.kind === "persona");
  const summary = `Crew graph: ${busy.map((n) => (n.kind === "persona" ? name(n.persona) : "")).join(", ")}; ${g.nodes.length - busy.length} open tasks.`;
  return (
    <div className="crew-graph panel-sunken" data-phone={phone || undefined} role="group" aria-label={summary}>
      <svg className="crew-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {g.edges.map((e) => {
          const a = at.get(e.from)!;
          const b = at.get(e.to)!;
          return <line key={`${e.from}-${e.to}`} data-kind={e.kind} x1={a.x * 100} y1={a.y * 100} x2={b.x * 100} y2={b.y * 100} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      {g.nodes.map((n) =>
        n.kind === "persona" ? (
          <span key={n.id} className="crew-node crew-persona" style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }}>
            <Insignia persona={n.persona} size="lg" plate people={people} />
            <span className="t-label">{name(n.persona)}</span>
          </span>
        ) : (
          <a
            key={n.id}
            className="crew-node crew-task"
            style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }}
            href={href({ name: "project", slug: project.slug, tab: "map", sheet: { kind: "task", id: n.task.id } })}
            title={`${n.task.title} (${name(n.task.persona)})`}
          >
            <StatusGlyph status={taskStatus(n.task.status)} size="sm" label={`${n.task.title}, held by ${name(n.task.persona)}`} />
          </a>
        )
      )}
      {busy.length <= 1 && g.edges.length === 0 && <span className="crew-graph-empty t-small">Nobody else is at work right now.</span>}
    </div>
  );
}
