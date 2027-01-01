/**
 * Agents now (docs/design/zen/README.md, "Agents now"): who is at work this
 * minute and what stopped last, live, on Zen and in the rover world's list.
 * Each row opens that session on the Sessions screen, which has the rest.
 * Plain words only, and nothing to manage.
 */
import type { ProjectSummary, SessionGlance } from "../contract/operator.ts";
import { href } from "../client/router.ts";
import { useSessionsNow } from "../client/sessionsNow.ts";
import { glanceSpan } from "../design/activity.ts";
import { ROW_STATUS, stateWords } from "../design/sessions.ts";
import { plainTitle } from "../views/one.ts";
import { zenProjectName, zenWords } from "../views/zen.ts";
import { Mark } from "./Mark.tsx";
import { Scope } from "./Scope.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

/** Rows that fit a phone without scrolling past them; the Sessions screen has every one. */
const AT_WORK = 4;
const RECENT = 3;

const KIND: Record<SessionGlance["kind"], string> = { worker: "Building", review: "Checking a change", conversation: "A conversation", direct: "Opened by hand" };

/** `late`: the last look failed, so it says what was so, not what is. */
export function agentsLine(working: number, late = false): string {
  if (late) return working === 0 ? "No agent was working" : `${working} ${working === 1 ? "agent was" : "agents were"} working`;
  return working === 0 ? "No agent is working right now" : `${working} ${working === 1 ? "agent is" : "agents are"} working now`;
}

/** What it is doing, or what came of it and when. */
function doing(row: SessionGlance, now: number): string {
  const span = glanceSpan(row.at, now);
  const long = span && span !== "now" ? ` for ${span}` : "";
  // A conversation is open for days: how long says nothing about what it does now.
  if (row.state === "working") return row.kind === "conversation" ? "Answering now" : `${stateWords(row)}${long}`;
  if (row.state === "open") return `Quiet${long}`;
  if (row.state === "waiting") return `${stateWords(row)}${long}`;
  return `${row.state === "settled" ? "Stopped" : stateWords(row)}${span ? (span === "now" ? " just now" : ` ${span} ago`) : ""}`;
}

function Row({ row, projects, now }: { row: SessionGlance; projects: readonly ProjectSummary[]; now: number }) {
  const project = projects.find(({ slug }) => slug === row.project);
  const title = zenWords(plainTitle(row.title), projects) ?? KIND[row.kind];
  return (
    <li>
      <a className="agents-row" href={href({ name: "sessions", tab: "list", open: row.id })}>
        <span aria-hidden="true"><StatusGlyph status={ROW_STATUS[row.state]} size="md" still={row.state !== "working"} /></span>
        <span className="agents-words">
          <span className="agents-title">{title}</span>
          <span className="t-small agents-where">
            {project && <Scope kind="project" brand={project.brand}><Mark brand={project.brand} size="sm" fallback={project.title} project={project.slug} decorative /></Scope>}
            <span>{[project ? zenProjectName(project, projects) : "", doing(row, now)].filter(Boolean).join(". ")}</span>
          </span>
        </span>
        <span className="chevron" aria-hidden="true" />
      </a>
    </li>
  );
}

/** `only`: the rover world already lists who is at work, so there it shows only what stopped last. */
export function AgentsNow({ projects, only, panel = false }: { projects: readonly ProjectSummary[]; only?: "recent"; panel?: boolean }) {
  const { data, state, now } = useSessionsNow();
  // One fixed id for each place it stands in: both can be on the page at once.
  const heading = only ? "agents-recent" : "agents-now";
  if (state === "off") return null;
  const atWork = only ? [] : data?.now.slice(0, AT_WORK) ?? [];
  const more = only || !data ? 0 : data.working - atWork.length;
  const recent = data?.recent.slice(0, RECENT) ?? [];
  const list = (rows: SessionGlance[], label: string) => <ul className="agents-rows" aria-label={label}>{rows.map((row) => <Row key={row.id} row={row} projects={projects} now={now} />)}</ul>;
  return (
    <section className={`stack agents-now${panel ? " panel zen-panel" : ""}`} aria-labelledby={heading}>
      <div className="spread agents-head">
        {only ? <h3 id={heading} className="t-heading">Recent</h3>
          : <h2 id={heading} className="t-heading">{data ? agentsLine(data.working, state === "late") : state === "late" ? "Agents" : "Looking for agents"}</h2>}
        <a className="btn btn-quiet" href={href({ name: "sessions", tab: "overview" })}>All sessions</a>
      </div>
      {state === "late" && <p className="t-small" role="status">{data ? "Arcadia couldn't check just now. This is from its last look." : "Arcadia can't check on them right now."}</p>}
      {atWork.length > 0 && list(atWork, "At work")}
      {more > 0 && <a className="btn btn-quiet agents-more" href={href({ name: "sessions", tab: "list" })}>{more} more at work</a>}
      {recent.length > 0 && (
        <>
          {!only && <h3 className="t-small agents-sub">Recent</h3>}
          {list(recent, "Recent")}
        </>
      )}
      {only && data && recent.length === 0 && <p className="t-small">Nothing in the last day.</p>}
    </section>
  );
}
