/**
 * Everything (#/everything): one list of what needs the operator, what is
 * moving and what was finished lately, across every project. It stands in for hunting through Focus, Activity, Sessions, the brief
 * and Releases: those keep their addresses and hold the detail, one tap from
 * here.
 *
 * Its count is the home screen's own (views/one.ts `needCount` over the same
 * reads), so the two never show different numbers.
 */
import { useRead } from "../client/data.tsx";
import { href, type Place } from "../client/router.ts";
import { siteHref } from "../client/siteWaiting.ts";
import { ProjectGroups } from "../components/ProjectGroups.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { TapFold, TapRow } from "../components/TapRow.tsx";
import { askHref, priorityHref } from "../components/WorkPriority.tsx";
import type { ProjectSummary } from "../contract/operator.ts";
import { withNames } from "../contract/personaNames.ts";
import { agoWords, everythingWords, lately, moving, type Lately } from "../design/everything.ts";
import { withoutCode } from "../design/titles.ts";
import { frontProject, frontTitle, needCount, restWords, type Front } from "./one.ts";
import { OneCause } from "./One.tsx";
import { useLater, useOneFacts } from "./oneFacts.ts";

/** Rows shown before the rest fold away. */
const FIRST = 6;
/** What belongs to no one project. */
const NONE = "";

/** Where one tap on a request goes: the place it is answered. */
export function frontHref(front: Exclude<Front, { kind: "cause" }>): string {
  if (front.kind === "merge") return "#/merge";
  if (front.kind === "site") return siteHref(front.site.project);
  if (front.kind === "work") return priorityHref(front.work);
  return askHref(front.card.id);
}

