/**
 * The rover world in words (docs/design/zen/rover-world.md, "The details"):
 * what counts right now, then every project, each with its steps. Beside the
 * scene on a wide screen, over it on a phone, and in its place where the scene
 * can't be drawn. It says only what the scene shows, from the same facts.
 */
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { sinceClock } from "../design/digest.ts";
import { worldGroups, type Rover, type World } from "./world.ts";

export function WorldDetails({ world, left, asked, released, maybeMore, lost, chosen, onPick, onClose }: {
  world: World;
  /** Projects the scene has no room for. */
  left: number;
  /** How many things need the operator now. */
  asked: number;
  /** Releases that reached customers this week; null when no record says. */
  released: number | null;
  /** Some releases couldn't be read, so the count may be short. */
  maybeMore: boolean;
  /** Why these facts may be old, said here too because on a phone this covers the page's own words. */
  lost: string | null;
  chosen: string | null;
  onPick: (slug: string) => void;
  onClose: (() => void) | null;
}) {
  const working = world.rovers.reduce((n, rover) => n + rover.bots, 0);
  return (
    <section id="world-details" className="panel world-details" aria-label="Every project">
      <div className="spread">
        <h2 id="world-details-title" className="t-title" tabIndex={-1}>Details</h2>
        {onClose && <button type="button" className="btn btn-quiet" onClick={onClose}>Back to the world</button>}
      </div>
      {lost && <p className="world-group">{`${lost} This is what it last knew.`}</p>}
      <dl className="world-counts">
        <Count n={asked} words={asked === 1 ? "needs you" : "need you"} />
        <Count n={working} words={working === 1 ? "agent working" : "agents working"} />
        {released !== null && <Count n={released} words="reached customers this week" />}
      </dl>
      {world.unchecked && <p className="t-small world-group">Arcadia couldn't check everything, so there may be more.</p>}
      {maybeMore && <p className="t-small world-group">Some releases couldn't be read, so there may be more.</p>}
      {world.home && (
        <button type="button" className="one-row" onClick={() => onPick("")}>
          <span className="one-row-words t-heading">{world.home.title}</span>
        </button>
      )}
      {worldGroups(world.rovers).map(({ name, rovers }) => (
        <div key={name}>
          <h3 className="t-small world-group">{name}</h3>
          <ul>
            {rovers.map((rover) => (
              <Scope key={rover.slug} kind="project" brand={rover.brand} as="li">
                <button type="button" className="one-row world-row" aria-current={rover.slug === chosen ? "true" : undefined} onClick={() => onPick(rover.slug)}>
                  <Mark brand={rover.brand} size="md" fallback={rover.name} decorative />
                  <span className="t-heading">{rover.name}</span>{" "}
                  {rover.total > 0 && <span className="t-small world-count">{`${rover.done} of ${rover.total} steps`}</span>}{" "}
                  {rover.total > 0 && <Steps done={rover.done} total={rover.total} />}
                  <span className="world-said">{rover.said}</span>{" "}
                  {noteOf(rover) && <span className="t-small world-said world-note">{noteOf(rover)}</span>}
                </button>
              </Scope>
            ))}
          </ul>
        </div>
      ))}
      {left > 0 && <p className="t-small world-group">{left === 1 ? "One project here isn't in the scene." : `${left} projects here aren't in the scene.`}</p>}
    </section>
  );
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

/** One quieter line: the goal, what waits on its pad, who works on it and when something last finished. */
function noteOf({ goal, pad, bots, lastDoneAt }: Rover): string {
  return [
    goal,
    pad.ready.length > 0 && (pad.ready.length === 1 ? "One change ready to launch" : `${pad.ready.length} changes ready to launch`),
    lastDoneAt && `Last finished: ${sinceClock(lastDoneAt, new Date())}`,
    bots > 0 && (bots === 1 ? "One agent on it" : `${bots} agents on it`)
  ].filter(Boolean).join(" · ");
}
