/**
 * The rover world (client/oneScreen.ts; docs/design/zen/rover-world.md): what
 * the operator sees first when they open Operator or come back. The whole portfolio as one scene, with hardly a word: every project a
 * rover on its own trail, and gold light only where they alone can help. It
 * never says which to do first.
 *
 * Left alone, it goes round by itself: one short status report after another
 * (tour.ts), with the view on what each is about.
 *
 * One thing is asked at a time (Decide.tsx), and nothing looks like trouble
 * without saying who has it. The list (WorldList.tsx) holds every fact the
 * scene is drawn from and takes its place: when the operator chooses it, and
 * wherever the scene can't be drawn.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useBump, useOverHttp, useRead } from "../client/data.tsx";
import { catchUpProject } from "../client/catchUp.ts";
import { href } from "../client/router.ts";
import { useTalkCovers, useUi } from "../client/ui.ts";
import { withKnownSizes } from "../client/knownSizes.ts";
import { PassingIdea } from "../components/PassingIdea.tsx";
import { useHandled } from "../components/HandledByItself.tsx";
import { handledLine } from "../design/handled.ts";
import { MERGE_HASH, MergeDock } from "../components/MergeDock.tsx";
import { MergeGlass } from "../components/MergeGlass.tsx";
import { hush, speaking, useAloud, useSound } from "../client/aloud.ts";
import { coverOf } from "./cover.ts";
import type { FlowPr } from "../contract/prFlow.ts";
import { RELEASES_OFF } from "../contract/routes.ts";
import type { RoverScene } from "../world/scene.ts";
import { Decide, SomethingElse, useSay } from "./Decide.tsx";
import { usePendingAnswer, usePendingKeys } from "../client/answerSoon.ts";
import { forgetLaunches, hearLanded, startLaunches, underWay, useLaunches } from "../client/launches.ts";
import { groundedWords, sequenceWords, withLaunches } from "./launching.ts";
import { careFor, decisionOf, waitKey, type Does } from "./decision.ts";
import { frontUrgent, inPlainWords, needCount, pickFront } from "./one.ts";
import { One } from "./One.tsx";
import { useLater, useOneFacts } from "./oneFacts.ts";
import { BotList, SpotCard, WorldNav } from "../components/WorldNav.tsx";
import { afterPart, BASE, isBot, ROVER, sessionCount, spotsOf, spotWords, stepFrom, type Spot } from "./spots.ts";
import { HOLD_MS, launchedStops, stopMs, tourOf, useTour, type Stop } from "./tour.ts";
import { SayBar } from "./SayBar.tsx";
import { useMedia, WorldList } from "./WorldList.tsx";
import { drawnRovers, MERGE, whyFor, worldOf, worldWords, type World as Facts } from "./world.ts";

/** Away this long, the operator comes back to the world, and sees what happened meanwhile. */
export const AWAY_MS = 10 * 60_000;
const SEEN_KEY = "arcadia.world.seen";
const STILL_KEY = "arcadia.world.still";
const LIST_KEY = "arcadia.world.list";
/** "1" while the scene stands alone; "0" once it has, so the hint is given only the first time. */
const BARE_KEY = "arcadia.world.bare";
/** Long enough to fly there and see it go; also the least time between two moves of the view. */
const LAUNCH_MS = 8_000;
/** Home base's key: what needs the operator and belongs to no one project. */
/** What the page says before the host has answered once. */
const MOMENT = "One moment.";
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

export function World({ recap, recapOn = false }: { recap?: React.ReactNode; /** It is being written or played, so nothing here talks over it. */ recapOn?: boolean } = {}) {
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
      const writing = (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === "text")) && field.value.trim() !== ""
        // Its open question would be lost. Words only waiting in the box are kept as a draft, so they don't hold the page back.
        || !!document.querySelector(".say-bar .ask-question");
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
      recapOn={recapOn}
      onOpen={(front) => {
        window.history.pushState({ world: { front } }, "");
        setInside({ front });
      }}
    />
  );
}

