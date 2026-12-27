/**
 * The rover world (behind `?world=1`, client/oneScreen.ts;
 * docs/design/zen/rover-world.md): what the operator sees first when they come
 * back. The whole portfolio as one scene, with hardly a word: every project a
 * rover on its own trail, and gold light only where they alone can help. It
 * never says which to do first.
 *
 * A tap on a rover says what is happening there and opens the one calm screen
 * on it. The details say the same things in words, and stand in for the scene
 * wherever it can't be drawn. A view only: it answers nothing itself.
 */
import { useEffect, useRef, useState } from "react";
import { useOverHttp } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Mark } from "../components/Mark.tsx";
import { MERGE_HASH, MergeDock } from "../components/MergeDock.tsx";
import { Scope } from "../components/Scope.tsx";
import type { RoverScene } from "../world/scene.ts";
import { One } from "./One.tsx";
import { useLater, useOneFacts } from "./oneFacts.ts";
import { drawnRovers, worldGroups, worldOf, worldWords, type Rover, type World as Facts } from "./world.ts";

/** Away this long, the operator comes back to the world, and sees what happened meanwhile. */
export const AWAY_MS = 10 * 60_000;
const SEEN_KEY = "arcadia.world.seen";
const STILL_KEY = "arcadia.world.still";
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
const forget = () => insideNow() && window.history.replaceState(null, "");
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
      const writing = document.activeElement instanceof HTMLTextAreaElement && document.activeElement.value.trim() !== "";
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

  if (inside) return <One recap={recap} start={inside.front} onWorld={() => (insideNow() ? window.history.back() : setInside(null))} />;
  return (
    <Outside
      key={visit.n}
      since={visit.since}
      shown={shown}
      cameOut={cameOut}
      onOpen={(front) => {
        window.history.pushState({ world: { front } }, "");
        setInside({ front });
      }}
    />
  );
}

