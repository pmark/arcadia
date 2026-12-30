/**
 * The rover world without the graphics (docs/design/zen/rover-world.md, "The
 * list"): every fact the scene is drawn from, what each looks like out there,
 * and the same moves. A table where there is room for one, and one block for
 * each project where there isn't. It also stands in wherever the scene can't
 * be drawn.
 */
import { useEffect, useState } from "react";
import { href } from "../client/router.ts";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { MERGE, worldGroups, type Ask, type Rover, type World } from "./world.ts";
import { FACTS, factOf, looksLike, type FactKey } from "./worldRows.ts";

interface Moves {
  onOpen: (front: string) => void;
  onLater: (front: string) => void;
}

export function WorldList({ world, asked, released, maybeMore, handled, onOpen, onLater }: {
  world: World;
  /** How many things need the operator now. */
  asked: number;
  /** Releases that reached customers this week; null when no record says. */
  released: number | null;
  /** Some releases couldn't be read, so the count may be short. */
  maybeMore: boolean;
  /** What Arcadia settled without the operator since their last visit; null when nothing is on record. */
  handled: string | null;
} & Moves) {
  const wide = useMedia("(min-width: 75rem)");
  const working = world.rovers.reduce((n, rover) => n + rover.bots, 0);
  const moves = { onOpen, onLater };
  const groups = worldGroups(world.rovers);
  const names = new Map(world.rovers.map(({ slug, name }) => [slug, name]));
  return (
    <section className="world-list" aria-label="Every project, as a list">
      <div className="panel world-list-top">
        <dl className="world-counts">
          <Count n={asked} words={asked === 1 ? "needs you" : "need you"} />
          <Count n={working} words={working === 1 ? "agent working" : "agents working"} />
          {released !== null && <Count n={released} words="reached customers this week" />}
        </dl>
        {maybeMore && <p className="t-small world-note">Some releases couldn't be read, so there may be more.</p>}
        <dl className="world-facts">
          <Fact name="Arcadia's own work" scene="Not drawn">{world.weather.said}</Fact>
          {handled && <Fact name="Handled for you" scene="Not drawn">{handled}</Fact>}
          {(world.asks.length > 0 || world.pad.ready.length > 0) && (
            <Fact name="Belongs to no one project" scene="Home base, in the middle">
              <Asks asks={world.asks} {...moves} />
              <Changes titles={world.pad.ready.map(({ title }) => title)} />
            </Fact>
          )}
        </dl>
        {world.launch && <button type="button" className="btn" onClick={() => onOpen(MERGE)}>Review and merge</button>}
      </div>
      {world.guests.length > 0 && (
        <section className="panel world-list-top" aria-labelledby="world-guests">
          <h2 id="world-guests" className="t-heading">Working in no project here</h2>
          <ul className="world-asks">{world.guests.map(({ id, who, title }) => <li key={id}>{`${who}: ${title}`}</li>)}</ul>
        </section>
      )}
      {wide ? <Table groups={groups} names={names} {...moves} /> : <Blocks groups={groups} names={names} {...moves} />}
      <p className="t-small world-scenery">Everything else in the scene, such as craters, rocks and the far mountain, is only scenery.</p>
    </section>
  );
}

type Groups = ReturnType<typeof worldGroups>;

function Table({ groups, names, ...moves }: { groups: Groups; names: ReadonlyMap<string, string> } & Moves) {
  const now = new Date();
  return (
    <div className="panel world-table">
      <table>
        <thead>
          <tr>
            <th scope="col">Project</th>
            <th scope="col">Now<Look words="The rover" /></th>
            {FACTS.map(({ key, name, scene }) => <th key={key} scope="col">{name}<Look words={scene} /></th>)}
          </tr>
        </thead>
        {groups.map(({ name, rovers }) => (
          <tbody key={name}>
            <tr><th scope="rowgroup" colSpan={FACTS.length + 2} className="world-table-group">{name}</th></tr>
            {rovers.map((rover) => (
              <Scope key={rover.slug} kind="project" brand={rover.brand} as="tr">
                <th scope="row"><Name rover={rover} /></th>
                <td><Now rover={rover} names={names} {...moves} /></td>
                {FACTS.map(({ key }) => <td key={key}><Value rover={rover} fact={key} now={now} /></td>)}
              </Scope>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Blocks({ groups, names, ...moves }: { groups: Groups; names: ReadonlyMap<string, string> } & Moves) {
  const now = new Date();
  return groups.map(({ name, rovers }) => (
    <div key={name} className="world-blocks">
      <h2 className="t-small world-blocks-group">{name}</h2>
      {rovers.map((rover) => (
        <Scope key={rover.slug} kind="project" brand={rover.brand}>
          <section className="panel world-block" aria-label={rover.name}>
            <h3 className="t-heading"><Name rover={rover} /></h3>
            <Now rover={rover} names={names} {...moves} />
            <Facts rover={rover} now={now} />
          </section>
        </Scope>
      ))}
    </div>
  ));
}

/** Open: the goal and what waits to merge. The rest is one tap away, so a phone shows several projects at once. */
function Facts({ rover, now }: { rover: Rover; now: Date }) {
  const here = FACTS.filter(({ key }) => factOf(rover, key, now).length > 0);
  const first = here.filter(({ key }) => key === "goal" || key === "merge");
  const rest = here.filter((fact) => !first.includes(fact));
  const list = (facts: typeof here) => <dl className="world-facts">{facts.map(({ key, name, scene }) => <Fact key={key} name={name} scene={scene}><Value rover={rover} fact={key} now={now} /></Fact>)}</dl>;
  return (
    <>
      {first.length > 0 && list(first)}
      {rest.length > 0 && (
        <details className="world-more">
          <summary>{rest.length === 1 ? "One more fact" : `${rest.length} more facts`}<span className="sr-only">{` about ${rover.name}`}</span></summary>
          {list(rest)}
        </details>
      )}
    </>
  );
}

function Fact({ name, scene, children }: { name: string; scene: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{name}<Look words={scene} /></dt>
      <dd>{children}</dd>
    </div>
  );
}

/** What a fact looks like in the scene. */
const Look = ({ words }: { words: string }) => <span className="t-small world-look">{words}</span>;

function Name({ rover }: { rover: Rover }) {
  return (
    <a className="world-name" href={href({ name: "project", slug: rover.slug, tab: "map", sheet: null })}>
      <Mark brand={rover.brand} size="md" fallback={rover.name} decorative />
      <span>{rover.name}</span>
    </a>
  );
}

/** What the project is doing, and each thing it needs, with its own moves. */
function Now({ rover, names, ...moves }: { rover: Rover; names: ReadonlyMap<string, string> } & Moves) {
  return (
    <div className="world-now">
      {rover.state === "storm" || !rover.asks.length ? <p>{rover.said}</p> : null}
      <Asks asks={rover.asks} {...moves} />
      {rover.tied.length > 0 && <p className="t-small">{`The same thing holds up ${rover.tied.map((slug) => names.get(slug)).join(" and ")}, so one answer settles it.`}</p>}
      <Look words={looksLike(rover)} />
    </div>
  );
}

function Asks({ asks, onOpen, onLater }: { asks: readonly Ask[] } & Moves) {
  return asks.length > 0 && (
    <ul className="world-asks">
      {asks.map(({ key, title, exact, later, why }) => (
        <li key={key}>
          <span>{title}{later && <span className="t-small world-note"> You put it off.</span>}</span>
          {why && <span className="t-small world-note">{why}</span>}
          {exact && (
            <details className="record">
              <summary className="t-small">Exact words</summary>
              <code className="plain-command t-small" tabIndex={0}>{exact}</code>
            </details>
          )}
          <span className="row">
            <button type="button" className="btn" aria-label={`Open: ${title}`} onClick={() => onOpen(key)}>Open it</button>
            {!later && <button type="button" className="btn btn-quiet" aria-label={`Not now: ${title}`} onClick={() => onLater(key)}>Not now</button>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Value({ rover, fact, now }: { rover: Rover; fact: FactKey; now: Date }) {
  const said = factOf(rover, fact, now);
  if (!said.length) return <span className="world-note"><span aria-hidden="true">–</span><span className="sr-only">None</span></span>;
  return (
    <>
      {said.map((line) => <span key={line} className="world-line">{line}</span>)}
      {fact === "goal" && rover.total > 0 && <Steps done={rover.done} total={rover.total} />}
      {fact === "merge" && <Changes titles={rover.pad.ready.map(({ title }) => title)} />}
    </>
  );
}

const Changes = ({ titles }: { titles: readonly string[] }) => titles.length > 0 && <ul className="t-small world-changes">{titles.map((title, i) => <li key={i}>{title}</li>)}</ul>;

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => setMatches(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return matches;
}

function Count({ n, words }: { n: number; words: string }) {
  return (
    <div>
      <dt className="t-small">{words}</dt>
      <dd className="t-title">{n}</dd>
    </div>
  );
}

/** More steps than this are too thin to tell apart, so they are drawn as one bar. */
const SEGMENTS = 20;
/** The steps of the goal. The words beside it say the same, so it is hidden from a screen reader. */
function Steps({ done, total }: { done: number; total: number }) {
  if (total > SEGMENTS) return <span className="world-bar-steps" aria-hidden="true"><span data-done="" style={{ flexGrow: done }} /><span style={{ flexGrow: total - done }} /></span>;
  return <span className="world-bar-steps" aria-hidden="true">{Array.from({ length: total }, (_, i) => <span key={i} data-done={i < done ? "" : undefined} />)}</span>;
}
