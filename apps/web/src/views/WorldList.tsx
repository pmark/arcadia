/**
 * The rover world without the graphics (docs/design/zen/rover-world.md, "The
 * list"): the operator's next best step, then every fact the scene is drawn
 * from, what each looks like out there, and the same moves. One card holds every
 * project, a row each: what it wants or does now, and how far its goal is. The
 * row opens to the rest. Where there is room, a button sets them out as a table.
 * It also stands in wherever the scene can't be drawn.
 */
import type { FlowPr } from "../contract/prFlow.ts";
import type { Cover } from "./cover.ts";
import { useEffect, useState } from "react";
import { href } from "../client/router.ts";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import type { NextSteps } from "../../../../src/loop/nextStep.ts";
import type { ProjectSummary } from "../contract/operator.ts";
import { HomeStep } from "./HomeStep.tsx";
import { Chevron } from "../components/Chevron.tsx";
import { MERGE, worldGroups, type Ask, type Rover, type World } from "./world.ts";
import { FACTS, factOf, looksLike, type FactKey } from "./worldRows.ts";

interface Moves {
  onOpen: (front: string) => void;
  onLater: (front: string) => void;
}

/** Requests at one project before the rest fold away. */
const SHOWN = 2;
/** Merged changes named before the rest are counted. */
const NAMED = 3;
/** A request with technical words is still named by them in a row, where "It needs you" would say nothing. Longer ones wait for "Exact words" on the screen it opens. */
const SHORT_EXACT = 120;

