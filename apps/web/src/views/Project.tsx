import { ActiveWork } from "../components/ActiveWork.tsx";
import type { CatchUp } from "../components/CatchUpFab.tsx";
import { Compass } from "../components/Compass.tsx";
import { TapRow } from "../components/TapRow.tsx";
import { coordinatorName } from "../contract/personaNames.ts";
import { useTalk } from "../client/talk.tsx";
import { activeTasks } from "../design/activeTasks.ts";
import { useEffect, useRef, useState } from "react";
import { isOpenCard, type Brand, type LoopProject, type Persona } from "../contract/operator.ts";
import { useOverHttp, useRead, useWrite } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { Insignia } from "../components/Insignia.tsx";
import { DocGlyph } from "./Conversation.tsx";
import { go, href, isThreadSheet, type Sheet, type Tab } from "../client/router.ts";
import { projectHealth } from "../design/status.ts";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { Mark } from "../components/Mark.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { STATUS_WORD } from "../design/status.ts";
import { History } from "./Conversation.tsx";
import { Room } from "./Room.tsx";
import { PlansList } from "./Plans.tsx";
import { DocsList } from "./Docs.tsx";
import { Crew } from "./Crew.tsx";
import { RecordSheet } from "./Sheets.tsx";
import { useMenu } from "../components/useMenu.ts";
import { LearnedList, SparkGlyph, useLearnedCount } from "./Learned.tsx";
import { ProjectVelocity } from "./Velocity.tsx";
import { LibraryList } from "./Library.tsx";
import { SettingsView } from "./Settings.tsx";
import { ProjectSite } from "./ProjectSite.tsx";
import { ProductUsage } from "./Usage.tsx";
import { ProjectExperiments } from "./ProjectExperiments.tsx";
import { useProjectExperiments } from "../client/lab.ts";

export type FullProject = LoopProject & { brand: Brand | null; icon?: string | null };

/**
 * What Pause affects, and what it leaves alone, as the loop applies it
 * (src/loop/rails.ts projectCap, tick.ts restartAttempt): no new worker and
 * no restart of a stalled one; running work, the room and requests go on.
 */
export const PAUSE_EFFECT = "Pause stops Autopilot starting new steps in this project, including restarts of stalled ones. Steps already running finish. You can still talk here and answer requests.";
export const PAUSED_EFFECT = "Paused: Autopilot starts no new steps here and restarts none. Steps already running finish; talking and answering still work.";

/** Views that a route opens straight into the views pane (Plans opens only when chosen). */
const inPane = (tab: Tab) => tab === "docs" || tab === "crew" || tab === "learned" || tab === "library" || tab === "history" || tab === "velocity" || tab === "settings" || tab === "site" || tab === "experiments";

/** Where the room and a view show one at a time (app.css hides .pane-talk below this width). */
export const NARROW = "(max-width: 56.25em)"; // app.css writes it in px: 56.25 × 16

/** What is above a view arrives in parts; on a slow phone the last one can take this long. */
const SETTLE_MS = 10_000;

/**
 * Keep a view that starts low on the page at the top of the screen while what
 * is above it arrives. Any touch, key or wheel ends it, so it never fights the reader.
 */
function holdAtTop(el: HTMLElement | null): (() => void) | undefined {
  const page = el?.parentElement;
  if (!el || !page || typeof ResizeObserver === "undefined") return;
  const place = () => {
    if (el.getBoundingClientRect().top + window.scrollY > window.innerHeight / 2) el.scrollIntoView({ block: "start", behavior: "instant" });
  };
  const seen = new ResizeObserver(place);
  const touches = ["pointerdown", "wheel", "touchstart", "keydown"] as const;
  const stop = () => {
    seen.disconnect();
    clearTimeout(timer);
    for (const t of touches) window.removeEventListener(t, stop);
  };
  const timer = setTimeout(stop, SETTLE_MS);
  for (const t of touches) window.addEventListener(t, stop, { passive: true });
  seen.observe(page); // its parts come and go as they are read, and each one changes its height
  place();
  return stop;
}

/** A thread renders in the room, so where the room hides behind a view (a phone) an open thread shows the room. */
export const threadShowsRoom = (sheet: Sheet, narrow: boolean): boolean => narrow && isThreadSheet(sheet);

/**
 * A Project is a room (views/Room.tsx): its head, a condensed list of the
 * threads that need the operator, and the composer. The plans, docs, crew,
 * what has been learned and the whole conversation (History) open from the
 * room's views menu, beside the room on a desk and in its place on a phone.
 */
