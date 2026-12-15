import type { Persona, ProjectSummary } from "../contract/operator.ts";
import { WORK_HEADING, WORK_STATUS } from "../design/work.ts";
import { href } from "../client/router.ts";
import { sinceClock } from "../design/digest.ts";
import { ExtLink } from "./ExtLink.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

type Group = Pick<ProjectSummary, "slug" | "title" | "activeTasks">;

export function ActiveWork({ projects, people, single = false }: { projects: Group[]; people: Persona[]; single?: boolean }) {
  const groups = projects.filter((p) => p.activeTasks?.length);
  const items = groups.flatMap((p) => p.activeTasks ?? []);
  if (!items.length) return null;
  const running = items.filter((t) => t.state === "working").length;
  const stuck = items.filter((t) => t.state === "stuck").length;
  const waiting = items.length - running - stuck;
  const now = new Date();
  return (
    <details className="panel active-work" open={single}>
      <summary>
        <strong>Active work</strong>
        <span className="t-small"> {[running && `${running} running`, stuck && `${stuck} stuck`, waiting && `${waiting} awaiting merge`].filter(Boolean).join(" · ")}</span>
        {!single && <span className="t-small work-projects">{groups.map((p) => `${p.title} (${p.activeTasks?.length})`).join(" · ")}</span>}
      </summary>
      {groups.map(({ slug, title, activeTasks }) => (
        <div className="work-group" key={slug}>
          {!single && <a className="t-heading" href={href({ name: "project", slug, tab: "map", sheet: null })}>{title}</a>}
          {activeTasks?.map((task) => (
            <div className="work-item" key={task.id}>
              <StatusGlyph status={WORK_STATUS[task.state]} size="md" />
              <div>
                <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } })}>{task.title}</a>
                <div className="t-small">
                  {people.find((p) => p.id === task.persona)?.name ?? task.persona} · {WORK_HEADING[task.state]}
                  {task.startedAt && Number.isFinite(Date.parse(task.startedAt)) && ` · Started ${sinceClock(task.startedAt, now)}`}
                </div>
                {task.progress && task.progress.total > 0 && <div className="t-small">{task.progress.done} of {task.progress.total} done {task.progress.now && `· ${task.progress.now}`}</div>}
                {task.pending.map((url) => <ExtLink key={url} url={url} />)}
              </div>
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}
