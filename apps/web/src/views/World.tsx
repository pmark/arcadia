/**
 * The rover world (client/oneScreen.ts; docs/design/zen/rover-world.md): what
 * the operator sees first when they open Operator or come back. The whole portfolio as one scene, with hardly a word: every project a
 * rover on its own trail, and gold light only where they alone can help. It
 * never says which to do first.
 *
 * Left alone, it goes round by itself: one short status report after another
 * (tour.ts), with the view on what each is about.
 *
 * A tap on a rover says what is happening there and opens the one calm screen
 * on it. The details (WorldDetails.tsx) say the same things in words beside the
 * scene. The list (WorldList.tsx) holds every fact the scene is drawn from and
 * takes its place: when the operator chooses it, and wherever the scene can't
 * be drawn. A view only: it answers nothing itself.
 */
import { useEffect, useRef, useState } from "react";
import { useOverHttp, useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { useHandled } from "../components/HandledByItself.tsx";
import { handledLine } from "../design/handled.ts";
import { Mark } from "../components/Mark.tsx";
import { MERGE_HASH, MergeDock } from "../components/MergeDock.tsx";
import { Scope } from "../components/Scope.tsx";
import { RELEASES_OFF } from "../contract/routes.ts";
import type { RoverScene } from "../world/scene.ts";
import { One } from "./One.tsx";
import { useLater, useOneFacts } from "./oneFacts.ts";
import { HOLD_MS, launchedStops, STOP_MS, tourOf, useTour, type Stop } from "./tour.ts";
import { WorldDetails } from "./WorldDetails.tsx";
import { useMedia, WorldList } from "./WorldList.tsx";
import { drawnRovers, MERGE, worldOf, worldWords, type Rover, type World as Facts } from "./world.ts";

/** Away this long, the operator comes back to the world, and sees what happened meanwhile. */
export const AWAY_MS = 10 * 60_000;
const SEEN_KEY = "arcadia.world.seen";
const STILL_KEY = "arcadia.world.still";
const LIST_KEY = "arcadia.world.list";
/** Long enough to fly there and see it go. */
const LAUNCH_MS = STOP_MS + 5_000;
/** Home base's key: what needs the operator and belongs to no one project. */
const HOME = "";

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage off: no replay next time, and motion as the system asks.
  }
};
const lastSeen = () => Number(read(SEEN_KEY)) || null;
const wasAway = () => Date.now() - (lastSeen() ?? 0) > AWAY_MS;

/** Inside the one calm screen, and on what; null in the world. Kept with the browser's own Back. */
type Inside = { front: string | null } | null;
/** Back in the world without the operator's own Back: this place in the browser's history forgets what was open. */
const forget = () => {
  if (!insideNow()) return;
  const { world: _, ...rest } = window.history.state as Record<string, unknown>;
  window.history.replaceState(rest, "");
};
const insideNow = (): Inside => (window.history.state as { world?: Inside } | null)?.world ?? null;

export function World({ recap }: { recap?: React.ReactNode } = {}) {
  const [visit, setVisit] = useState(() => ({ n: 0, since: lastSeen() }));
  const [inside, setInside] = useState<Inside>(() => (window.location.hash === MERGE_HASH ? { front: null } : wasAway() ? null : insideNow()));
  /** The scene as last shown on this visit, so coming back out shows what changed. */
  const shown = useRef<Facts | null>(null);
  const cameOut = useRef(false);
  const isInside = !!inside;
  useEffect(() => {
    if (isInside) cameOut.current = true;
    else forget();
  }, [isInside]);

  useEffect(() => {
    // The merge sheet opens over whichever of the two is on the page.
    const back = () => window.location.hash !== MERGE_HASH && setInside(insideNow());
    const leave = () => shown.current && write(SEEN_KEY, String(Date.now()));
    const seen = () => {
      if (document.hidden) return leave();
      const field = document.activeElement;
      const writing = (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === "text")) && field.value.trim() !== "";
      if (!shown.current || !wasAway() || writing) return;
      shown.current = null;
      setVisit(({ n }) => ({ n: n + 1, since: lastSeen() }));
      setInside(null);
    };
    window.addEventListener("popstate", back);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", seen);
    return () => {
      leave();
      window.removeEventListener("popstate", back);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", seen);
    };
  }, []);

  // The recap goes on playing when the operator comes back out, so its Stop is here too.
  if (inside) return <One recap={recap} start={inside.front} onWorld={() => (insideNow() ? window.history.back() : setInside(null))} />;
  return (
    <Outside
      key={visit.n}
      since={visit.since}
      shown={shown}
      cameOut={cameOut}
      recap={recap}
      onOpen={(front) => {
        window.history.pushState({ world: { front } }, "");
        setInside({ front });
      }}
    />
  );
}