export function Project({ slug, tab, sheet, row = null, field = null, experiment = null, recap = null }: { /** "Catch me up", which the page offers as a row (components/CatchUpFab.tsx). */ recap?: Pick<CatchUp, "phase" | "press"> | null; slug: string; tab: Tab; sheet: Sheet; row?: string | null; field?: string | null; experiment?: string | null }) {
  const project = useRead(`project:${slug}`, (s) => s.project(slug));
  const people = useRead("personas", (s) => s.personas());
  // The same read as the room's: a request waiting here folds Active work above it.
  const cards = useRead(`cards:${slug}`, (s) => s.cards({ project: slug }));
  const waiting = (cards.data ?? []).filter((c) => isOpenCard(c)).length;
  const { run, busy, error: pauseError } = useWrite();
  const { send } = useTalk();
  // The room alone until a view is opened; then a desk shows both and a phone shows the view.
  const [pane, setPane] = useState<"talk" | "map">(inPane(tab) ? "map" : "talk");
  // Docs, Crew, Learned and History live in the views pane: a route to them shows that pane.
  useEffect(() => {
    if (inPane(tab)) setPane("map");
  }, [tab]);
  // The views sit below the project's next step and active work, so a link that opens one brings it to the top of the screen.
  const view = useRef<HTMLElement>(null);
  const ready = project.data !== undefined;
  useEffect(() => {
    if (!ready || !inPane(tab) || pane !== "map") return;
    return holdAtTop(view.current);
  }, [ready, tab, pane]);
  // A thread opened from a view (History's thread mark, or by voice) must not open behind it on a phone.
  const threadOpen = isThreadSheet(sheet);
  useEffect(() => {
    const narrow = typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
    if (threadShowsRoom(sheet, narrow)) setPane("talk");
  }, [threadOpen, sheet?.id, tab]);
  // Opening a view moves focus to its tabs; closing it returns focus to the Views button.
  // Every explicit choice moves focus once it has drawn, whether or not the pane changed.
  // One pending focus move at a time, dropped if another choice or a navigation comes first.
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const show = (next: "talk" | "map", focus?: string) => {
    setPane(next);
    const sel = focus ?? (next === "map" ? ".pane-map [aria-selected='true']" : ".project-head .views-button");
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`.project[data-pane="${next}"] ${sel}`);
        el?.focus();
      });
    });
  };
  // Voice: "show the conversation" / "show the map". Going back to the conversation leaves Docs or Crew out of the address too.
  useEffect(() => {
    const on = (e: Event) => {
      const talk = (e as CustomEvent<"talk" | "map">).detail === "talk";
      if (talk && inPane(tab)) go({ name: "project", slug, tab: "map", sheet });
      setPane(talk ? "talk" : "map");
    };
    window.addEventListener("arcadia:pane", on);
    return () => window.removeEventListener("arcadia:pane", on);
  }, [tab, slug, sheet]);

  if (!project.data) return project.state === "error" ? <Failed error={project.error} /> : <Reading what="the project" card="wide" />;
  const p = project.data;
  const crew: Persona[] = people.data ?? [];
  const health = projectHealth(p);

  return (
    <div className="project" data-pane={pane}>
      <Stale read={project} />
      <header className="project-head row panel">
        <span className="project-head-mark">
          <Mark brand={p.brand} size="xl" fallback={p.title} icon={p.icon} project={p.slug} />
        </span>
        <h1 className="t-title project-title">{p.title}</h1>
        <span className="project-health row-tight">
          <StatusGlyph status={health} size="md" />
          <span className="t-heading">{p.settings.paused ? "Paused" : STATUS_WORD[health]}</span>
        </span>
        <MemoryChip slug={slug} people={crew} onOpen={() => setPane("map")} />
        <button
          type="button"
          className="btn pause-button"
          aria-pressed={p.settings.paused}
          aria-describedby={`pause-effect-${slug}`}
          disabled={busy}
          onClick={() => void run((s) => s.setPaused(slug, !p.settings.paused))}
        >
          <PauseGlyph paused={p.settings.paused} />
          <span className="pause-word">{p.settings.paused ? "Resume" : "Pause"}</span>
        </button>
        <ViewsMenu slug={slug} onOpen={() => show("map")} />
        {/* Exactly what Pause does, in the button's description; shown while paused, so the state explains itself. */}
        <p id={`pause-effect-${slug}`} className={`t-small pause-effect${p.settings.paused ? "" : " sr-only"}`}>
          {p.settings.paused ? PAUSED_EFFECT : PAUSE_EFFECT}
        </p>
      </header>
      {/* Where this project is heading, how it is going, why it stalls and what to do next (design/compass.ts). */}
      <Compass key={`compass:${slug}`} project={p} cards={cards.data ?? []} people={crew} rows={(
        <>
          <TapRow onPress={() => {
            // A phone with a view open hides the conversation: close the view, then put the caret in the composer.
            if (tab !== "map") go({ name: "project", slug, tab: "map", sheet });
            show("talk", ".room-composer textarea");
          }}>{`Talk to ${coordinatorName()}`}</TapRow>
          {(recap?.phase === "idle" || recap?.phase === "failed") && <TapRow onPress={() => void recap.press(send, "project")}>{`Catch me up on ${p.title}`}</TapRow>}
        </>
      )} />
      <ActiveWork key={slug} projects={[{ ...p, activeTasks: activeTasks(p.tasks, p.settings) }]} people={crew} single waiting={waiting} />
      {pauseError && <Failed error={pauseError} />}

      <section aria-label="Room" className="pane-talk">
        <Room key={p.slug} project={p} people={crew} sheet={isThreadSheet(sheet) ? sheet : null} />
      </section>

      {pane === "map" && (
        <aside ref={view} className="panel side stack pane-map" aria-label="Project views">
          <div className="row pane-map-head">
            <ViewTabs slug={slug} tab={tab} />
            <button type="button" className="btn btn-quiet" onClick={() => {
                // Leave Docs or Crew in the address and a reload would open them again.
                if (tab !== "map") go({ name: "project", slug, tab: "map", sheet });
                show("talk");
              }}
              aria-label="Close the views and go back to the conversation" title="Back to the conversation">
              <CloseGlyph />
            </button>
          </div>
          {tab === "map" && <PlansList project={p} people={crew} current={sheet} />}
          {tab === "docs" && <DocsList slug={slug} />}
          {tab === "crew" && <Crew project={p} people={crew} />}
          {tab === "learned" && <LearnedList slug={slug} />}
          {tab === "library" && <LibraryList slug={slug} people={crew} project={p} />}
          {tab === "history" && <History project={p} people={crew} />}
          {tab === "velocity" && <ProjectVelocity slug={slug} />}
          {/* Who finds, uses and buys it, beside how fast it ships. Nothing for a Project with no live product. */}
          {tab === "velocity" && <ProductUsage slug={slug} />}
          {/* An editor starts from the saved value, so it waits for the host's own answer. */}
          {tab === "settings" && (project.state === "reading" ? <Reading what="the settings" /> : <SettingsView project={p} row={row} field={field} />)}
          {tab === "site" && <ProjectSite key={slug} slug={slug} />}
          {tab === "experiments" && <ProjectExperiments slug={slug} title={p.title} experiment={experiment} />}
        </aside>
      )}

      {sheet && !isThreadSheet(sheet) && <RecordSheet project={p} people={crew} sheet={sheet} />}
    </div>
  );
}