export function EverythingPage() {
  const facts = useOneFacts();
  const [later, setLater] = useLater(facts);
  const releases = useRead("releases", (s) => s.releases?.() ?? Promise.resolve(null));
  const { portfolio, cards, fronts, held, ready, known, unsure } = facts;
  const now = Date.now();
  const projects = portfolio.data?.projects ?? [];
  const projectOf = (slug: string): ProjectSummary | null => projects.find((project) => project.slug === slug) ?? null;
  if (!ready) {
    const error = portfolio.state === "error" ? portfolio.error : cards.state === "error" ? cards.error : null;
    return <section className="zen next-step"><div className="panel stack"><h1 className="t-title">Everything</h1>{error ? <Failed error={error} /> : <Reading what="everything" />}</div></section>;
  }
  const asks = fronts.filter(({ key }) => !later.has(key));
  const put = fronts.filter(({ key }) => later.has(key));
  const at = moving(projects);
  const done = lately(projects, releases.data ?? null, now);
  const needs = needCount(fronts, later);
  return (
    <section className="zen next-step everything" aria-labelledby="everything">
      <header className="panel stack todo-head">
        <h1 id="everything" className="t-display zen-sentence">Everything</h1>
        <p className="zen-line" aria-busy={!known || undefined}>{everythingWords(needs, at.length, known ? restWords(portfolio.data!, put.length, held.length, unsure) : "Checking what needs you.")}</p>
        {unsure && needs > 0 && <p className="t-small">Arcadia couldn't check everything, so there may be more than this.</p>}
      </header>
      <Stale read={portfolio} />
      <Stale read={cards} />
      {fronts.length + held.length > 0 && (
        <Part id="everything-needs" title="Needs you">
          <Requests fronts={asks} projects={projects} projectOf={projectOf} onLater={(key) => { setLater(new Set([...later, key])); document.getElementById("everything-needs")?.focus(); }} />
          {put.length > 0 && <TapFold title={`You put off ${put.length}`}><Requests fronts={put} projects={projects} projectOf={projectOf} /></TapFold>}
          {held.length > 0 && (
            <TapFold title={`${held.length} ${held.length === 1 ? "waits" : "wait"} for something else first`}>
              <ProjectGroups items={held} projectOf={projectOf} keyOf={({ id }) => id}>{(card) => <TapRow to={askHref(card.id)}>{withNames(withoutCode(card.title))}</TapRow>}</ProjectGroups>
            </TapFold>
          )}
        </Part>
      )}
      {at.length > 0 && (
        <Part id="everything-moving" title="Moving now">
          <Some items={at} more="moving">
            {(items) => (
              <ProjectGroups items={items} projectOf={projectOf} keyOf={({ id }) => id}>
                {(task) => (
                  <TapRow to={href({ name: "project", slug: task.project, tab: "map", sheet: { kind: "task", id: task.id } })}>
                    <Two what={withNames(withoutCode(task.title))} fact={task.says(now)} />
                  </TapRow>
                )}
              </ProjectGroups>
            )}
          </Some>
        </Part>
      )}
      {done.length > 0 && (
        <section className="panel tap-rows" aria-label="Finished lately">
          <TapFold title={`${done.length} finished lately`}>
          <Some items={done} more="finished">
            {(items) => (
              <ProjectGroups items={items} projectOf={(slug) => projectOf(slug) ?? made(slug, done)} keyOf={({ id }) => id}>
                {(item) => (
                  <TapRow to={doneHref(item)}>
                    <Two what={withNames(withoutCode(item.title))} fact={`${item.reached ? "Reached customers" : "Finished"} ${agoWords(item.at, now)}`} />
                  </TapRow>
                )}
              </ProjectGroups>
            )}
          </Some>
          </TapFold>
        </section>
      )}
      <section className="panel tap-rows" aria-label="More detail">
        <ul className="next-list">
          {DETAIL.map(([title, says, place]) => <li key={title}><TapRow to={href(place)}><Two what={title} fact={says} /></TapRow></li>)}
        </ul>
      </section>
    </section>
  );
}

/** The screens this one stands in for. */
const DETAIL: readonly [string, string, Place][] = [
  ["Focus board", "Every step, and what you set aside", { name: "board", step: null, home: "full" }],
  ["Agent sessions", "Every session, its tokens and handoffs", { name: "sessions", tab: "overview" }],
  ["Activity history", "The last week, by project and agent", { name: "activity" }],
  ["Releases", "What reached customers, week by week", { name: "releases" }],
  ["Velocity", "Delivery over time", { name: "velocity" }],
  ["Today's brief", "The day in a few sentences, or read aloud", { name: "brief" }]
];

const doneHref = (item: Lately) => item.reached ? href({ name: "releases" }) : href({ name: "project", slug: item.project, tab: "map", sheet: { kind: "task", id: item.taskId! } });

/** What it is, and one quiet fact under it. */
const Two = ({ what, fact }: { what: string; fact: string }) => <><span>{what}</span><span className="t-small world-note">{fact}</span></>;

/** A product that isn't one of the projects is still named. */
const made = (slug: string, done: readonly Lately[]) => ({ slug, title: done.find(({ project }) => project === slug)?.product ?? slug, brand: null });

function Part({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return <section className="panel stack brief-group" aria-labelledby={id}><h2 className="t-title" id={id} tabIndex={-1}>{title}</h2>{children}</section>;
}

/** The first few, and the rest in a fold. */
function Some<T>({ items, more, children }: { items: readonly T[]; more: string; children: (items: readonly T[]) => React.ReactNode }) {
  const first = items.length > FIRST + 1 ? items.slice(0, FIRST) : items;
  const rest = items.slice(first.length);
  return <>{children(first)}{rest.length > 0 && <TapFold title={`${rest.length} more ${more}`}>{children(rest)}</TapFold>}</>;
}

function Requests({ fronts, projects, projectOf, onLater }: { fronts: readonly Front[]; projects: ProjectSummary[]; projectOf: (slug: string) => ProjectSummary | null; /** "Not now"; left out for what was put off already. */ onLater?: (key: string) => void }) {
  const rows = fronts.map((front) => ({ front, project: frontProject(front) ?? NONE }));
  // Several requests with one cause are answered once, here: no single one of them says what stopped them all.
  const row = ({ front }: { front: Front }) => front.kind === "cause" ? (
    <TapFold title={withNames(frontTitle(front))}>
      <OneCause inList cause={front.cause} projects={projects} projectOf={(slug) => (slug ? projectOf(slug) : null)} onLater={onLater && (() => onLater(front.key))} />
    </TapFold>
  ) : <TapRow to={frontHref(front)}>{withNames(frontTitle(front))}</TapRow>;
  const shared = rows.filter(({ project }) => project === NONE);
  const own = rows.filter(({ project }) => project !== NONE);
  return (
    <>
      {shared.length > 0 && <ul className="next-list">{shared.map((item) => <li key={item.front.key}>{row(item)}</li>)}</ul>}
      {own.length > 0 && <Some items={own} more="need you">{(items) => <ProjectGroups items={items} projectOf={projectOf} keyOf={({ front }) => front.key}>{row}</ProjectGroups>}</Some>}
    </>
  );
}