function Outside({ since, shown, cameOut, recap, onOpen }: { recap?: React.ReactNode; since: number | null; shown: React.RefObject<Facts | null>; cameOut: React.RefObject<boolean>; onOpen: (front: string | null) => void }) {
  const facts = useOneFacts();
  const [later, keepLater] = useLater(facts);
  const { portfolio, priority, flow, fronts, live, ready, connected, flowAnswer, unchecked } = facts;
  const [close, setClose] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  /** The scene can't be drawn here. */
  const [undrawn, setUndrawn] = useState(false);
  const [chose, setChose] = useState(() => read(LIST_KEY) === "1");
  /** The list stands in the scene's place. */
  const flat = undrawn || chose;
  const [paused, setPaused] = useState(() => read(STILL_KEY) === "1");
  const [held, setHeld] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [cheer, setCheer] = useState<Stop[]>([]);
  const quiet = useReducedMotion() || paused;
  const overHttp = useOverHttp();
  // What finished since the last visit, or over the last day on a first one.
  const [from] = useState(() => new Date(since ?? Date.now() - 24 * 60 * 60_000));
  const handled = useHandled(from);
  const releaseRead = useRead("releases", (s) => s.releases?.() ?? Promise.resolve(null));
  const releases = releaseRead.data ?? null;
  const words = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Back from inside: the page says where the operator is now.
    if (cameOut.current) words.current?.focus();
    cameOut.current = false;
  }, [cameOut]);

  const known = ready && live && flowAnswer !== "reading";
  const world = ready && portfolio.data ? worldOf({ portfolio: portfolio.data, statuses: priority.data?.statuses ?? [], fronts, later, since: since ? new Date(since).toISOString() : null, unchecked: unchecked || handled.state === "unread" || (releaseRead.state === "error" && releaseRead.error.message !== RELEASES_OFF), landedSince: from.toISOString(), flow, releases }) : null;
  // What the scene already draws keeps its place for this visit (views/world.ts drawnRovers).
  const drawn = world ? drawnRovers(world.rovers, new Set(shown.current?.rovers.map(({ slug }) => slug))) : [];
  const left = world ? world.rovers.length - drawn.length : 0;
  // The scene waits for the first full read, so its replay starts from facts. After that it stays while Arcadia is out of reach, and says so.
  const started = useRef(false);
  if (known) started.current = true;
  const lost = !known && (overHttp && !connected ? "Arcadia can't be reached right now." : started.current ? "Checking for current work." : portfolio.state === "error" || facts.cards.state === "error" ? "Arcadia couldn't check everything." : "One moment.");
  const sentence = lost || (world ? worldWords(world) : "One moment.");
  const rover = world?.rovers.find(({ slug }) => slug === close) ?? null;
  const base = close === HOME ? world?.home ?? null : null;

  // The tour waits while the operator reads, turns the view or writes, and while nothing current can be shown.
  const busy = opened(rover, base, close) !== null || details || !!lost || sheet;
  const reading = busy || flat;
  const stops = world ? tourOf({ world, projects: portfolio.data?.projects ?? [], drawn, handled, releases, now: new Date() }) : [];
  const tour = useTour(stops, !quiet && !reading && !held && !cheer.length && !!world?.rovers.length);
  // What merges while the operator is here goes before the tour: each project's own launch, then on as before.
  const launched = !busy && cheer.length ? cheer[0] : null;
  const stop = launched ?? (!reading && world?.rovers.length ? tour.stop : null);
  useEffect(() => {
    if (!launched || quiet) return;
    const timer = window.setTimeout(() => setCheer((left) => left.slice(1)), LAUNCH_MS);
    return () => window.clearTimeout(timer);
  }, [launched, quiet]);
  // The scene waits while the merge sheet covers it, so a launch is seen from its start.
  // A merge can also be confirmed after the sheet is closed. Its report then waits until nothing is being read.
  const seen = useRef<Set<string> | null>(null);
  const underSheet = useRef(false);
  const landedKeys = world && known ? [world.pad, ...world.rovers.map(({ pad }) => pad)].flatMap((pad) => pad.landed.map(({ key }) => key)).join("\n") : null;
  useEffect(() => {
    if (landedKeys === null || !world) return;
    const first = !seen.current;
    seen.current ??= new Set(landedKeys.split("\n"));
    if (sheet) underSheet.current = true;
    if (sheet || first) return;
    const news = launchedStops(world, seen.current);
    landedKeys.split("\n").forEach((key) => seen.current!.add(key));
    const wasUnder = underSheet.current;
    underSheet.current = false;
    if (!news.length) return;
    if (wasUnder) {
      setClose(null);
      setDetails(false);
    }
    setCheer((left) => [...left, ...news]);
    // `world` is made anew on every render; what landed is what counts.
  }, [sheet, landedKeys]);
  useEffect(() => {
    if (!held) return;
    const timer = window.setTimeout(() => setHeld(0), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held]);

  // Focus goes to what was opened, and back to the scene's own words when it is closed or over.
  const facing = flat && !lost ? world : null;
  useEffect(() => {
    // Without the scene the list is what was seen, so time away counts the same.
    if (facing) shown.current = facing;
  });
  const chosen = opened(rover, base, close);
  const was = useRef(chosen);
  useEffect(() => {
    if (was.current === chosen) return;
    was.current = chosen;
    if (chosen !== null) document.getElementById("world-close")?.focus();
    // On a phone the details come back over the bar that asked for them.
    else if (details) document.getElementById("world-details-title")?.focus();
    else if (document.activeElement === document.body) words.current?.focus();
  }, [chosen, details]);
  const listing = useRef(details);
  useEffect(() => {
    if (listing.current === details) return;
    listing.current = details;
    // On a phone the button that opened the details is under them.
    if (details) document.getElementById("world-details-title")?.focus();
    else if (document.activeElement === document.body) words.current?.focus();
  }, [details]);
  /** Back over the whole plain, for as long as after a touch; the tour goes on from its start. */
  const zoomOut = () => {
    setClose(null);
    setCheer([]);
    tour.first();
    setHeld((n) => n + 1);
  };
  const escape = useRef(() => {});
  useEffect(() => {
    escape.current = () => {
      if (chosen !== null) zoomOut();
      setDetails(false);
    };
  });
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], [role=dialog]")) return;
      escape.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const open = (front: string | null) => {
    // Merging is done right here, on the sheet, and its launch is seen from here.
    if (front === MERGE) {
      if (later.has(MERGE)) keepLater(new Set([...later].filter((key) => key !== MERGE)));
      window.location.hash = MERGE_HASH;
      return;
    }
    // Opening what was put off brings it forward again.
    if (front && later.has(front)) keepLater(new Set([...later].filter((key) => key !== front)));
    onOpen(front);
  };
  const putOff = (front: string) => {
    keepLater(new Set([...later, front]));
    zoomOut();
  };
  // Each finished change is its own OK to give; everything else is one request.
  const asked = fronts.filter(({ key }) => !later.has(key)).reduce((n, front) => n + (front.kind === "merge" ? front.count : 1), 0);
  const shipped = releases && (releases.weeks[0]?.count || !releases.unread.length) ? releases.weeks[0]?.count ?? 0 : null;
  const bare = !lost && !!world && world.rovers.length === 0 && !world.home && !world.unchecked;

  return (
    <div className="world" data-lost={lost ? "" : undefined} data-flat={flat ? "" : undefined}>
      {!flat && started.current && world && <Scene world={{ ...world, rovers: drawn }} live={!lost && !sheet} still={paused} close={chosen} look={chosen ?? stop?.look ?? null} aside={details && !flat} launch={launched ? `${launched.key}\n${launched.look}` : cheer.length ? "hold" : null} shown={shown} onPick={(slug) => (slug === null ? zoomOut() : setClose(slug))} onTouch={() => setHeld((n) => n + 1)} onFail={() => setUndrawn(true)} />}
      <h1 ref={words} className={lost || flat || (world?.unchecked && stop?.key !== "all") || world?.rovers.length === 0 ? "t-heading world-words" : "sr-only"} tabIndex={-1}>
        <span role="status">{bare ? "No projects yet." : sentence}</span>
      </h1>
      {flat && world && <WorldList world={world} asked={asked} released={shipped} maybeMore={!!releases?.unread.length} handled={handledLine(handled, new Date())} onOpen={open} onLater={(front) => keepLater(new Set([...later, front]))} />}
      {details && !flat && world && (
        <WorldDetails
          world={world}
          left={left}
          asked={asked}
          released={shipped}
          maybeMore={!!releases?.unread.length}
          lost={lost || null}
          chosen={close}
          onPick={setClose}
          onClose={() => {
            setDetails(false);
            words.current?.focus();
          }}
        />
      )}
      {rover && !flat && <Close rover={rover} launch={world!.launch} names={rover.tied.map((slug) => world!.rovers.find((other) => other.slug === slug)!.name)} onMove={drawn.length > 1 ? (by) => setClose(nextTo(drawn, rover.slug, by)) : null} onOpen={open} onLater={putOff} onClose={zoomOut} />}
      {base && !flat && (
        <section className="panel world-close stack" aria-labelledby="world-close">
          <h2 id="world-close" className="t-heading" tabIndex={-1}>{base.title}</h2>
          <Moves front={base.front} later={base.later} onOpen={open} onLater={putOff} onClose={zoomOut} />
        </section>
      )}
      {stop && <Report stop={stop} at={tour.at} of={stops.length} fresh={!!launched} onMove={(by) => (launched ? setCheer((left) => left.slice(1)) : tour.move(by))} onOpen={stop.look && world?.rovers.some(({ slug }) => slug === stop.look) ? () => setClose(stop.look) : null} />}
      <div className="world-bar">
        {!flat && (
          <button type="button" className="btn world-beside" aria-expanded={details} aria-controls={details ? "world-details" : undefined} onClick={() => {
              // On a phone one rover's close-up covers the list, so asking for the list closes it.
              setClose(null);
              setDetails(!details || chosen !== null);
            }}>
            Details
          </button>
        )}
        {!undrawn && (
          <button type="button" className="btn" onClick={() => {
              write(LIST_KEY, chose ? "0" : "1");
              setChose(!chose);
              setClose(null);
              setDetails(false);
              words.current?.focus();
            }}>
            {chose ? "Rovers" : "List"}
          </button>
        )}
        <button type="button" className="btn" onClick={() => open(null)}>
          Say anything
        </button>
        {!flat && (
          <button
            type="button"
            className="btn"
            aria-pressed={paused}
            onClick={() => {
              write(STILL_KEY, paused ? "0" : "1");
              setPaused(!paused);
            }}
          >
            Pause
          </button>
        )}
        {recap}
      </div>
      {/* `#/merge`, the link in a message, opens the merge sheet here too. */}
      <MergeDock button={false} onSheet={setSheet} />
    </div>
  );
}