function Outside({ since, shown, cameOut, recap, recapOn, onOpen }: { recap?: React.ReactNode; recapOn: boolean; since: number | null; shown: React.RefObject<Facts | null>; cameOut: React.RefObject<boolean>; onOpen: (front: string | null) => void }) {
  const facts = useOneFacts();
  const [later, keepLater] = useLater(facts);
  const { portfolio, priority, flow, fronts, live, ready, connected, flowAnswer, unchecked } = facts;
  /** The project tapped, or home base. */
  const [close, setClose] = useState<string | null>(null);
  /** What of it is in view: its base, its rover or one robot (views/spots.ts). */
  const [part, setPart] = useState<string>(BASE);
  /** The visit goes on by itself: base, rover, each robot. A step of the operator's own ends that. */
  const [playing, setPlaying] = useState(false);
  /** Came from the list of robots, so the arrows go from robot to robot, whatever the project. */
  const [botsOnly, setBotsOnly] = useState(false);
  /** The stop whose "More" is open. */
  const [more, setMore] = useState<string | null>(null);
  const [roster, setRoster] = useState(false);
  /** The scene can't be drawn here. */
  const [undrawn, setUndrawn] = useState(false);
  const [chose, setChose] = useState(() => read(LIST_KEY) === "1");
  /** The list stands in the scene's place. */
  const flat = undrawn || chose;
  /** The operator tapped the open ground: nothing lies over the scene until they tap it again. */
  const [clear, setClear] = useState(() => read(BARE_KEY) === "1");
  const [hint, setHint] = useState(false);
  const alone = clear && !flat;
  const toggle = () => {
    setHint(!clear && read(BARE_KEY) === null);
    write(BARE_KEY, clear ? "0" : "1");
    setClear(!clear);
    // The tour goes straight on: this was no turn of the view.
    setHeld(0);
  };
  const [paused, setPaused] = useState(() => read(STILL_KEY) === "1");
  const [held, setHeld] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [reviewOld, setReviewOld] = useState(false);
  useEffect(() => {
    if (!sheet) setReviewOld(false);
  }, [sheet]);
  const [cheer, setCheer] = useState<Stop[]>([]);
  /** "Not now" was said: nothing else is asked until they are ready, come back later, or something is urgent. */
  const [rest, setRest] = useState(false);
  const [showing, setShowing] = useState<string | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  /** The operator is at the message box, so the tour waits where it is. */
  const [atBox, setAtBox] = useState(false);
  // The open conversation is the message box too: the tour and the voice wait for it.
  const talking = useUi().talk;
  const covered = useTalkCovers() && talking;
  const saying = atBox || talking;
  const [sure, setSure] = useState<{ id: string; does: Does } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const launches = useLaunches();
  /** They zoomed out: the view stays over the whole plain, launches included, until they go back down. */
  const [above, setAbove] = useState(false);
  const quiet = useReducedMotion() || paused;
  const overHttp = useOverHttp();
  // What finished since the last visit, or over the last day on a first one.
  const [from] = useState(() => new Date(since ?? Date.now() - 24 * 60 * 60_000));
  const handled = useHandled(from);
  const releaseRead = useRead("releases", (s) => s.releases?.() ?? Promise.resolve(null));
  const releases = releaseRead.data ?? null;
  const sessionRead = useRead("directSessions", (s) => s.directSessions?.() ?? Promise.resolve(null));
  const words = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Back from inside: the page says where the operator is now.
    if (cameOut.current) words.current?.focus();
    cameOut.current = false;
  }, [cameOut]);

  const known = ready && live && flowAnswer !== "reading";
  const projects = portfolio.data?.projects ?? [];
  // Finished changes have a button of their own, so they are never one of the questions.
  const asks = fronts.filter((item) => item.kind !== "merge");
  // A base keeps the size last measured on this device until the host measures it again (client/knownSizes.ts).
  const sized = useMemo(() => portfolio.data && { ...portfolio.data, projects: withKnownSizes(portfolio.data.projects) }, [portfolio.data]);
  const world = ready && sized ? withLaunches(worldOf({ portfolio: sized, statuses: priority.data?.statuses ?? [], fronts, later, since: since ? new Date(since).toISOString() : null, unchecked: unchecked || handled.state === "unread" || (releaseRead.state === "error" && releaseRead.error.message !== RELEASES_OFF), landedSince: from.toISOString(), flow, releases, sessions: sessionRead.data?.sessions, ranked: priority.data?.ranked }), launches, projects) : null;
  // What the scene already draws keeps its place for this visit (views/world.ts drawnRovers).
  const drawn = world ? drawnRovers(world.rovers, new Set([...(shown.current?.rovers.map(({ slug }) => slug) ?? []), ...(close ? [close] : [])])) : [];
  // The scene waits for the first full read, so its replay starts from facts. After that it stays while Arcadia is out of reach, and says so.
  const started = useRef(false);
  if (known) started.current = true;
  const lost = !known && (overHttp && !connected ? "Arcadia can't be reached right now." : started.current ? "Checking for current work." : portfolio.state === "error" || facts.cards.state === "error" ? "Arcadia couldn't check everything." : MOMENT);
  // Opened again, the list stands as it was last read while the host is asked. Its starts and answers wait until then; opening and putting off don't need to.
  const settling = flat && !!world && lost === MOMENT;
  const sentence = lost || (world ? worldWords(world) : MOMENT);
  const rover = world?.rovers.find(({ slug }) => slug === close) ?? null;
  const base = close === HOME ? world?.home ?? null : null;
  const visiting = rover || base ? close : null;
  // A robot whose work ended while it was in view gives its place to its rover.
  const here = rover && isBot(part) && !rover.crew.some(({ id }) => id === part) ? ROVER : part;

  // One thing at a time: what they tapped, else what is already in front, else the first that isn't put off.
  const tapped = rover ? rover.front : (base?.front ?? null);
  const pressing = rest || above ? asks.filter((item) => !later.has(item.key) && frontUrgent(item, priority.data ?? null, Date.now())) : asks;
  // An answer given inside, still waiting with its Undo (or on its way, or failed), stays in front coming back out.
  const pendingKeys = usePendingKeys();
  const pending = pendingKeys ? new Set(pendingKeys.split("\n")) : null;
  const answering = pending && visiting === null ? asks.find((item) => pending.has(waitKey(decisionOf(item, projects)))) ?? null : null;
  const front = lost ? null : answering ? answering : flat ? null : visiting !== null ? (rover && here !== ROVER ? null : asks.find(({ key }) => key === tapped) ?? null) : pickFront(pressing, rest || above ? null : showing, later);
  // The question says why it matters and how long it takes, from the same facts as its rover's report.
  const decision = front ? { ...decisionOf(front, projects), why: whyFor(front, priority.data?.ranked ?? [], projects) } : null;
  const frontKey = visiting === null ? (front?.key ?? null) : null;
  useEffect(() => {
    // Whatever is in front stays there while it still needs the operator, whatever arrives.
    if (frontKey) setShowing(frontKey);
  }, [frontKey]);
  const id = decision ? waitKey(decision) : null;
  const say = useSay(projects, setRefused);

  // Each finished change is its own OK to give; everything else is one request.
  const asked = needCount(fronts, later);
  // The tour waits while something is asked, while the operator turns the view or is at the message box, and while nothing current can be shown.
  const busy = !!lost || sheet || elsewhere || roster || refused !== null;
  // A launch they pressed still reports while they write; only what comes by itself waits for that.
  const unhurried = !busy && !saying;
  // A launch waits while an answer can still be undone, so its Undo stays in reach.
  const undoing = usePendingAnswer(id ?? "")?.kind === "waiting";
  const { act } = facts;
  const bump = useBump();
  // After "Not now", or from above, the first report doesn't ask again: it names what is there when they're ready.
  const stops = world ? tourOf({ world, projects, drawn, handled, releases, now: new Date(), waiting: rest || above }) : [];
  const touring = unhurried && !launches.length && !flat && !decision && visiting === null && !!world?.rovers.length;
  const tour = useTour(stops, !quiet && touring && !held && !cheer.length && more === null);
  // What merges while the operator is here is seen first: each project's own launch, then on as before.
  const launched = !busy && !undoing && cheer.length ? cheer[0] : null;
  const stop = launched ?? (touring ? tour.stop : null);
  // Followed one by one, each keeps the view for a while; from above they all go as soon as each is confirmed.
  useEffect(() => {
    if (!launched) return;
    const timer = window.setTimeout(() => setCheer((left) => (above ? [] : left.slice(1))), above ? LAUNCH_MS + 3_000 : LAUNCH_MS);
    return () => window.clearTimeout(timer);
  }, [launched, above, above ? cheer.length : 0]);
  useEffect(() => hearLanded(flow), [flow]);
  const next = launches.find(({ state }) => state === "sending") ?? launches.find(underWay) ?? null;
  const counting = useSteady(next && (drawn.some(({ slug }) => slug === next.pr.project) ? next.pr.project! : HOME));
  const launching = !busy && !undoing && (!!next || cheer.length > 0);
  const grounded = launching || undoing ? null : groundedWords(launches, projects, flow);
  const over = !undoing && launches.length > 0 && !next && !cheer.length && !grounded;
  useEffect(() => {
    if (!over) return;
    // The host's list is read before this, so what it just confirmed has had its launch.
    const timer = window.setTimeout(forgetLaunches, 1_000);
    return () => window.clearTimeout(timer);
  }, [over]);
  // The scene waits while a sheet covers it, so a launch is seen from its start.
  // A merge can also be confirmed after the sheet is closed.
  const seen = useRef<Set<string> | null>(null);
  const landedKeys = world && known ? [world.pad, ...world.rovers.map(({ pad }) => pad)].flatMap((pad) => pad.landed.map(({ key }) => key)).join("\n") : null;
  useEffect(() => {
    if (landedKeys === null || !world) return;
    const first = !seen.current;
    seen.current ??= new Set(landedKeys.split("\n"));
    if (sheet || first) return;
    const news = launchedStops(world, seen.current);
    landedKeys.split("\n").forEach((key) => seen.current!.add(key));
    // The list flies nowhere: it reports only what was merged from here.
    if (!news.length || (flat && !launches.length)) return;
    setClose(null);
    setCheer((left) => [...left, ...news]);
    // `world` is made anew on every render; what landed is what counts.
  }, [sheet, landedKeys]);
  useEffect(() => {
    if (!held) return;
    const timer = window.setTimeout(() => setHeld(0), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held]);
  // A visit with nothing to decide has no button to end it: it ends by itself, and the tour goes on.
  const looking = visiting !== null && (!decision || alone) && unhurried && more === null;
  const sound = useSound();
  const onward = looking && playing && !quiet && !held && rover ? afterPart(rover, here) : null;
  useEffect(() => {
    if (!looking) return;
    const began = Date.now();
    // What is being said there is said to its end first, unless a voice never reports its end.
    const go = () => {
      if (speaking() && Date.now() - began < HOLD_MS) timer = window.setTimeout(go, 500);
      else if (onward) setPart(onward);
      else setClose(null);
    };
    let timer = window.setTimeout(go, onward ? stopMs(here) : HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [looking, onward, close, here, held]);
  useEffect(() => setMore(null), [close, above]);

  const facing = flat && !lost ? world : null;
  useEffect(() => {
    // Without the scene the list is what was seen, so time away counts the same.
    if (facing) shown.current = facing;
  });
  // The operator's own press took the button it was on away: focus goes to what stands there now.
  const place = launching ? "launches" : grounded ? "grounded" : refused !== null ? "refused" : id ? `${id}:${sure?.id === id}` : "tour";
  const was = useRef(place);
  useEffect(() => {
    if (was.current === place) return;
    was.current = place;
    if (document.activeElement === document.body && !alone) (document.getElementById("world-ask") ?? words.current)?.focus();
  }, [place, alone]);
  /** Back over the whole plain, for as long as after a touch; the tour goes on from its start. */
  const settle = () => {
    setClose(null);
    setCheer([]);
    tour.first();
    setHeld((n) => n + 1);
  };
  /** Up over everything, and it stays there: what launches goes on, and nothing takes the view back down. */
  const zoomOut = () => {
    setClose(null);
    setSure(null);
    setAbove(true);
  };
  const goTo = (slug: string, to = BASE, { play = true, among = false } = {}) => {
    setSure(null);
    setAbove(false);
    setHeld(0);
    setMore(null);
    setRoster(false);
    setClose(slug);
    setPart(to);
    setPlaying(play);
    setBotsOnly(among);
  };
  /** The list in the scene's place, or the scene back. */
  const swap = () => {
    write(LIST_KEY, chose ? "0" : "1");
    setChose(!chose);
    setClose(null);
    setElsewhere(false);
  };
  const bots = world ? sessionCount(world.rovers, world.guests) : 0;
  /** Where the view is, whoever took it there. */
  const spot: Spot | null = visiting !== null ? (rover ? { slug: rover.slug, part: here } : null)
    : above ? null
    : decision ? (decision.at ? { slug: decision.at, part: ROVER } : null)
    : stop?.look ? { slug: stop.look, part: stop.part ?? ROVER } : null;
  const navRover = spot && world ? world.rovers.find(({ slug }) => slug === spot.slug) ?? null : null;
  const navigable = !flat && !lost && !!world && world.rovers.length + world.guests.length > 0 && !launching && !grounded && refused === null;
  const step = (by: 1 | -1) => {
    if (!navigable) return false;
    const among = botsOnly && visiting !== null;
    const to = stepFrom(spotsOf(world.rovers, among), spot, by);
    if (to) goTo(to.slug, to.part, { play: false, among });
    return !!to;
  };
  const arrows = useRef(step);
  useEffect(() => {
    arrows.current = step;
  });
  const escape = useRef(() => {});
  useEffect(() => {
    escape.current = () => {
      if (alone) toggle();
      else if (sure) setSure(null);
      else if (visiting !== null) zoomOut();
    };
  });
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector("dialog[open], [role=dialog]")) return;
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !(event.target as Element).closest?.("input, textarea, select, [contenteditable], [role=tab], [role=slider]")) {
        if (arrows.current(event.key === "ArrowRight" ? 1 : -1)) event.preventDefault();
        return;
      }
      if (event.key !== "Escape" || (event.target as Element).closest?.(".say-bar")) return;
      escape.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const open = (key: string | null) => {
    setElsewhere(false);
    // Merging is done right here, on the sheet, and its launch is seen from here.
    if (key === MERGE) {
      if (later.has(MERGE)) keepLater(new Set([...later].filter((other) => other !== MERGE)));
      window.location.hash = MERGE_HASH;
      return;
    }
    // Opening what was put off brings it forward again.
    if (key && later.has(key)) keepLater(new Set([...later].filter((other) => other !== key)));
    onOpen(key);
  };
  const putOff = (key: string) => {
    keepLater(new Set([...later, key]));
    setElsewhere(false);
    setSure(null);
    setShowing(null);
    setRest(true);
    settle();
  };
  const answer = (does: Does) => {
    setElsewhere(false);
    setSure(null);
    if (does.kind === "open") return open(decision!.key);
    // An answer from "Something else" is as deliberate as the first one.
    if (elsewhere && careFor(decision!, does).twice) return setSure({ id: id!, does });
    say(does);
  };
  /** Sends an agent to each, then says only what didn't start. */
  const sendFixes = async (prs: readonly FlowPr[]) => {
    forgetLaunches();
    for (const { repo, number, headSha, stage } of prs) {
      const { ok, line } = await act({ move: stage === "needs-review" ? "review" : "fix", repo, number, headSha }).catch(() => ({ ok: false, line: "" }));
      if (!ok) setRefused(inPlainWords(line, projects, "That didn't start. The change is still in the merge list.").title);
    }
    bump();
  };
  const isReady = () => {
    setRest(false);
    setAbove(false);
    // Everything was put off: it all comes back, one at a time.
    if (asks.every(({ key }) => later.has(key))) keepLater(new Set());
    setClose(null);
  };
  const shipped = releases && (releases.weeks[0]?.count || !releases.unread.length) ? releases.weeks[0]?.count ?? 0 : null;
  // A launch, or a merge that stayed down, already says what it is about.
  const cover = launching || grounded || lost || elsewhere || alone || flat ? null : coverOf(flow, projects);
  const bare = !lost && !!world && world.rovers.length === 0 && !world.home && !world.unchecked;
  /** The list has no glass: it names a change that stays down until the operator sends someone, unless the foot of the page already does. */
  const stuck = flat && !lost && !launching && !grounded ? coverOf(flow, projects) : null;
  /** The glass was tapped, and says what is going on. */
  const [glass, setGlass] = useState<string | null>(null);
  const aloud = unhurried && !alone && !flat && !recapOn;
  // A visit, or a report of the tour, at one part of a project.
  const card = rover ? spotWords(rover, here, new Date()) : null;
  const told = !card && stop?.part && navRover ? { ...spotWords(navRover, stop.part, new Date()), title: stop.title, said: stop.said } : null;
  const spotKey = spot ? `${spot.slug}\n${spot.part}` : "";
  const spoken = launching ? (launched ? `${launched.title}. ${launched.said}` : null) : grounded ? [grounded.title, ...grounded.lines].join(" ") : refused ?? (rover && !decision && !lost ? `${card!.title}. ${card!.said}` : null);
  // What a visit says comes often, so the device says it: the host's voice is kept for what matters more.
  useAloud(!recapOn && !saying && !sheet && !elsewhere && !roster && !alone && !flat && !(cover && glass === cover.key) ? spoken : null, overHttp && (launching || !!grounded || refused !== null));
  const other = (
    <button type="button" className="btn btn-quiet" aria-haspopup="dialog" onClick={() => setElsewhere(true)}>
      Something else
    </button>
  );
  const at = grounded ? (grounded.at ?? HOME) : decision ? (decision.at ?? HOME) : null;
  const readyToLaunch = flow.prs.some(({ owner, stage }) => owner === "operator" && stage === "ready");
  const old = flow.prs.filter(({ owner, stage }) => owner === "operator" && stage === "stale").length;
  const oldChanges = old > 0;
  const openOld = () => { setReviewOld(true); open(MERGE); };
  const look = above ? null : launching ? visiting ?? (launched ? launched.look : counting) : visiting ?? (at === null ? stop?.look ?? null : at === HOME || drawn.some(({ slug }) => slug === at) ? at : null);

  const lookPart = launching || above || look === null || look === HOME ? null : visiting !== null ? here : decision ? ROVER : grounded ? null : stop?.part ?? null;
  const nth = navRover && spot ? navRover.crew.findIndex(({ id }) => id === spot.part) : -1;
  const note = nth >= 0 ? `${navRover!.name}. Robot ${nth + 1} of ${navRover!.crew.length}` : null;
  const opened = more !== null && more === spotKey;

  return (
    <div className="world" data-alone={alone ? "" : undefined} data-lost={lost && !settling ? "" : undefined} data-flat={flat ? "" : undefined} data-says={launching || grounded || refused !== null || (lost && !settling) || answering ? "" : undefined}>
      {!flat && started.current && world && <Scene world={{ ...world, rovers: drawn }} live={!lost && !sheet && !covered} still={paused} close={visiting} look={look} part={lookPart} quick={launching} launch={launched ? (above ? `${cheer.length}${cheer.at(-1)!.key}\n*` : `${launched.key}\n${launched.look}`) : cheer.length || next ? "hold" : null} shown={shown} onPick={(slug, bot) => (slug === null ? zoomOut() : bot ? goTo(slug, bot, { play: false }) : goTo(slug))} onTouch={() => setHeld((n) => n + 1)} onPlain={toggle} onFail={() => setUndrawn(true)} />}
      {alone && <button type="button" className="btn world-show" onClick={() => { toggle(); words.current?.focus(); }}>Show the controls</button>}
      {alone && hint && <p className="t-small world-hint" onAnimationEnd={() => setHint(false)}>Tap open ground to bring everything back.</p>}
      <h1 ref={words} className={(lost && !settling) || (flat && !priority.data?.next) || (world?.unchecked && !flat) || world?.rovers.length === 0 ? "t-heading world-words" : "sr-only"} tabIndex={-1}>
        <span role="status">{bare ? "No projects yet." : sentence}</span>
      </h1>
      {flat && world && <WorldList world={world} asked={asked} next={priority.data?.next ?? null} projects={projects} live={!lost} released={shipped} maybeMore={!!releases?.unread.length} handled={handledLine(handled, new Date())} stuck={stuck?.fix ? stuck : null} onFix={(pr) => void sendFixes([pr])} old={flow.on ? old : 0} onOld={openOld} onRovers={undrawn ? null : swap} onOpen={open} onLater={(key) => keepLater(new Set([...later, key]))} />}
      <div className="world-foot">
      {!flat && !lost && !bare && <button type="button" className="btn world-zoom" onClick={above ? () => setAbove(false) : zoomOut}>{above ? "Go back down" : "Zoom out"}</button>}
      {sound.can && !flat && !lost && !bare && (
        <button type="button" className="btn world-sound" aria-label="Sound" aria-pressed={sound.on} onClick={sound.toggle}>
          <svg className="glyph sz-lg" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 6 H4.5 L8 3 V13 L4.5 10 H2 Z" fill="currentColor" />
            <path d={sound.on ? "M10 6 Q11.2 8 10 10 M12 4.2 Q14.4 8 12 11.8" : "M10.5 6 L14.5 10 M14.5 6 L10.5 10"} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
          </svg>
        </button>
      )}
      {/* `#/merge`, the link in a message, opens the merge sheet here too. */}
      <MergeDock button={!flat && !launching && !lost && !elsewhere && !alone && readyToLaunch} projects={projects} onSheet={setSheet} onMerge={reviewOld || (oldChanges && !readyToLaunch) ? undefined : (prs) => { setClose(null); void startLaunches(prs, act, bump); }} />
      {cover && !bare && <MergeGlass cover={cover} aloud={aloud} onOpen={setGlass} onFix={(pr) => void sendFixes([pr])} />}
      {navigable && !elsewhere && <WorldNav steps={!!world?.rovers.length} rover={navRover} part={spot?.part ?? null} count={bots} onStep={step} onPart={(to) => spot && goTo(spot.slug, to, { play: false })} onList={() => setRoster(true)} />}
      {launching ? (
        <div className="world-rest">
          <Caption stop={{ key: launched?.key ?? next!.key, look: null, title: above && launches.length > 1 ? "Launching" : launched ? launched.title : "Counting down", said: [!(above && launches.length > 1) && launched?.said, launches.length > 1 && sequenceWords(launches)].filter(Boolean).join(" ") || "It lifts off when GitHub confirms the merge." }} label="Launches" />
        </div>
      ) : grounded ? (
        <section className="panel world-ask" aria-labelledby="world-ask">
          <h2 id="world-ask" className="t-title" tabIndex={-1}><span role="status">{grounded.title}</span></h2>
          {grounded.lines.map((line) => <p key={line}>{line}</p>)}
          <div className="world-three">
            {grounded.again.length > 0 ? (
              <button type="button" className="btn btn-primary btn-large" onClick={() => void startLaunches(grounded.again, act, bump)}>Try again</button>
            ) : grounded.fix.length > 0 && (
              <button type="button" className="btn btn-primary btn-large" onClick={() => void sendFixes(grounded.fix)}>{grounded.fix.length === 1 ? "Fix it" : "Fix them"}</button>
            )}
            <button type="button" className={grounded.again.length || grounded.fix.length ? "btn btn-large" : "btn btn-primary btn-large"} onClick={forgetLaunches}>{grounded.again.length || grounded.fix.length ? "Not now" : "OK"}</button>
          </div>
        </section>
      ) : refused !== null ? (
        <section className="panel world-ask" aria-labelledby="world-ask">
          <h2 id="world-ask" className="t-title" tabIndex={-1}><span role="status">{refused}</span></h2>
          <div className="world-three"><button type="button" className="btn btn-primary btn-large" onClick={() => setRefused(null)}>OK</button></div>
        </section>
      ) : decision ? (
        <Decide key={id} aloud={aloud && !(cover && glass === cover.key)} decision={decision} project={projects.find(({ slug }) => slug === decision.project) ?? null} sure={sure?.id === id ? sure.does : null} onSure={(does) => setSure(does && { id: id!, does })} onSay={answer} onOpen={() => open(decision.key)} onLater={() => putOff(decision.key)} onElse={() => setElsewhere(true)} onDone={() => setClose(null)} />
      ) : (
        <div className="world-rest">
          {(card || told) && !flat && !lost ? <SpotCard key={spotKey} words={(card ?? told)!} note={note} label={card ? "What is happening here" : `Status report ${tour.at + 1} of ${stops.length}`} more={opened} onMore={(on) => setMore(on ? spotKey : null)} /> : stop && <Caption stop={stop} label={`Status report ${tour.at + 1} of ${stops.length}`} />}
          <div className="world-three">
            {!flat && !lost && asks.length > 0 && <button type="button" className="btn btn-large" onClick={isReady}>I'm ready</button>}
            {lost && !settling ? <a className="btn" href={href({ name: "diary" })}>Operator diary</a> : other}
          </div>
        </div>
      )}
      {/* The list has a row of its own for them. */}
      {!lost && !launching && !flat && oldChanges && <button type="button" className="btn" aria-haspopup="dialog" onClick={openOld}>See old changes</button>}
      <PassingIdea project={alone || lost || launching || grounded || refused !== null || decision ? undefined
        : projects.find(({ slug }) => slug === catchUpProject(above ? null : visiting, projects))} />
      </div>
      {projects.length > 0 && !talking && <SayBar projects={projects} onUse={setAtBox} />}
      {roster && world && <BotList world={world} projects={projects} maybeMore={sessionRead.state === "error" || !!sessionRead.data?.gaps.length} onGo={(to) => goTo(to.slug, to.part, { play: !isBot(to.part), among: isBot(to.part) })} onClose={() => setRoster(false)} />}
      {elsewhere && (
        <SomethingElse decision={decision} onSay={answer} onLater={() => decision && putOff(decision.key)} onOpen={() => decision && open(decision.key)} onClose={() => setElsewhere(false)}>
          <a className="btn" href={href({ name: "next" })}>My next best step</a>
          <a className="btn" href={href({ name: "zen-talk" })}>Talk with Arcadia</a>
          <a className="btn" href={href({ name: "diary" })}>Operator diary</a>
          {!undrawn && (
            <button type="button" className="btn" onClick={swap}>
              {chose ? "Back to the rovers" : "Everything in a list"}
            </button>
          )}
          {!flat && (
            <button type="button" className="btn" aria-pressed={paused} onClick={() => {
                write(STILL_KEY, paused ? "0" : "1");
                setPaused(!paused);
              }}>
              Keep the rovers still
            </button>
          )}
          {/* The recap speaks over nothing, and nothing here stops it. */}
          <div onClickCapture={hush}>{recap}</div>
        </SomethingElse>
      )}
    </div>
  );
}

/** A place the view keeps for a while, however fast what it follows changes. */
function useSteady(wanted: string | null): string | null {
  const [kept, setKept] = useState(wanted);
  const since = useRef(0);
  useEffect(() => {
    if (wanted === kept) return;
    const timer = window.setTimeout(() => {
      since.current = Date.now();
      setKept(wanted);
    }, kept === null ? 0 : Math.max(0, since.current + LAUNCH_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [wanted, kept]);
  return kept ?? wanted;
}

/** What the scene is showing, in a few quiet words. It isn't announced as it changes: the list holds the same, all at once. */
function Caption({ stop, label }: { stop: Stop; label: string }) {
  return (
    <section key={stop.key} className="world-caption" aria-label={label}>
      <p className="t-heading">{stop.title}</p>
      {stop.said && <p>{stop.said}</p>}
    </section>
  );
}

/** The drawing. Its library is asked for only here, so nothing of it loads while the world is off. */
function Scene({ world, live, still, close, look, part, quick, launch, shown, onPick, onTouch, onPlain, onFail }: { world: Facts; live: boolean; still: boolean; close: string | null; look: string | null; /** What of it (views/spots.ts); null for the whole site. */ part: string | null; /** Launches: the view goes there without delay. */ quick: boolean; /** The merge being reported, as its report and its project; "hold" while a report waits, null when none does. */ launch: string | null; shown: React.RefObject<Facts | null>; onPick: (slug: string | null, bot?: string) => void; onTouch: () => void; onPlain: () => void; onFail: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<RoverScene | null>(null);
  const quiet = useReducedMotion() || still;
  const calls = useRef({ onPick, onTouch, onPlain, onFail });
  useEffect(() => {
    calls.current = { onPick, onTouch, onPlain, onFail };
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
          made = new RoverScene(canvas, { still: quietAtStart.current, onPick: (slug, bot) => calls.current.onPick(slug, bot), onTouch: () => calls.current.onTouch(), onPlain: () => calls.current.onPlain(), onFail: () => calls.current.onFail() });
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
    scene?.look(look, look !== null && look === close, quick, part);
  }, [scene, look, close, quick, part]);
  // Each rocket goes when its own report is up, so none leaves unseen.
  useEffect(() => {
    if (launch !== "hold") scene?.liftoff(launch === null || launch.endsWith("\n*") ? null : launch.split("\n")[1]);
  }, [scene, launch]);
  return <div ref={place} className="world-scene" aria-hidden="true" />;
}

const useReducedMotion = () => useMedia("(prefers-reduced-motion: reduce)");
