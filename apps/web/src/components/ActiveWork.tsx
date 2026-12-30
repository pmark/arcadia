import { withoutCode } from "../design/titles.ts";
import { useEffect, useRef, useState } from "react";
import type { Persona, ProjectSummary } from "../contract/operator.ts";
import { WORK_HEADING, WORK_STATUS } from "../design/work.ts";
import { href } from "../client/router.ts";
import { sinceClock } from "../design/digest.ts";
import { ExtLink } from "./ExtLink.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

type Group = Pick<ProjectSummary, "slug" | "title" | "activeTasks">;

/**
 * Work under way. In one Project's room it starts open, and folds while a
 * request waits for the operator (`waiting` > 0) so the request is what
 * shows first; the summary keeps its counts and says why it folded, and the
 * operator can still open it. Once they open or close it by hand, their
 * choice stands until they leave the room.
 */
export function ActiveWork({ projects, people, single = false, waiting: asks = 0 }: { projects: Group[]; people: Persona[]; single?: boolean; waiting?: number }) {
  const want = single && asks === 0;
  const [open, setOpen] = useState(want);
  const byHand = useRef(false);
  useEffect(() => {
    if (!byHand.current) setOpen(want);
  }, [want]);
  const groups = projects.filter((p) => p.activeTasks?.length);
  const items = groups.flatMap((p) => p.activeTasks ?? []);
  if (!items.length) return null;
  const running = items.filter((t) => t.state === "working").length;
  const stuck = items.filter((t) => t.state === "stuck").length;
  const waiting = items.length - running - stuck;
  const now = new Date();
  return (
    <details
      className="panel active-work"
      open={open}
      data-folded={single && asks > 0 && !open ? "" : undefined}
      onToggle={(e) => {
        const shown = e.currentTarget.open;
        if (shown === open) return;
        byHand.current = true;
        setOpen(shown);
      }}
    >
      <summary>
        <strong>Active work</strong>
        <span className="t-small work-counts"> {[running && `${running} working`, stuck && `${stuck} stuck`, waiting && `${waiting} awaiting merge`].filter(Boolean).join(" · ")}</span>
        {/* On a phone the words give way to a glyph and a count each, so the row stays one line; the words stay for listeners. */}
        <span className="t-small work-glyphs" aria-hidden="true">
          {([["working", running], ["stuck", stuck], ["review", waiting]] as const).filter(([, n]) => n > 0).map(([state, n]) => (
            <span className="row-tight" key={state} title={`${n} ${WORK_HEADING[state].toLowerCase()}`}>
              <StatusGlyph status={WORK_STATUS[state]} size="sm" still />
              {n}
            </span>
          ))}
        </span>
        {single && asks > 0 && !open && (
          <span className="t-small active-work-why">
            {" "}
            · Folded: {asks} {asks === 1 ? "request waits" : "requests wait"} for you below
          </span>
        )}
        {!single && <span className="t-small work-projects">{groups.map((p) => `${p.title} (${p.activeTasks?.length})`).join(" · ")}</span>}
      </summary>
      {groups.map(({ slug, title, activeTasks }) => (
        <div className="work-group" key={slug}>
          {!single && <a className="t-heading" href={href({ name: "project", slug, tab: "map", sheet: null })}>{title}</a>}
          {activeTasks?.map((task) => (
            <div className="work-item" key={task.id}>
              <StatusGlyph status={WORK_STATUS[task.state]} size="md" />
              <div>
                <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: task.id } })}>{withoutCode(task.title)}</a>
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
