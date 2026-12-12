import type { Persona } from "../contract/operator.ts";
import { taskStatus } from "../design/status.ts";
import { Insignia } from "../components/Insignia.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import type { FullProject } from "./Project.tsx";

/** Who's on this Project: each persona's insignia and what they hold now. */
export function Crew({ project, people }: { project: FullProject; people: Persona[] }) {
  const open = project.tasks.filter((t) => t.status !== "done" && t.status !== "skipped");
  const order = [...people].sort((a, b) => open.filter((t) => t.persona === b.id).length - open.filter((t) => t.persona === a.id).length);
  return (
    <div className="stack">
      {order.map((p) => {
        const holding = open.filter((t) => t.persona === p.id);
        return (
          <div key={p.id} className="persona panel-sunken" style={{ opacity: holding.length ? 1 : "var(--state-stale)" }}>
            <Insignia persona={p.id} size="lg" plate people={people} />
            <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
              <div className="row">
                <span className="t-heading">{p.name}</span>
                <span className="t-label">{p.title}</span>
              </div>
              <span className="t-small clip-line" title={p.purpose}>{p.purpose}</span>
              {holding.length > 0 && (
                <div className="row-tight" aria-label={`${holding.length} open tasks`}>
                  {holding.map((t) => (
                    <StatusGlyph key={t.id} status={taskStatus(t.status)} size="sm" label={t.title} />
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
