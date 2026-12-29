import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useRead, useSource } from "../client/data.tsx";
import { pairDeviceId } from "../client/pairing.ts";
import { href } from "../client/router.ts";
import { Mark } from "../components/Mark.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { useWorkPriority } from "../components/WorkPriority.tsx";
import {
  achievementWords,
  advanceWords,
  ambientModel,
  denseColumns,
  heartbeatWords,
  milestoneWords,
  namedColumns,
  cueItems,
  recapGroups,
  winWords,
  tileName,
  type AmbientModel,
  type AmbientTile
} from "./ambient.ts";
import { useMilestoneMoment, type MomentPlay } from "./ambientMoment.ts";

/** How long without touch, pointer or keys before the controls recede. */
export const IDLE_MS = 8_000;
const PRIVATE_KEY = "arcadia.display.private";
/** Pause motion: no milestone moment plays on this screen (REQ-11). The sky follows the system's reduced-motion setting. */
const STILL_KEY = "arcadia.display.still";
const flagSubscribers = new Set<() => void>();

function savedFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function setSavedFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    /* storage off: nothing to keep */
  }
  flagSubscribers.forEach((notify) => notify());
}

/** A choice kept on this device. Without storage it still holds for this page. */
function useSavedFlag(key: string): [boolean, (on: boolean) => void] {
  const [local, setLocal] = useState<boolean | null>(null);
  const saved = useSyncExternalStore(
    (notify) => {
      flagSubscribers.add(notify);
      return () => flagSubscribers.delete(notify);
    },
    () => savedFlag(key),
    () => false
  );
  const set = (on: boolean) => {
    setLocal(on);
    setSavedFlag(key, on);
  };
  return [local ?? saved, set];
}

/** The clock for "2 hours ago": once a minute, so words stay true without anything moving. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function useViewport(): { width: number; height: number } {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const on = () => setSize(read());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

/**
 * The room display (#/display; docs/design/zen/room-display.md): the whole
 * portfolio over Arcadia's sky, legible across a room. A passive view: it
 * reads, it never answers, acknowledges, speaks or moves to another view by
 * itself. Private hides every name, caption and link from the screen and
 * its accessibility tree; projects are then told apart by anonymous marks.
 */
export function Ambient() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const priority = useWorkPriority();
  const [privateMode, setPrivate] = useSavedFlag(PRIVATE_KEY);
  const [paused, setPaused] = useSavedFlag(STILL_KEY);
  const source = useSource();
  const device = useRef(pairDeviceId()).current;
  const [edge, setEdge] = useState(false);
  const now = useMinute();
  const viewport = useViewport();

  // A neutral tab title: a private screen says nothing about the portfolio even there.
  useEffect(() => {
    const before = document.title;
    document.title = "Arcadia display";
    return () => {
      document.title = before;
    };
  }, []);

  const model = portfolio.data ? ambientModel(portfolio.data, priority.data?.statuses ?? []) : null;
  const moment = useMilestoneMoment(source, model?.tiles ?? [], device, { privateMode, paused });
  return (
    <main className="ambient" data-private={privateMode ? "" : undefined} data-edge={edge ? "" : undefined}>
      <div className="ambient-screen">
        <div className="ambient-top">
          <h1 className="sr-only">Room display</h1>
          {model ? (
            <Cue model={model} />
          ) : (
            <p className="ambient-cue ambient-reading">{portfolio.state === "error" ? "I can't reach Arcadia right now." : "Reading the portfolio…"}</p>
          )}
          <Controls privateMode={privateMode} setPrivate={setPrivate} paused={paused} setPaused={setPaused} edge={edge} setEdge={setEdge} />
        </div>
        {model && portfolio.state === "error" && <p className="ambient-stale">I can't reach Arcadia right now. This is the last reading.</p>}
        {model?.layout === "empty" && <p className="ambient-empty">No projects yet.</p>}
        {model?.layout === "named" && <Named tiles={model.tiles} privateMode={privateMode} now={now} landscape={viewport.width >= viewport.height} moment={moment} />}
        {model?.layout === "dense" && <Field tiles={model.tiles} privateMode={privateMode} viewport={viewport} moment={moment} />}
      </div>
      {model?.layout === "dense" && <Index tiles={model.tiles} privateMode={privateMode} now={now} />}
      {model && <Recap tiles={model.tiles} privateMode={privateMode} />}
    </main>
  );
}

