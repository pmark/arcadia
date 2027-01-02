/**
 * Sessions (#/sessions): every agent session of the last day or week, live
 * from Arcadia's own records, as an Overview, a List and a Map.
 *
 * The Overview answers what an operator asks: what needs me, what is stuck,
 * what got done, where the effort went, what is worth fixing, and which
 * sessions took over from which. The operator never manages a session, so
 * nothing here starts, stops or hands off one.
 *
 * Accessible: one h1, a summary sentence first; the table's headings say how
 * it is sorted; the Map is a picture of what the List says in words.
 */
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DecisionCard, ProjectSummary, SessionRow, SessionsHours, SessionsView, YourStep } from "../contract/operator.ts";
import type { FlowPr } from "../contract/prFlow.ts";
import { useRead } from "../client/data.tsx";
import { usePrFlow } from "../client/prFlow.ts";
import { href, type SessionsTab } from "../client/router.ts";
import { ActivityItem, ProjectMark } from "../components/ActivityItem.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { withNames } from "../contract/personaNames.ts";
import { glanceSpan, spanWords } from "../design/activity.ts";
import { needsYouNow, portfolioSteps, stepsNeedingYou } from "../design/attention.ts";
import { MAP_LIMIT, sessionMap, type MapNode } from "../design/sessionMap.ts";
import { ROW_STATUS, count, effortByProject, forProject, groupRows, handoffStatus, handoffTokenWords, handoffWords, isTimed, matches, prNumber, prUrl, sessionsSummary, sizeWords, sortRows, spentMs, stateWords, timeWords, tokenWords, viewFrom, whoWords, worthFixing, type SessionGroup, type SessionSort } from "../design/sessions.ts";
import { withoutCode } from "../design/titles.ts";
import { WORK_STATUS } from "../design/work.ts";
import { plainTitle } from "./one.ts";

const TABS: [SessionsTab, string][] = [["overview", "Overview"], ["list", "List"], ["map", "Map"]];
/** Rows a section shows before "Show N more". */
const FIRST = 5;
const LIST_FIRST = 50;

interface Ctx { view: SessionsView; now: number; projects: ProjectSummary[]; titleOf: (slug: string) => string; nameOf: (persona: string) => string }
interface Need { key: string; project: string; title: string; ask: string; since: string | null; href: string; outside?: boolean }