/**
 * What the coordinator knows: the Project's docs index, which a fresh
 * coordinator session is given (server/memory.ts). Shown only when a live
 * coordinator answers here, so the claim is true. Opens the Docs tab.
 */
function MemoryChip({ slug, people, onOpen }: { slug: string; people: Persona[]; onOpen: () => void }) {
  const coordinator = useCoordinatorStatus(useOverHttp());
  const docs = useRead(`docs:${slug}`, (s) => s.docs(slug));
  const learned = useLearnedCount(slug);
  if (!coordinator.live || !docs.data) return null;
  const persona = coordinator.persona ?? "rowan";
  const name = people.find((p) => p.id === persona)?.name ?? "The coordinator";
  const n = docs.data.entries.length;
  const learnedPart = learned && learned.count > 0 ? `, ${learned.count} learned` : "";
  const confirmPart = learned && learned.toConfirm > 0 ? `, ${learned.toConfirm} to confirm` : "";
  const sentence = `${n === 0 ? `${name} has no notes yet: ${docs.data.indexPath} is empty or missing` : `${name} knows ${n} ${n === 1 ? "note" : "notes"} from ${docs.data.indexPath}`}${learnedPart}${confirmPart}`;
  return (
    <a className="ref memory-chip" href={href({ name: "project", slug, tab: "docs", sheet: null })} aria-label={`${sentence}. Open the docs.`} title="What the coordinator knows about this project" onClick={onOpen}>
      <Insignia persona={persona} size="md" people={people} />
      <span className="memory-words" aria-hidden="true">
        {n === 0 ? (
          <>{name} has no notes yet</>
        ) : (
          <>
            {name} knows <strong>{n} {n === 1 ? "note" : "notes"}</strong> from {docs.data.indexPath}
          </>
        )}
      </span>
      <DocGlyph />
      {learned && learned.count + learned.toConfirm > 0 && (
        <span className="memory-learned" aria-hidden="true">
          <SparkGlyph />
          {learned.count > 0 && <strong>{learned.count}</strong>}
          {learned.toConfirm > 0 && <span className="memory-confirm">· {learned.toConfirm} to confirm</span>}
        </span>
      )}
    </a>
  );
}