function Outside({ since, shown, cameOut, onOpen }: { since: number | null; shown: React.RefObject<Facts | null>; cameOut: React.RefObject<boolean>; onOpen: (front: string | null) => void }) {
  const facts = useOneFacts();
  const [later, keepLater] = useLater(facts);
  const { portfolio, priority, fronts, live, ready, connected, flowAnswer, unchecked } = facts;
  const [close, setClose] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [flat, setFlat] = useState(false);
  const [paused, setPaused] = useState(() => read(STILL_KEY) === "1");
  const overHttp = useOverHttp();
  const words = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Back from inside: the page says where the operator is now.
    if (cameOut.current) words.current?.focus();
    cameOut.current = false;
  }, [cameOut]);

  const known = ready && live && flowAnswer !== "reading";
  const world = ready && portfolio.data ? worldOf({ portfolio: portfolio.data, statuses: priority.data?.statuses ?? [], fronts, later, since: since ? new Date(since).toISOString() : null, unchecked }) : null;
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

  // Focus goes to what was opened, and back to the scene's own words when it is closed or over.
  const facing = flat && !lost ? world : null;
  useEffect(() => {
    // Without the scene the list is what was seen, so time away counts the same.
    if (facing) shown.current = facing;
  });
  const opened = rover || base ? close : null;
  const was = useRef(opened);
  useEffect(() => {
    if (was.current === opened) return;
    was.current = opened;
    if (opened !== null) document.getElementById("world-close")?.focus();
    else if (document.activeElement === document.body) words.current?.focus();
  }, [opened]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setClose(null);
      setDetails(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const open = (front: string | null) => {
    // Opening what was put off brings it forward again.
    if (front && later.has(front)) keepLater(new Set([...later].filter((key) => key !== front)));
    onOpen(front);
  };
  const putOff = (front: string) => {
    keepLater(new Set([...later, front]));
    setClose(null);
  };
  const listed = details || flat;
  const bare = !lost && !!world && world.rovers.length === 0 && !world.home && !world.unchecked;

  return (
    <div className="world" data-lost={lost ? "" : undefined} data-flat={flat ? "" : undefined}>
      {!flat && started.current && world && <Scene world={{ ...world, rovers: drawn }} live={!lost} still={paused} close={opened} shown={shown} onPick={setClose} onFail={() => setFlat(true)} />}
      <h1 ref={words} className={lost || flat || world?.unchecked || world?.rovers.length === 0 ? "t-heading world-words" : "sr-only"} tabIndex={-1}>
        <span role="status">{bare ? "No projects yet." : sentence}</span>
      </h1>
      {listed && world && (
        <section id="world-details" className="panel world-details" aria-label="Every project">
          {world.home && (
            <button type="button" className="one-row" onClick={() => setClose(HOME)}>
              <span className="one-row-words t-heading">{world.home.title}</span>
            </button>
          )}
          {worldGroups(world.rovers).map(({ name, rovers }) => (
            <div key={name}>
              <h2 className="t-small world-group">{name}</h2>
              <ul>
                {rovers.map((item) => (
                  <Scope key={item.slug} kind="project" brand={item.brand} as="li">
                    <button type="button" className="one-row" aria-current={item.slug === close ? "true" : undefined} onClick={() => setClose(item.slug)}>
                      <Mark brand={item.brand} size="md" fallback={item.name} decorative />
                      <span className="one-row-words">
                        <span className="t-heading">{item.name}</span>
                        <span className="t-small">{item.said}</span>
                      </span>
                      {item.total > 0 && <span className="t-small one-glance">{`${item.done} of ${item.total}`}</span>}
                    </button>
                  </Scope>
                ))}
              </ul>
            </div>
          ))}
          {!flat && left > 0 && <p className="t-small world-group">{left === 1 ? "One project here isn't in the scene." : `${left} projects here aren't in the scene.`}</p>}
        </section>
      )}
      {rover && <Close rover={rover} onOpen={open} onLater={putOff} onClose={() => setClose(null)} />}
      {base && (
        <section className="panel world-close stack" aria-labelledby="world-close">
          <h2 id="world-close" className="t-heading" tabIndex={-1}>{base.title}</h2>
          <Moves front={base.front} later={base.later} onOpen={open} onLater={putOff} onClose={() => setClose(null)} />
        </section>
      )}
      <div className="world-bar">
        {!flat && (
          <button type="button" className="btn" aria-expanded={details} aria-controls={details ? "world-details" : undefined} onClick={() => setDetails(!details)}>
            Details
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
            Pause motion
          </button>
        )}
      </div>
      {/* `#/merge`, the link in a message, opens the merge sheet here too. */}
      <MergeDock button={false} />
    </div>
  );
}

/** The drawing. Its library is asked for only here, so nothing of it loads while the world is off. */
function Scene({ world, live, still, close, shown, onPick, onFail }: { world: Facts; live: boolean; still: boolean; close: string | null; shown: React.RefObject<Facts | null>; onPick: (slug: string | null) => void; onFail: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<RoverScene | null>(null);
  const quiet = useReducedMotion() || still;
  const calls = useRef({ onPick, onFail });
  useEffect(() => {
    calls.current = { onPick, onFail };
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
          made = new RoverScene(canvas, { still: quietAtStart.current, onPick: (slug) => calls.current.onPick(slug), onFail: () => calls.current.onFail() });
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
    scene?.look(close);
  }, [scene, close]);
  return <div ref={place} className="world-scene" aria-hidden="true" />;
}

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return reduced;
}

function Close({ rover, onOpen, onLater, onClose }: { rover: Rover; onOpen: (front: string) => void; onLater: (front: string) => void; onClose: () => void }) {
  return (
    <Scope kind="project" brand={rover.brand}>
      <section className="panel world-close stack" aria-labelledby="world-close">
        <h2 id="world-close" className="t-heading row" tabIndex={-1}>
          <Mark brand={rover.brand} size="md" fallback={rover.name} decorative />
          <span>{rover.name}</span>
        </h2>
        <p>{rover.said}</p>
        {rover.more > 0 && <p className="t-small">{rover.more === 1 ? "One more thing here needs you too." : `${rover.more} more things here need you too.`}</p>}
        {rover.goal && (
          <p className="t-small">
            {rover.goal}
            {rover.total > 0 && <span className="world-steps">{`${rover.done} of ${rover.total} steps`}</span>}
          </p>
        )}
        {rover.exact && (
          <details className="record">
            <summary className="t-small">Exact words</summary>
            <code className="plain-command t-small" tabIndex={0}>{rover.exact}</code>
          </details>
        )}
        <Moves front={rover.front} later={rover.later} project={rover.slug} onOpen={onOpen} onLater={onLater} onClose={onClose} />
      </section>
    </Scope>
  );
}

function Moves({ front, later, project, onOpen, onLater, onClose }: { front: string | null; later: boolean; project?: string; onOpen: (front: string) => void; onLater: (front: string) => void; onClose: () => void }) {
  return (
    <div className="row world-moves">
      {front ? (
        <button type="button" className="btn btn-primary" onClick={() => onOpen(front)}>
          Open it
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
        Close
      </button>
    </div>
  );
}