export function SessionsPage({ tab, open }: { tab: SessionsTab; open?: string }) {
  const [hours, setHours] = useState<SessionsHours>(24);
  const [project, setProject] = useState("");
  const clock = useClock();
  // The link's session is gone to once: changing a filter draws the list again, and must keep the operator where they are.
  const arrived = useRef<string | null>(null);
  const read = useRead(`sessions:${hours}`, (s) => s.allSessions?.(hours) ?? Promise.resolve(null));
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const people = useRead("personas", (s) => s.personas());
  const { view: flow } = usePrFlow();
  const projects = portfolio.data?.projects ?? [];
  const view = useMemo(() => (read.data ? forProject(read.data, project) : null), [read.data, project]);
  const names = new Map((read.data?.projects ?? []).map((p) => [p.slug, p.title]));
  const titleOf = (slug: string) => names.get(slug) ?? (slug || "Outside any Project");
  const nameOf = (id: string) => people.data?.find((p) => p.id === id)?.name ?? id.charAt(0).toUpperCase() + id.slice(1);
  const needs = needsOf(cards.data ?? [], portfolioSteps(portfolio.data), flow.prs).filter((n) => !project || n.project === project);
  const working = view?.sessions.filter((s) => s.state === "working").length ?? 0;
  const knowsNeeds = cards.data && portfolio.data;
  const ctx = view && { view, now: Math.max(clock, Date.parse(view.asOf)), projects, titleOf, nameOf };
  return (
    <div className="activity-page sessions-page stack-group">
      <header className="panel stack activity-head">
        <h1 className="t-title">Sessions</h1>
        {view && knowsNeeds && <p>{sessionsSummary(working, needs.length, view.stuck.length)}</p>}
        <div className="sessions-controls">
          <nav className="seg" aria-label="Views">
            {TABS.map(([name, label]) => <a key={name} className="seg-item" href={href({ name: "sessions", tab: name })} aria-current={tab === name ? "page" : undefined}>{label}</a>)}
          </nav>
          <fieldset className="activity-filters grow">
            <legend className="sr-only">Filter sessions</legend>
            <Choice label="Project" value={project} onChange={setProject} options={[["", "All Projects"], ...(read.data?.projects ?? []).map((p): [string, string] => [p.slug, p.title])]} />
            <Choice label="Period" value={String(hours)} onChange={(v) => setHours(v === "168" ? 168 : 24)} options={[["24", "Last 24 hours"], ["168", "Last 7 days"]]} />
          </fieldset>
        </div>
      </header>
      {!ctx ? (
        <div className="panel">
          {read.state === "error" ? <Failed error={read.error} /> : read.state === "ready" ? <p className="muted">This host doesn't read every session yet. Update Arcadia to see them.</p> : <Reading what="sessions" />}
        </div>
      ) : (
        <>
          <Stale read={read} />
          {tab === "overview" ? <Overview {...ctx} needs={knowsNeeds ? needs : null} /> : tab === "list" ? <List key={open} {...ctx} start={open} arrived={arrived} /> : ctx.view.sessions.length ? <SessionMapView {...ctx} /> : <div className="panel"><p className="muted">No session in this time.</p></div>}
          <Coverage view={ctx.view} />
        </>
      )}
    </div>
  );
}

/** Each half minute, so "4 min" stays true between reads. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The one rule for what needs the operator (design/attention.ts), and the pull requests that wait on them. */
function needsOf(cards: DecisionCard[], steps: YourStep[], prs: FlowPr[]): Need[] {
  return [
    ...cards.filter(needsYouNow).map((c): Need => ({ key: c.id, project: c.project, title: withNames(plainTitle(c.title)), ask: "Answer", since: c.createdAt, href: href({ name: "board", step: null, focus: { kind: "card", id: c.id } }) })),
    ...stepsNeedingYou(cards, steps).map((s): Need => ({ key: `${s.project}/${s.taskId}`, project: s.project, title: s.title, ask: "Your step", since: null, href: href({ name: "board", step: null, focus: { kind: "step", id: s.code } }) })),
    ...prs.filter((p) => p.owner === "operator").map((p): Need => ({ key: `${p.repo}#${p.number}`, project: p.project ?? "", title: p.title, ask: p.stage === "stale" ? "Merge or archive" : "Merge", since: p.since, href: p.url, outside: true }))
  ].sort((a, b) => (b.since ?? "").localeCompare(a.since ?? ""));
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <label className="activity-filter">
      <span className="t-label">{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
      </select>
    </label>
  );
}

function Section({ id, title, count: n, children }: { id: string; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="panel stack activity-section" aria-labelledby={id}>
      <div className="row activity-section-head">
        <h2 id={id} className="t-heading grow">{title}</h2>
        {n !== undefined && n > 0 && <span className="t-small muted">{n.toLocaleString("en-US")}</span>}
      </div>
      {children}
    </section>
  );
}

/** The first few rows, and the rest on request. */
function Rows<T>({ items, first = FIRST, children }: { items: T[]; first?: number; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, first);
  return (
    <>
      <ul className="activity-rows">{shown.map(children)}</ul>
      {items.length > shown.length && <button type="button" className="btn btn-quiet activity-more" onClick={() => setAll(true)}>Show {(items.length - shown.length).toLocaleString("en-US")} more</button>}
    </>
  );
}

function PrLink({ pr }: { pr: string }) {
  return <a className="btn btn-quiet" href={prUrl(pr)} target="_blank" rel="noreferrer">Open {prNumber(pr)}</a>;
}
const TaskLink = ({ project, id }: { project: string; id: string }) => <a className="btn btn-quiet" href={href({ name: "project", slug: project, tab: "map", sheet: { kind: "task", id } })}>Open the task</a>;

function Overview({ needs, ...ctx }: Ctx & { needs: Need[] | null }) {
  const { view, now, projects, titleOf } = ctx;
  const projectOf = (slug: string) => projects.find((p) => p.slug === slug) ?? null;
  const fix = worthFixing(view);
  const effort = effortByProject(view, now);
  const most = effort[0]?.ms || 1;
  const nothing = view.releases.length + view.finishedPrs.length + view.finishedTasks.length === 0;
  return (
    <>
      <Section id="sessions-needs" title="Needs you" count={needs?.length}>
        {!needs ? <Reading what="what needs you" /> : needs.length === 0 ? <p className="muted">Nothing is waiting on you.</p> : (
          <Rows items={needs}>
            {(n) => (
              <li key={n.key} className="activity-item">
                <a className="activity-item-line sessions-link" href={n.href} {...(n.outside ? { target: "_blank", rel: "noreferrer" } : {})}>
                  <StatusGlyph status={WORK_STATUS["needs-you"]} size="md" />
                  <span className="step-line">
                    {projectOf(n.project) && <ProjectMark project={projectOf(n.project)!} />}
                    <span className="step-title">{withoutCode(n.title)}</span>{" "}
                    {n.project && <span className="t-small step-latest">{titleOf(n.project)}</span>}
                  </span>
                  <span className="t-small muted activity-glance">{n.ask}</span>
                  <span className="chevron" aria-hidden="true" />
                </a>
              </li>
            )}
          </Rows>
        )}
      </Section>
      {view.stuck.length > 0 && (
        <Section id="sessions-stuck" title="Stuck, with no agent on it" count={view.stuck.length}>
          <Rows items={view.stuck}>
            {(s) => (
              <li key={s.key}>
                <ActivityItem group="sessions-stuck" status="failed" statusWord="Stuck" project={projectOf(s.project)} projectTitle={titleOf(s.project)} title={withoutCode(s.title)} glance={glanceSpan(s.since, now)}>
                  <p>{withNames(s.why)}</p>
                  <div className="activity-links">
                    {s.taskId && <TaskLink project={s.project} id={s.taskId} />}
                    {s.pr && <PrLink pr={s.pr} />}
                  </div>
                </ActivityItem>
              </li>
            )}
          </Rows>
        </Section>
      )}
      <Section id="sessions-done" title="What got done">
        {nothing && <p className="muted">Nothing finished in this time.</p>}
        {(view.releases.length > 0 || view.tracked.length > 0) && (
          <Fold title={view.releases.length ? `${count(view.releases.length, "release")} reached customers` : "No release reached customers"} empty={view.releases.length === 0}>
            {view.releases.map((r) => (
              <li key={`${r.project}${r.product}${r.at}`}>{r.link && /^https:\/\//.test(r.link) ? <a href={r.link} target="_blank" rel="noreferrer">{r.product}</a> : r.product}, {glanceSpan(r.at, now)} ago</li>
            ))}
          </Fold>
        )}
        {view.finishedPrs.length > 0 && (
          <Fold title={`${count(view.finishedPrs.length, "pull request")} passed review and closed`}>
            {view.finishedPrs.map((p) => <li key={p.pr}><a href={prUrl(p.pr)} target="_blank" rel="noreferrer">{p.title}</a> <span className="muted">{titleOf(p.project)}</span></li>)}
          </Fold>
        )}
        {view.finishedTasks.length > 0 && (
          <Fold title={`${count(view.finishedTasks.length, "task")} finished`}>
            {view.finishedTasks.map((t) => <li key={`${t.project}/${t.taskId}`}><a href={href({ name: "project", slug: t.project, tab: "map", sheet: { kind: "task", id: t.taskId } })}>{withoutCode(t.title)}</a> <span className="muted">{titleOf(t.project)}</span></li>)}
          </Fold>
        )}
      </Section>
      <Section id="sessions-effort" title="Where the effort went">
        {effort.length === 0 ? <p className="muted">No agent worked in this time.</p> : (
          <table className="sessions-table">
            <thead><tr><th scope="col">Project</th><th scope="col" className="num">Agent time</th><th scope="col" className="num">New input</th><th scope="col" className="num">Output</th><th scope="col" className="num wide-only">PRs done</th></tr></thead>
            <tbody>
              {effort.map((e) => (
                <tr key={e.project}>
                  <th scope="row"><span>{titleOf(e.project)}</span><span className="sessions-bar" style={{ inlineSize: `${Math.max(1, (e.ms / most) * 100)}%` }} aria-hidden="true" /></th>
                  <td className="num">{e.ms > 0 && timeWords(e.ms)}</td><td className="num">{e.counted && tokenWords(e.input)}</td><td className="num">{e.counted && tokenWords(e.output)}</td><td className="num wide-only">{e.prs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section id="sessions-handoffs" title="Handoffs" count={view.handoffs.length}>
        {view.handoffs.length === 0 ? <p className="muted">No session took over from another in this time.</p> : (
          <Rows items={view.handoffs}>
            {(h) => (
              <li key={h.key}>
                <ActivityItem group="sessions-handoffs" status={handoffStatus(h).status} statusWord={handoffStatus(h).word} project={projectOf(h.project)} projectTitle={titleOf(h.project)} title={withoutCode(h.title)} glance={glanceSpan(h.at, now)}>
                  <p>{handoffStatus(h).word}, <time dateTime={h.at}>{new Date(h.at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</time>.</p>
                  <p>{handoffWords(h)}</p>
                  <p className="t-small muted">{handoffTokenWords(h)}</p>
                  {h.taskId && <div className="activity-links"><TaskLink project={h.project} id={h.taskId} /></div>}
                </ActivityItem>
              </li>
            )}
          </Rows>
        )}
      </Section>
      {fix.length > 0 && (
        <Section id="sessions-fix" title="Worth fixing">
          {fix.map((f) => <div key={f.key} className="stack sessions-fix"><h3 className="t-body">{f.title}</h3><p className="t-small muted">{f.detail}</p></div>)}
        </Section>
      )}
    </>
  );
}

/** One line that opens on what it counts. */
function Fold({ title, empty = false, children }: { title: string; empty?: boolean; children: ReactNode }) {
  if (empty) return <p className="muted">{title}.</p>;
  return (
    <details className="activity-item">
      <summary className="activity-item-line">
        <StatusGlyph status="done" size="md" />
        <span>{title}</span>
        <span aria-hidden="true" />
        <span className="chevron" aria-hidden="true" />
      </summary>
      <ul className="activity-detail sessions-links t-small">{children}</ul>
    </details>
  );
}

function List({ start, arrived, ...ctx }: Ctx & { /** The session a link asked for. */ start?: string; arrived: { current: string | null } }) {
  const { view, now, titleOf } = ctx;
  const [words, setWords] = useState("");
  const [kind, setKind] = useState("");
  const [group, setGroup] = useState<SessionGroup>("");
  const [sort, setSort] = useState<{ by: SessionSort; down: boolean }>({ by: "active", down: true });
  // A review gets another id once it ends, so a link to one under way finds that pull request's latest.
  const find = () => {
    if (!start) return null;
    const pr = /^review:(.+#\d+)@/.exec(start)?.[1];
    const newest = sortRows(view.sessions, "active", true, { from: viewFrom(view), now, titleOf });
    const at = newest.findIndex((s) => s.id === start);
    const found = at >= 0 || !pr ? at : newest.findIndex((s) => s.kind === "review" && s.pr === pr);
    return { id: newest[found]?.id ?? null, at: found };
  };
  const [asked, setAsked] = useState(find);
  const [limit, setLimit] = useState(Math.max(LIST_FIRST, (asked?.at ?? 0) + 1));
  const [open, setOpen] = useState<string | null>(asked?.id ?? null);
  const table = useRef<HTMLTableElement>(null);
  // What the page had at first may be a little old: a session that comes with a later read still opens.
  useEffect(() => {
    if (!asked || asked.id) return;
    const later = find();
    if (!later?.id) return;
    setAsked(later);
    setLimit((was) => Math.max(was, later.at + 1));
    setOpen((was) => was ?? later.id);
  }, [view]);
  useEffect(() => {
    if (!start || !asked?.id || arrived.current === start) return;
    arrived.current = start;
    const at = table.current?.querySelector<HTMLElement>('.sessions-open[aria-expanded="true"]');
    at?.scrollIntoView({ block: "center" });
    at?.focus({ preventScroll: true });
  }, [start, arrived, asked]);
  const query = useDeferredValue(words);
  const from = viewFrom(view);
  const rows = sortRows(view.sessions.filter((s) => (!kind || s.kind === kind) && matches(s, query)), sort.by, sort.down, { from, now, titleOf });
  const groups = groupRows(rows, group, titleOf);
  const columns: [SessionSort, string, string?][] = [["title", "Session"], ["project", "Project", "wide-only"], ["state", "State", "wide-only"], ["active", "Last active", "num"], ["time", "Agent time", "num wide-only"], ["input", "New input", "num wide-only"], ["output", "Output", "num wide-only"]];
  const choose = (by: SessionSort) => setSort((s) => ({ by, down: s.by === by ? !s.down : !["title", "project", "state"].includes(by) }));
  let left = limit;
  return (
    <section className="panel stack activity-section" aria-labelledby="sessions-list">
      <div className="row activity-section-head">
        <h2 id="sessions-list" className="t-heading grow">All sessions</h2>
        <span className="t-small muted" role="status">{rows.length.toLocaleString("en-US")}</span>
      </div>
      <div className="activity-filters">
        <label className="activity-filter"><span className="t-label">Search</span><input className="field" type="search" value={words} onChange={(e) => setWords(e.target.value)} /></label>
        <Choice label="Kind" value={kind} onChange={setKind} options={[["", "Every kind"], ["worker", "Workers"], ["review", "Code reviews"], ["conversation", "Conversations"], ["direct", "Opened by hand"]]} />
        <Choice label="Group by" value={group} onChange={(v) => setGroup(v as SessionGroup)} options={[["", "Nothing"], ["project", "Project"], ["work", "Shared work"], ["state", "State"]]} />
        <div className="phone-only"><Choice label="Sort by" value={sort.by} onChange={(v) => setSort({ by: v as SessionSort, down: !["title", "project", "state"].includes(v) })} options={columns.map(([by, label]): [string, string] => [by, label])} /></div>
      </div>
      {asked && !asked.id && <p className="muted" role="status">The session you asked for isn't in this time.</p>}
      {rows.length === 0 ? <p className="muted">No session matches.</p> : (
        <table ref={table} className="sessions-table sessions-list">
          <thead>
            <tr>{columns.map(([by, label, cls]) => (
              <th key={by} scope="col" className={cls} aria-sort={sort.by === by ? (sort.down ? "descending" : "ascending") : undefined}>
                <button type="button" onClick={() => choose(by)}>{label}{sort.by === by && <span aria-hidden="true">{sort.down ? " ↓" : " ↑"}</span>}</button>
              </th>
            ))}</tr>
          </thead>
          {groups.map((g) => {
            const shown = g.rows.slice(0, Math.max(0, left));
            left -= shown.length;
            if (!shown.length) return null;
            return (
              <tbody key={g.key || "all"}>
                {group && (
                  <tr className="sessions-group">
                    <th scope="colgroup" colSpan={4}>{withoutCode(g.title)} <span className="t-small muted">{count(g.rows.length, "session")}</span></th>
                    <td className="num wide-only">{g.rows.some(isTimed) && timeWords(g.rows.reduce((n, r) => n + spentMs(r, from, now), 0))}</td>
                    <td className="num wide-only">{g.rows.some((r) => r.tokens) && tokenWords(g.rows.reduce((n, r) => n + (r.tokens?.input ?? 0), 0))}</td>
                    <td className="num wide-only">{g.rows.some((r) => r.tokens) && tokenWords(g.rows.reduce((n, r) => n + (r.tokens?.output ?? 0), 0))}</td>
                  </tr>
                )}
                {shown.map((row) => <ListRow key={row.id} row={row} ctx={ctx} from={from} sort={sort.by} grouped={group === "work" && row.work?.title === row.title} open={open === row.id} toggle={() => setOpen(open === row.id ? null : row.id)} />)}
              </tbody>
            );
          })}
        </table>
      )}
      {rows.length > limit && <button type="button" className="btn btn-quiet activity-more" onClick={() => setLimit(limit + 200)}>Show {Math.min(200, rows.length - limit)} more</button>}
    </section>
  );
}

function ListRow({ row, ctx, from, sort, grouped, open, toggle }: { row: SessionRow; ctx: Ctx; from: number; sort: SessionSort; /** Its heading already says its title. */ grouped: boolean; open: boolean; toggle: () => void }) {
  const { now, titleOf, nameOf } = ctx;
  const spent = isTimed(row) ? timeWords(spentMs(row, from, now)) : "";
  const active = row.endedAt ? glanceSpan(row.endedAt, now) : "now";
  // A phone has room for one figure: the one the list is sorted by.
  const figure = { time: spent, input: row.tokens ? tokenWords(row.tokens.input) : "", output: row.tokens ? tokenWords(row.tokens.output) : "" }[sort as string] ?? active;
  return (
    <>
      <tr>
        <th scope="row">
          <button type="button" className="sessions-open" aria-expanded={open} onClick={toggle}>
            <StatusGlyph status={ROW_STATUS[row.state]} size="md" label={stateWords(row)} still={row.state !== "working"} />
            <span className="stack">
              <span className="sessions-title">{grouped ? whoWords(row, nameOf) : withoutCode(row.title)}</span>
              {!grouped && <span className="t-small muted">{whoWords(row, nameOf)}<span className="phone-only">, {titleOf(row.project)}</span></span>}
              {grouped && <span className="t-small muted phone-only">{stateWords(row)}</span>}
            </span>
          </button>
        </th>
        <td className="wide-only">{titleOf(row.project)}</td>
        <td className="wide-only">{stateWords(row)}</td>
        <td className="num"><span className="wide-only">{active}</span><span className="phone-only">{figure}</span></td>
        <td className="num wide-only">{spent}</td>
        <td className="num wide-only">{row.tokens ? tokenWords(row.tokens.input) : ""}</td>
        <td className="num wide-only">{row.tokens ? tokenWords(row.tokens.output) : ""}</td>
      </tr>
      {open && <tr className="sessions-detail"><td colSpan={7}><Details row={row} ctx={ctx} from={from} /></td></tr>}
    </>
  );
}

/** What one session was, in full, and what it took over from. */
function Details({ row, ctx, from }: { row: SessionRow; ctx: Ctx; from: number }) {
  const { view, now, titleOf, nameOf } = ctx;
  const handoff = view.handoffs.find((h) => h.to === row.id);
  const together = row.work ? view.sessions.filter((s) => s.work?.key === row.work!.key).length : 0;
  const ran = isTimed(row) ? timeWords((row.endedAt ? Date.parse(row.endedAt) : now) - Date.parse(row.startedAt)) : null;
  const facts = [
    `${whoWords(row, nameOf)} in ${titleOf(row.project)}`,
    stateWords(row),
    row.state === "working" && !isTimed(row) ? `open for ${spanWords(row.startedAt, now)}` : row.state === "working" ? `started ${spanWords(row.startedAt, now)} ago` : ran ? `ran ${ran}` : `last active ${spanWords(row.endedAt, now)} ago`
  ];
  return (
    <div className="stack t-small sessions-facts">
      <p>{facts.join(", ")}.</p>
      {row.summary && <p>{withNames(row.summary)}</p>}
      <p>{row.tokens ? `${tokenWords(row.tokens.input)} new input, ${tokenWords(row.tokens.cached)} reread from cache, ${tokenWords(row.tokens.output)} output tokens${row.kind === "conversation" && Date.parse(row.startedAt) < from ? " in this time" : ""}.` : view.counting ? "Its tokens are being counted." : "No token count was found for it."}</p>
      {row.size && <p>{sizeWords(row.size)}</p>}
      {handoff && <p>{handoffWords(handoff)} Handoff: {handoffStatus(handoff).word.toLowerCase()}. {handoffTokenWords(handoff)}</p>}
      {together > 1 && <p>{count(together, "session")} worked on {row.work!.title}.</p>}
      {(row.pr || (row.taskId && row.project)) && (
        <div className="activity-links">
          {row.taskId && row.project && <TaskLink project={row.project} id={row.taskId} />}
          {row.pr && <PrLink pr={row.pr} />}
        </div>
      )}
    </div>
  );
}

const ZOOMS = [1, 1.6, 2.5, 4];

function SessionMapView(ctx: Ctx) {
  const { view, now, titleOf } = ctx;
  const [tie, setTie] = useState<"work" | "project">("work");
  const [picked, setPicked] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth || 900, h: el.clientHeight || 600 }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const from = viewFrom(view);
  const places = useRef<{ tie: string; at: Map<string, { x: number; y: number }> }>({ tie: "", at: new Map() });
  // The layout moves only when a session comes, goes or changes its ties; a poll redraws nothing.
  const shape = view.sessions.slice(0, MAP_LIMIT).map((s) => `${s.id}${s.work?.key ?? ""}${s.project}`).join("|");
  const map = useMemo(() => sessionMap(view.sessions, tie, {
    titleOf, before: places.current.tie === tie ? places.current.at : undefined,
    radius: (row) => (row.state === "working" ? 9 : isTimed(row) ? Math.max(4, Math.min(14, 3 + Math.sqrt(spentMs(row, from, now) / 60_000))) : 6)
  }), [shape, tie]);
  useEffect(() => { places.current = { tie, at: new Map(map.nodes.map((n) => [n.id, n])) }; }, [map, tie]);
  const at = useMemo(() => new Map(map.nodes.map((n) => [n.id, n])), [map]);
  const rows = useMemo(() => new Map(view.sessions.map((s) => [s.id, s])), [view]);
  const near = useMemo(() => (picked ? new Set([picked, ...map.links.flatMap((l) => (l.a === picked ? [l.b] : l.b === picked ? [l.a] : []))]) : null), [map, picked]);
  const chosen = picked ? at.get(picked) ?? null : null;
  const row = picked ? rows.get(picked) ?? null : null;
  const hidden = view.sessions.length - Math.min(view.sessions.length, MAP_LIMIT);
  // Names keep one size on the glass, however far the map is drawn in.
  const letter = (13 * Math.max(map.box.w / size.w, map.box.h / size.h)) / ZOOMS[zoom];
  return (
    <section className="panel stack activity-section" aria-labelledby="sessions-map">
      <div className="row activity-section-head sessions-map-head">
        <h2 id="sessions-map" className="t-heading grow">Map</h2>
        <span className="seg" role="group" aria-label="Tie sessions by">
          <button type="button" aria-pressed={tie === "work"} onClick={() => setTie("work")}>By shared work</button>
          <button type="button" aria-pressed={tie === "project"} onClick={() => setTie("project")}>By Project</button>
        </span>
        <span className="seg" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>−</button>
          <button type="button" aria-label="Zoom in" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>+</button>
        </span>
      </div>
      <p className="t-small muted">{tie === "work" ? "A big cluster is one plan or pull request that took many sessions." : "Each dot is a session, tied to its Project."} Bigger dots ran longer. Choose one to read it; the List says all of this in words.{hidden ? ` The oldest ${hidden.toLocaleString("en-US")} are left out.` : ""}</p>
      <div className="sessions-map-frame" ref={frame}>
        <svg className="sessions-map" style={{ inlineSize: `${ZOOMS[zoom] * 100}%`, blockSize: `${ZOOMS[zoom] * 100}%` }} viewBox={`${map.box.x} ${map.box.y} ${map.box.w} ${map.box.h}`} role="img" aria-label={`${count(Math.min(view.sessions.length, MAP_LIMIT), "session")} tied ${tie === "work" ? "by the work they share" : "to their Projects"}`}
          onClick={(e) => setPicked((e.target as Element).closest("[data-node]")?.getAttribute("data-node") ?? null)}>
          {map.links.map((l) => {
            const [a, b] = [at.get(l.a)!, at.get(l.b)!];
            return <line key={`${l.a} ${l.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-dim={near && l.a !== picked && l.b !== picked ? "" : undefined} />;
          })}
          {map.nodes.map((n) => <Dot key={n.id} node={n} row={rows.get(n.id)} dim={!!near && !near.has(n.id)} />)}
          {map.nodes.filter((n) => n.kind === "project").map((n) => <text key={n.id} x={n.x} y={n.y + n.r + letter} fontSize={letter} data-dim={near && !near.has(n.id) ? "" : undefined}>{n.label}</text>)}
        </svg>
      </div>
      <div aria-live="polite">
        {row ? <div className="sessions-picked stack"><h3 className="t-body">{withoutCode(row.title)}</h3><Details row={row} ctx={ctx} from={from} /></div>
          : chosen ? <p>{withoutCode(chosen.label)}: {count(chosen.kind === "project" ? view.sessions.filter((s) => `project:${s.project}` === chosen.id).length : chosen.sessions, "session")}.</p> : null}
      </div>
    </section>
  );
}

function Dot({ node: n, row, dim }: { node: MapNode; row?: SessionRow; dim: boolean }) {
  const status = row && ROW_STATUS[row.state];
  const props = { "data-node": n.id, "data-kind": n.kind, "data-dim": dim ? "" : undefined, style: status ? { fill: `var(--color-status-${status})` } : undefined };
  const title = <title>{row ? `${withoutCode(row.title)}: ${stateWords(row)}` : n.label}</title>;
  // Shape as well as colour: what needs someone is a triangle, what was sent back a square.
  if (row && (row.state === "waiting" || row.state === "failed")) return <path {...props} d={`M${n.x} ${n.y - n.r}L${n.x + n.r} ${n.y + n.r * 0.8}L${n.x - n.r} ${n.y + n.r * 0.8}Z`}>{title}</path>;
  if (n.kind === "work" || row?.state === "changes") return <rect {...props} x={n.x - n.r * 0.85} y={n.y - n.r * 0.85} width={n.r * 1.7} height={n.r * 1.7}>{title}</rect>;
  return <circle {...props} cx={n.x} cy={n.y} r={n.r}>{title}</circle>;
}

/** What the numbers leave out, folded: read once, then known. */
function Coverage({ view }: { view: SessionsView }) {
  const uncounted = view.sessions.filter((s) => !s.tokens && s.state !== "working").length - view.counting;
  const untracked = view.projects.length - view.tracked.length;
  return (
    <details className="panel activity-earlier">
      <summary className="activity-item-line activity-fold">
        <span>{view.counting ? `Counting tokens for ${count(view.counting, "more session")}. ` : ""}What this leaves out</span>
        <span className="chevron" aria-hidden="true" />
      </summary>
      <ul className="activity-gaps t-small">
        {view.gaps.map((gap) => <li key={gap}>{gap}</li>)}
        {untracked > 0 && view.tracked.length > 0 && <li>Releases are recognized for {view.tracked.length} of {count(view.projects.length, "Project")}.</li>}
        {uncounted > 0 && <li>{count(uncounted, "session")} left no token count, so the totals are at least what they say.</li>}
        <li>New input leaves out text reread from cache. Agent time covers workers and code reviews.</li>
      </ul>
    </details>
  );
}