/** What the operator opened, while it is still there to show. */
const opened = (rover: Rover | null, base: Facts["home"], close: string | null) => (rover || base ? close : null);

/** The project beside this one, in the portfolio's own order and round again. */
const nextTo = (rovers: readonly Rover[], slug: string, by: number) => rovers[(Math.max(0, rovers.findIndex((rover) => rover.slug === slug)) + by + rovers.length) % rovers.length].slug;

/** One report of the tour. It isn't announced as it changes: the details hold the same, all at once. */
function Report({ stop, at, of, fresh, onMove, onOpen }: { stop: Stop; at: number; of: number; /** What the operator just did, not one of the tour. */ fresh: boolean; onMove: (by: number) => void; onOpen: (() => void) | null }) {
  const words = (
    <>
      <span className="t-heading">{stop.title}</span>
      {stop.said && <span>{stop.said}</span>}
      {stop.note && <span className="t-small world-note">{stop.note}</span>}
    </>
  );
  return (
    <section className="panel world-tour" aria-label={fresh ? "Just merged" : `Status report ${at + 1} of ${of}`}>
      <button type="button" className="btn btn-quiet" aria-label="Previous report" onClick={() => onMove(-1)}>
        <span aria-hidden="true">‹</span>
      </button>
      {onOpen ? (
        <button key={stop.key} type="button" className="world-report" onClick={onOpen}>{words}</button>
      ) : (
        <div key={stop.key} className="world-report">{words}</div>
      )}
      <button type="button" className="btn btn-quiet" aria-label="Next report" onClick={() => onMove(1)}>
        <span aria-hidden="true">›</span>
      </button>
    </section>
  );
}