/** The stable, always-visible cue: exact whole-portfolio totals, and the codes of what needs the operator. */
function Cue({ model }: { model: AmbientModel }) {
  return (
    <ul className="ambient-cue" aria-label="Portfolio totals">
      {cueItems(model.totals, model.urgent).map((item) => (
        <li key={item.key} data-cue={item.key} data-urgent={item.key === "needs-you" && model.totals.needsYou ? "" : undefined}>
          {item.shape && <Shape status={item.shape} />}
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** A status shape for the eye; the words beside it, or the place's name, say the same. Never animated. */
function Shape({ status, size = "lg" }: { status: AmbientTile["status"]; size?: "sm" | "md" | "lg" }) {
  return (
    <span className="ambient-shape" aria-hidden="true">
      <StatusGlyph status={status} size={size} still />
    </span>
  );
}

/** Up to nine projects, each a tile in its own place: mark, name, state in words and shape, milestone, last advance, heartbeat. */
function Named({ tiles, privateMode, now, landscape, moment }: { tiles: AmbientTile[]; privateMode: boolean; now: number; landscape: boolean; moment: MomentPlay | null }) {
  const style = { "--cols": namedColumns(tiles.length, landscape) } as CSSProperties;
  return (
    <ol className="ambient-named" style={style} aria-label="Projects">
      {tiles.map((t) => {
        // The tile's words are its name: who (or, private, which mark), state, milestone, advance, heartbeat.
        const body = (
          <>
            <span className="ambient-tile-head">
              {!privateMode && <Mark brand={t.brand} size="lg" fallback={t.title} project={t.slug} decorative />}
              <span className="ambient-tile-name">{privateMode ? `Project ${t.code}` : t.title}</span>
              {!privateMode && <span className="ambient-code ambient-code-small">{t.code}</span>}
            </span>
            <span className="ambient-state">
              <Shape status={t.status} />
              <span>
                {t.word}
                {t.moving && t.status !== "working" ? " · moving" : ""}
              </span>
            </span>
            <span className="ambient-line">{milestoneWords(t, privateMode)}{!privateMode && ` · ${achievementWords(t)}`}</span>
            <span className="ambient-line">{advanceWords(t, privateMode, now)}</span>
            <span className="ambient-line ambient-heartbeat">{heartbeatWords(t, now)}</span>
          </>
        );
        return (
          <li key={t.slug} className="ambient-place" data-urgent={t.urgent ? "" : undefined} data-moving={t.moving ? "" : undefined} data-status={t.status} data-moment={moment?.slug === t.slug ? "" : undefined}>
            {moment?.slug === t.slug && <MomentArc key={moment.win} />}
            {privateMode ? (
              <div className="panel ambient-tile">{body}</div>
            ) : (
              <a className="panel ambient-tile" href={href({ name: "project", slug: t.slug, tab: "map", sheet: null })}>
                {body}
              </a>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Ten or more: one mark per project in its own place, sized so every one is on the first screen. */
function Field({ tiles, privateMode, viewport, moment }: { tiles: AmbientTile[]; privateMode: boolean; viewport: { width: number; height: number }; moment: MomentPlay | null }) {
  const cols = denseColumns(tiles.length, viewport.width, viewport.height * 0.8);
  const style = { "--cols": cols } as CSSProperties;
  const showIndex = () => document.getElementById("ambient-index")?.scrollIntoView({ block: "start" });
  return (
    <section className="ambient-dense" aria-label={`All ${tiles.length} projects by mark`}>
      <ol className="ambient-field" style={style}>
        {tiles.map((t) => {
          const body = (
            <>
              <Shape status={t.status} />
              <span className="ambient-code">{t.code}</span>
            </>
          );
          return (
            <li key={t.slug} className="ambient-place" data-urgent={t.urgent ? "" : undefined} data-moving={t.moving ? "" : undefined} data-status={t.status} data-moment={moment?.slug === t.slug ? "" : undefined}>
              {moment?.slug === t.slug && <MomentArc key={moment.win} />}
              {privateMode ? (
                <div className="panel ambient-cell" role="img" aria-label={tileName(t, true)}>
                  {body}
                </div>
              ) : (
                <a className="panel ambient-cell" href={href({ name: "project", slug: t.slug, tab: "map", sheet: null })} aria-label={tileName(t, false)}>
                  {body}
                </a>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className="btn btn-quiet ambient-index-link" onClick={showIndex}>
        Index of all {tiles.length} projects, below
      </button>
    </section>
  );
}

/** The readable index under the field: every project, in the same order, with its words. */
function Index({ tiles, privateMode, now }: { tiles: AmbientTile[]; privateMode: boolean; now: number }) {
  return (
    <section id="ambient-index" className="panel ambient-index" aria-labelledby="ambient-index-title">
      <h2 id="ambient-index-title" className="t-heading">
        Index: all {tiles.length} projects
      </h2>
      <ol>
        {tiles.map((t) => (
          <li key={t.slug} data-urgent={t.urgent ? "" : undefined}>
            <span className="ambient-code">{t.code}</span> <Shape status={t.status} size="sm" /> {privateMode ? (
              <span>{t.word}</span>
            ) : (
              <a href={href({ name: "project", slug: t.slug, tab: "map", sheet: null })}>
                {t.title}: {t.word}
              </a>
            )}
            <span className="ambient-index-more">
              {" "}· {milestoneWords(t, privateMode)} · {advanceWords(t, privateMode, now)}
              {!privateMode && ` · ${achievementWords(t)}`}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * A milestone moment's arc (REQ-11): a soft light that rises from the
 * project's place into the sky once, then is gone. Decorative only: hidden
 * from assistive technology, never focusable, never in the way of a press.
 */
function MomentArc() {
  return <span className="ambient-moment-arc" aria-hidden="true" />;
}

/**
 * The quiet recap (REQ-11): every verified win once, in groups of wins within
 * ten minutes. Read when wanted; never announced, so it carries no live region.
 * Private says anonymous marks only.
 */
function Recap({ tiles, privateMode }: { tiles: AmbientTile[]; privateMode: boolean }) {
  const groups = recapGroups(tiles);
  if (!groups.length) return null;
  const bySlug = new Map(tiles.map((t) => [t.slug, t]));
  return (
    <section className="panel ambient-recap" aria-labelledby="ambient-recap-title">
      <h2 id="ambient-recap-title" className="t-heading">
        Recap: verified milestones
      </h2>
      <ol>
        {groups.map((group) => (
          <li key={group[0].id}>
            <ul aria-label={group.length > 1 ? `${group.length} wins within ten minutes` : undefined}>
              {group.map((win) => (
                <li key={win.id} data-win={win.id}>{winWords(win, bySlug.get(win.slug), privateMode)}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

type WakeLockLike = { release(): Promise<void>; addEventListener(type: "release", fn: () => void): void };
type WakeNavigator = Navigator & { wakeLock?: { request(type: "screen"): Promise<WakeLockLike> } };

/**
 * Full screen, keep awake, private and leave. Every one is the operator's
 * choice; none starts by itself. They recede after a while without input and
 * come back on touch, pointer, keys or focus. They never move.
 */
function Controls({ privateMode, setPrivate, paused, setPaused, edge, setEdge }: {
  privateMode: boolean; setPrivate: (on: boolean) => void; paused: boolean; setPaused: (on: boolean) => void; edge: boolean; setEdge: (on: boolean) => void;
}) {
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(() => !!document.fullscreenElement);
  const [awake, setAwake] = useState<"off" | "held" | "waiting" | "refused">("off");
  const bar = useRef<HTMLDivElement>(null);
  const fullscreenOk = typeof document.documentElement.requestFullscreen === "function" && document.fullscreenEnabled !== false;
  const wakeOk = typeof (navigator as WakeNavigator).wakeLock?.request === "function";

  // Recede when idle; any touch, pointer, key or focus brings the controls back.
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!bar.current?.contains(document.activeElement)) setIdle(true);
      }, IDLE_MS);
    };
    const events = ["pointermove", "pointerdown", "touchstart", "keydown", "focusin"] as const;
    events.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    wake();
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, wake));
    };
  }, []);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => {
      document.removeEventListener("fullscreenchange", on);
      // Leaving the display by choice leaves full screen with it.
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  // Keep awake: only while supported, asked for and visible. Hidden releases it; visible again asks again.
  const wanted = awake !== "off" && awake !== "refused";
  useEffect(() => {
    if (!wanted) return;
    const wl = (navigator as WakeNavigator).wakeLock;
    if (!wl) return;
    let lock: WakeLockLike | null = null;
    let live = true;
    const acquire = async () => {
      if (document.visibilityState !== "visible" || lock) return;
      try {
        const got = await wl.request("screen");
        if (!live) return void got.release().catch(() => {});
        lock = got;
        setAwake("held");
        got.addEventListener("release", () => {
          if (lock === got) lock = null;
          if (live) setAwake((a) => (a === "held" ? "waiting" : a));
        });
      } catch {
        if (live) setAwake("refused");
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
      else if (lock) {
        const held = lock;
        lock = null;
        void held.release().catch(() => {});
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock) void lock.release().catch(() => {});
    };
  }, [wanted]);

  const toggleFull = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      // Refused (no user gesture, an iframe, a phone browser): fill the window instead.
      setEdge(true);
    }
  };

  return (
    <div ref={bar} className="ambient-controls" data-idle={idle ? "" : undefined} role="group" aria-label="Display controls">
      {fullscreenOk ? (
        <button type="button" className="btn" aria-pressed={full} onClick={() => void toggleFull()}>
          Full screen
        </button>
      ) : null}
      {(!fullscreenOk || edge) && (
        <button type="button" className="btn" aria-pressed={edge} onClick={() => setEdge(!edge)}>
          Edge to edge
        </button>
      )}
      {wakeOk && (
        <button type="button" className="btn" aria-pressed={wanted} onClick={() => setAwake(wanted ? "off" : "waiting")}>
          Keep awake
        </button>
      )}
      <button type="button" className="btn" aria-pressed={privateMode} onClick={() => setPrivate(!privateMode)}>
        Private
      </button>
      <button type="button" className="btn" aria-pressed={paused} onClick={() => setPaused(!paused)}>
        Pause motion
      </button>
      <a className="btn btn-quiet" href={href({ name: "board", step: null })}>
        Leave
      </a>
      <p className="ambient-control-note" aria-live="polite">
        {awake === "held" ? "The screen stays awake while this page is showing." : awake === "waiting" ? "Keep awake is on. It holds only while this page is showing." : awake === "refused" ? "The browser refused to keep the screen awake." : ""}
      </p>
    </div>
  );
}