export function WorldList({ world, asked, next, projects, live, released, maybeMore, handled, stuck, onFix, old, onOld, onRovers, onOpen, onLater }: {
  world: World;
  /** How many things need the operator now. */
  asked: number;
  /** The shared order, with the next best step; null from a host that has none. */
  next: NextSteps | null;
  projects: ProjectSummary[];
  /** What is shown is current, so it can be acted on. */
  live: boolean;
  /** Releases that reached customers this week; null when no record says. */
  released: number | null;
  /** Some releases couldn't be read, so the count may be short. */
  maybeMore: boolean;
  /** What Arcadia settled without the operator since their last visit; null when nothing is on record. */
  handled: string | null;
  /** A change nobody is on, which the operator can send someone to; null when there is none. */
  stuck: Cover | null;
  onFix: (pr: FlowPr) => void;
  /** Changes that sat too long, which the operator decides about. */
  old: number;
  onOld: () => void;
  /** Back to the scene; null where it can't be drawn. */
  onRovers: (() => void) | null;
} & Moves) {
  const wide = useMedia("(min-width: 75rem)");
  const [table, setTable] = useState(false);
  const working = world.rovers.reduce((n, rover) => n + rover.bots, 0);
  const moves = { onOpen, onLater };
  const groups = worldGroups(world.rovers);
  const names = new Map(world.rovers.map(({ slug, name }) => [slug, name]));
  const pads = [world.pad, ...world.rovers.map(({ pad }) => pad)];
  const ready = world.launch ? pads.flatMap((pad) => pad.ready.filter(({ phase }) => !phase)) : [];
  // The old changes have their own row beside the finished ones, so they aren't asked about again below.
  const loose = world.asks.filter(({ key }) => key !== MERGE);
  const landed = pads.flatMap((pad) => pad.landed.map(({ title }) => title.replace(/[.\s]+$/, "")));
  // With a step on top and a count on each row, what needs the operator is already said.
  const counts = [
    !next && asked > 0 && `${asked} ${asked === 1 ? "thing needs" : "things need"} you.`,
    working > 0 && `${working} ${working === 1 ? "agent is" : "agents are"} working.`,
    released !== null && released > 0 && `${maybeMore ? `At least ${released}` : released} ${released === 1 ? "release" : "releases"} reached customers this week.`
  ].filter(Boolean).join(" ");
  return (
    <section className="world-list" aria-label="Every project, as a list">
      {next && world.unchecked && <p className="panel world-block">Arcadia couldn't check everything. It keeps trying, and there may be more than this.</p>}
      {next && <HomeStep next={next} projects={projects} live={live} />}
      {(world.launch || old > 0) && (
        <div className="panel tap-rows">
          {world.launch && (
            <button type="button" className="tap-row" onClick={() => onOpen(MERGE)}>
              <span className="grow world-two">
                <span>{ready.length > 1 ? `Review and merge ${ready.length} finished changes` : ready.length === 1 ? "Review and merge a finished change" : "See the changes on their way"}</span>
                {ready.length > 0 && <span className="t-small world-note">{named(ready.map(({ title }) => title))}</span>}
              </span>
              <Chevron open={false} />
            </button>
          )}
          {old > 0 && <button type="button" className="tap-row" aria-haspopup="dialog" onClick={onOld}><span className="grow">{old === 1 ? "Decide what to do with an old change" : `Decide what to do with ${old} old changes`}</span><Chevron open={false} /></button>}
        </div>
      )}
      {stuck?.fix && (
        <section className="panel world-block" aria-labelledby="world-stuck">
          <h2 id="world-stuck" className="t-title">{stuck.title}</h2>
          <p>{stuck.said}</p>
          <button type="button" className="btn btn-large" disabled={!live} onClick={() => onFix(stuck.fix!)}>{stuck.fix.stage === "needs-fix" ? "Fix it" : "Try again"}</button>
        </section>
      )}
      {loose.length > 0 && (
        <section className="panel world-block" aria-labelledby="world-home">
          <h2 id="world-home" className="t-title">For no one project</h2>
          <Requests asks={loose} onOpen={onOpen} />
        </section>
      )}
      {wide && table ? <Table groups={groups} names={names} {...moves} /> : <Projects groups={groups} names={names} {...moves} />}
      {world.guests.length > 0 && (
        <section className="panel world-block" aria-labelledby="world-guests">
          <h2 id="world-guests" className="t-heading">Working in no project here</h2>
          <ul className="world-asks">{world.guests.map(({ id, who, title }) => <li key={id}>{`${who}: ${title}`}</li>)}</ul>
        </section>
      )}
      <section className="panel world-block" aria-labelledby="world-today">
        <h2 id="world-today" className="t-title">Everything else</h2>
        {counts && <p>{counts}</p>}
        {maybeMore && !released && <p>Some releases couldn't be read.</p>}
        {handled && <p>{handled}</p>}
        {landed.length > 0 && <p>{`Merged since you last looked: ${named(landed)}.`}</p>}
        <p>{world.weather.said}</p>
        <div className="row row-wrap">
          <a className="btn" href={href({ name: "everything" })}>See everything</a>
          {wide && <button type="button" className="btn" onClick={() => setTable(!table)}>{table ? "Show as a list" : "Show as a table"}</button>}
          {onRovers && <button type="button" className="btn" onClick={onRovers}>Back to the rovers</button>}
        </div>
      </section>
    </section>
  );
}

/** The first few by name, and how many more. */
const named = (titles: readonly string[]) => `${titles.slice(0, NAMED).join(", ")}${titles.length > NAMED ? `, and ${titles.length - NAMED} more` : ""}`;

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

/** Every project in one card, a row each, whatever needs the operator first. A row opens to its requests, the way into it, and how it's going. */
function Projects({ groups, names, onOpen }: { groups: Groups; names: ReadonlyMap<string, string> } & Moves) {
  const now = new Date();
  const rovers = groups.flatMap((group) => group.rovers);
  return rovers.length > 0 && (
    <section className="panel world-block" aria-labelledby="world-projects">
      <h2 id="world-projects" className="t-title">Your projects</h2>
      <ul className="world-projects">
        {rovers.map((rover) => (
          <Scope key={rover.slug} as="li" kind="project" brand={rover.brand}>
            <Fold title={<>
              <Mark brand={rover.brand} size="lg" fallback={rover.name} project={rover.slug} decorative />
              <span className="grow world-two">
                <span className="t-heading">{rover.name}</span>
                <span className="t-small world-note" data-you={rover.you && !rover.later ? "" : undefined}>{lineOf(rover)}</span>
                {rover.done > 0 && rover.state !== "arrived" && <Steps done={rover.done} total={rover.total} />}
              </span>
            </>}>
              {rover.state === "storm" && rover.asks.length > 0 && <p>{rover.said}</p>}
              <Requests asks={rover.asks} onOpen={onOpen} />
              {rover.tied.length > 0 && <p className="t-small world-note">{tiedWords(rover, names)}</p>}
              <a className="btn" href={roomHref(rover)}>{`Go to ${rover.name}`}</a>
              <Fold title={<>How it's going<span className="sr-only">{` at ${rover.name}`}</span></>}><Facts rover={rover} now={now} /></Fold>
            </Fold>
          </Scope>
        ))}
      </ul>
    </section>
  );
}

/** One short line for a project: how much it wants from the operator, or what it is doing. The requests themselves are a tap away. */
function lineOf({ asks, said, state }: Rover): string {
  const waiting = asks.filter(({ later }) => !later).length;
  if (state === "storm" || !asks.length) return said;
  return waiting === 0 ? "You put it off." : waiting === 1 ? "One thing for you" : `${waiting} things for you`;
}

/** One row until it's wanted (DESIGN.md §5a, Folds). */
function Fold({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="world-more" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="tap-row"><span className="row grow">{title}</span><Chevron open={open} /></summary>
      <div className="world-inside">{children}</div>
    </details>
  );
}

/** What needs the operator, a row each. The row opens it on the one calm screen, where it is answered or put off. */
function Requests({ asks, onOpen }: { asks: readonly Ask[]; onOpen: Moves["onOpen"] }) {
  const row = ({ key, title, exact, later, why }: Ask) => (
    <li key={key}>
      <button type="button" className="tap-row" onClick={() => onOpen(key)}>
        <span className="grow world-two"><span>{exact && exact.length <= SHORT_EXACT ? exact : title}</span>{(later || why) && <span className="t-small world-note">{[later && "You put it off.", why].filter(Boolean).join(" ")}</span>}</span>
        <Chevron open={false} />
      </button>
    </li>
  );
  const rest = asks.length > SHOWN + 1 ? asks.slice(SHOWN) : [];
  return asks.length > 0 && (
    <div className="world-requests">
      <ul>{asks.slice(0, asks.length - rest.length).map(row)}</ul>
      {rest.length > 0 && <Fold title={`${rest.length} more`}><ul>{rest.map(row)}</ul></Fold>}
    </div>
  );
}

function Facts({ rover, now }: { rover: Rover; now: Date }) {
  return (
    <dl className="world-facts">
      <Fact name="Now" scene={looksLike(rover)}>{rover.asks.length ? "It needs you" : rover.said}</Fact>
      {FACTS.filter(({ key }) => factOf(rover, key, now).length > 0).map(({ key, name, scene }) => <Fact key={key} name={name} scene={scene}><Value rover={rover} fact={key} now={now} /></Fact>)}
    </dl>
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
const Look = ({ words }: { words: string }) => words !== "Not drawn" && <span className="t-small world-look">{words}</span>;

const roomHref = ({ slug }: Rover) => href({ name: "project", slug, tab: "map", sheet: null });
const tiedWords = ({ tied }: Rover, names: ReadonlyMap<string, string>) => `The same thing holds up ${tied.map((slug) => names.get(slug)).join(" and ")}, so one answer settles it.`;

function Name({ rover, size = "md" }: { rover: Rover; size?: "md" | "lg" }) {
  return (
    <a className="world-name" href={roomHref(rover)}>
      <Mark brand={rover.brand} size={size} fallback={rover.name} project={rover.slug} decorative />
      <span className="grow">{rover.name}</span>
      {size === "lg" && <Chevron open={false} />}
    </a>
  );
}

/** What the project is doing, and each thing it needs, with its own moves. */
function Now({ rover, names, ...moves }: { rover: Rover; names: ReadonlyMap<string, string> } & Moves) {
  return (
    <div className="world-now">
      {rover.state === "storm" || !rover.asks.length ? <p>{rover.said}</p> : null}
      <Asks asks={rover.asks} {...moves} />
      {rover.tied.length > 0 && <p className="t-small">{tiedWords(rover, names)}</p>}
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

/** More steps than this are too thin to tell apart, so they are drawn as one bar. */
const SEGMENTS = 20;
/** The steps of the goal. The words beside it say the same, so it is hidden from a screen reader. */
function Steps({ done, total }: { done: number; total: number }) {
  if (total > SEGMENTS) return <span className="world-bar-steps" aria-hidden="true"><span data-done="" style={{ flexGrow: done }} /><span style={{ flexGrow: total - done }} /></span>;
  return <span className="world-bar-steps" aria-hidden="true">{Array.from({ length: total }, (_, i) => <span key={i} data-done={i < done ? "" : undefined} />)}</span>;
}