/**
 * The views pill. On a narrow phone the five names don't fit: the pill scrolls
 * sideways, keeps the chosen one in view, and fades the edge that has more
 * (data-more), so nothing runs under the close button or reads as cut off.
 */
function ViewTabs({ slug, tab }: { slug: string; tab: Tab }) {
  const strip = useRef<HTMLElement>(null);
  const views = shownViews(useProjectExperiments(slug, false).state?.on ?? false, tab);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const chosen = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (chosen && el.scrollWidth > el.clientWidth) {
      const left = chosen.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
      if (left < el.scrollLeft || left + chosen.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left - (el.clientWidth - chosen.offsetWidth) / 2;
    }
    const mark = () => {
      const start = el.scrollLeft > 2;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      if (start || end) el.dataset.more = start && end ? "both" : start ? "start" : "end";
      else delete el.dataset.more;
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(mark);
    seen?.observe(el);
    return () => {
      el.removeEventListener("scroll", mark);
      seen?.disconnect();
    };
  }, [tab]);
  return (
    <nav ref={strip} className="seg tabs grow" role="tablist" aria-label="Views">
      {views.map((t) => (
        <a key={t} role="tab" className="seg-item" aria-selected={tab === t} href={href({ name: "project", slug, tab: t, sheet: null })}>
          {VIEW_WORD[t]}
        </a>
      ))}
    </nav>
  );
}

/**
 * Every room's views, in menu order. Site is the project's own website: its settings, Preview and Publish.
 * Experiments shows only once turned on in the project's Settings. Velocity shows by default, with no address parameter or browser flag.
 */
export const VIEWS: Tab[] = ["map", "docs", "crew", "learned", "library", "history", "site", "experiments", "settings", "velocity"];
const VIEW_WORD: Record<Tab, string> = { map: "Plans", docs: "Docs", crew: "Crew", learned: "Learned", library: "Library", history: "History", velocity: "Velocity", settings: "Settings", site: "Site", experiments: "Experiments" };

/** The views a room shows: Experiments only while on, or while a link has it open (its page says it is off). */
export const shownViews = (experimentsOn: boolean, tab?: Tab): Tab[] => VIEWS.filter((t) => t !== "experiments" || experimentsOn || tab === "experiments");

/** The room's other views, one button away: the plans, the docs, the crew, what has been learned, what it made (Library), the whole conversation, its Settings. */
export function ViewsMenu({ slug, onOpen }: { slug: string; onOpen: () => void }) {
  const { open, setOpen, close, button, panel, id } = useMenu();
  const views = shownViews(useProjectExperiments(slug, false).state?.on ?? false);
  return (
    <div className="more">
      <button ref={button} type="button" className="btn btn-quiet views-button" aria-expanded={open} aria-controls={id} aria-label={`Views: ${views.map((t) => VIEW_WORD[t].toLowerCase()).join(", ").replace(/, ([^,]+)$/, " and $1")}`} onClick={() => setOpen(!open)}>
        <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <rect x="2" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span className="views-word">Views</span>
      </button>
      {open && (
        <div ref={panel} id={id} className="more-panel panel stack views-panel" role="group" aria-label="Views">
          {views.map((t) => (
            <a
              key={t}
              className="btn btn-quiet menu-item"
              href={href({ name: "project", slug, tab: t, sheet: null })}
              onClick={() => {
                onOpen();
                close(false);
              }}
            >
              <span className="grow">{VIEW_WORD[t]}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function CloseGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function PauseGlyph({ paused }: { paused: boolean }) {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      {paused ? <path d="M4 2.5 L13.5 8 L4 13.5 Z" fill="currentColor" /> : <path d="M4 2.5 H7 V13.5 H4 Z M9 2.5 H12 V13.5 H9 Z" fill="currentColor" />}
    </svg>
  );
}