/** The drawing. Its library is asked for only here, so nothing of it loads while the world is off. */
function Scene({ world, live, still, close, look, aside, launch, shown, onPick, onTouch, onFail }: { world: Facts; live: boolean; still: boolean; close: string | null; look: string | null; /** The details stand beside the scene. */ aside: boolean; /** The merge being reported, as its report and its project; "hold" while a report waits, null when none does. */ launch: string | null; shown: React.RefObject<Facts | null>; onPick: (slug: string | null) => void; onTouch: () => void; onFail: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<RoverScene | null>(null);
  const quiet = useReducedMotion() || still;
  const calls = useRef({ onPick, onTouch, onFail });
  useEffect(() => {
    calls.current = { onPick, onTouch, onFail };
  });
  const quietAtStart = useRef(quiet);
  useEffect(() => {
    let over = false;
    let made: RoverScene | null = null;
    const canvas = document.createElement("canvas");
    place.current?.append(canvas);
    import("../world/scene.ts").then(
      ({ RoverScene }) => {
        if (over) return;
        try {
          made = new RoverScene(canvas, { still: quietAtStart.current, onPick: (slug) => calls.current.onPick(slug), onTouch: () => calls.current.onTouch(), onFail: () => calls.current.onFail() });
          setScene(made);
        } catch {
          calls.current.onFail();
        }
      },
      () => !over && calls.current.onFail()
    );
    return () => {
      over = true;
      made?.dispose();
      canvas.remove();
      setScene(null);
    };
  }, []);
  useEffect(() => {
    scene?.setStill(quiet);
  }, [scene, quiet]);
  // While Arcadia is out of reach the drawing keeps the last facts it had.
  const first = useRef<RoverScene | null>(null);
  const facts = JSON.stringify(world);
  useEffect(() => {
    if (!scene || !live) return;
    const now = JSON.parse(facts) as Facts;
    if (first.current !== scene && shown.current) scene.restore(shown.current);
    scene.update(now, first.current !== scene && !shown.current);
    first.current = scene;
    shown.current = now;
  }, [scene, live, facts, shown]);
  useEffect(() => {
    scene?.look(look, look !== null && look === close);
  }, [scene, look, close]);
  // Each rocket goes when its own report is up, so none leaves unseen.
  useEffect(() => {
    if (launch !== "hold") scene?.liftoff(launch === null ? null : launch.split("\n")[1]);
  }, [scene, launch]);
  useEffect(() => {
    scene?.setAside(aside);
  }, [scene, aside]);
  return <div ref={place} className="world-scene" aria-hidden="true" />;
}

const useReducedMotion = () => useMedia("(prefers-reduced-motion: reduce)");

/** What lasts at this site, in words. */
function honorsLine({ reached, released }: Rover): string {
  return [
    reached && `${reached.count === 1 ? "One goal" : `${reached.count} goals`} reached${reached.title ? `${reached.count === 1 ? "" : ", the latest"}: ${reached.title}` : ""}.`,
    released && `${released.count === 1 ? "One release" : `${released.count} releases`} reached customers in the last five weeks.`
  ].filter(Boolean).join(" ");
}

/** What the scene shows being built here, in words. */
function plansLine({ plans, upNext }: Rover): string {
  const said = [plans.running > 0 && `${plans.running} ${plans.running === 1 ? "plan" : "plans"} running`, plans.next > 0 && `${plans.next} up next`, plans.drafts > 0 && `${plans.drafts} not started`].filter(Boolean).join(" · ");
  const line = !said || plans.running ? said : `Plans: ${said}`;
  return line && upNext ? `${line}. Next: ${upNext}` : line;
}

function Close({ rover, launch, names, onMove, onOpen, onLater, onClose }: { rover: Rover; launch: Facts["launch"]; /** The projects the same request holds up. */ names: readonly string[]; onMove: ((by: number) => void) | null; onOpen: (front: string) => void; onLater: (front: string) => void; onClose: () => void }) {
  const { ready } = rover.pad;
  return (
    <Scope kind="project" brand={rover.brand}>
      <section className="panel world-close stack" aria-labelledby="world-close">
        <h2 id="world-close" className="t-heading row" tabIndex={-1}>
          <Mark brand={rover.brand} size="md" fallback={rover.name} decorative />
          <span>{rover.name}</span>
        </h2>
        {onMove && (
          <div className="row world-hop">
            <button type="button" className="btn btn-quiet" aria-label="Previous project" onClick={() => onMove(-1)}><span aria-hidden="true">‹</span></button>
            <button type="button" className="btn btn-quiet" aria-label="Next project" onClick={() => onMove(1)}><span aria-hidden="true">›</span></button>
          </div>
        )}
        <p>{rover.said}</p>
        {rover.more > 0 && <p className="t-small">{rover.more === 1 ? "One more thing here needs you too." : `${rover.more} more things here need you too.`}</p>}
        {rover.goal && (
          <p className="t-small">
            {rover.goal}
            {rover.total > 0 && <span className="world-steps">{`${rover.done} of ${rover.total} steps`}</span>}
          </p>
        )}
        {ready.length > 0 && (
          <div className="world-launch">
            <p>{ready.length === 1 ? "One finished change is ready to launch:" : `${ready.length} finished changes are ready to launch:`}</p>
            <ul>{ready.slice(0, 4).map(({ key, title }) => <li key={key}>{title}</li>)}</ul>
            {ready.length > 4 && <p className="t-small">{`And ${ready.length - 4} more.`}</p>}
            {rover.front && <button type="button" className="btn" onClick={() => onOpen(MERGE)}>Review and merge</button>}
          </div>
        )}
        {names.length > 0 && <p className="t-small">{`The same thing holds up ${names.join(" and ")}.`}</p>}
        {(honorsLine(rover) || plansLine(rover)) && (
          <details>
            <summary className="t-small">More about it</summary>
            {honorsLine(rover) && <p className="t-small">{honorsLine(rover)}</p>}
            {plansLine(rover) && <p className="t-small world-note">{plansLine(rover)}</p>}
          </details>
        )}
        {rover.exact && (
          <details className="record">
            <summary className="t-small">Exact words</summary>
            <code className="plain-command t-small" tabIndex={0}>{rover.exact}</code>
          </details>
        )}
        <Moves front={rover.front ?? (ready.length ? MERGE : null)} later={rover.front ? rover.later : !!launch?.later} project={rover.slug} out onOpen={onOpen} onLater={onLater} onClose={onClose} />
      </section>
    </Scope>
  );
}

function Moves({ front, later, project, out = false, onOpen, onLater, onClose }: { front: string | null; later: boolean; project?: string; /** Closing goes back up to the whole plain. */ out?: boolean; onOpen: (front: string) => void; onLater: (front: string) => void; onClose: () => void }) {
  return (
    <div className="row world-moves">
      {front ? (
        <button type="button" className="btn btn-primary" onClick={() => onOpen(front)}>
          {front === MERGE ? "Review and merge" : "Open it"}
        </button>
      ) : (
        project && <a className="btn" href={href({ name: "project", slug: project, tab: "map", sheet: null })}>Open project</a>
      )}
      {front && !later && (
        <button type="button" className="btn btn-quiet" onClick={() => onLater(front)}>
          Not now
        </button>
      )}
      <button type="button" className="btn btn-quiet" onClick={onClose}>
        {out ? "Zoom out" : "Close"}
      </button>
    </div>
  );
}
