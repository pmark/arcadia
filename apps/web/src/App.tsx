import { useEffect, useRef, useState } from "react";
import type { Brand, Portfolio as PortfolioT } from "./contract/operator.ts";
import { useRead } from "./client/data.tsx";
import { href, usePlace, type Place } from "./client/router.ts";
import { SessionProvider, useSession } from "./client/session.tsx";
import { VoiceProvider, useVoice } from "./voice/VoiceProvider.tsx";
import { ActivityTicker } from "./components/Activity.tsx";
import { Switcher } from "./components/Switcher.tsx";
import { CaptionDock, VoiceButtons } from "./components/VoiceDock.tsx";
import { Remote } from "./views/Remote.tsx";
import { Sky } from "./sky/Sky.tsx";
import { Mark } from "./components/Mark.tsx";
import { Scope } from "./components/Scope.tsx";
import { StatusGlyph } from "./components/StatusGlyph.tsx";
import { Portfolio } from "./views/Portfolio.tsx";
import { Focus } from "./views/Focus.tsx";
import { Project } from "./views/Project.tsx";
import { NewProject } from "./views/NewProject.tsx";
import { MergeDock } from "./components/MergeDock.tsx";
import { Companion } from "./components/Companion.tsx";
import { TalkProvider } from "./client/talk.tsx";

/**
 * `labs` is the voice preview (src/client/labs.ts), off by default. With it
 * off, the providers below render their children and nothing else.
 */
export function App({ labs = false }: { labs?: boolean }) {
  const place = usePlace();
  return (
    <SessionProvider enabled={labs} role={place.name === "remote" ? "remote" : "stage"}>
      <VoiceProvider enabled={labs}>
        <TalkProvider>
          <Shell labs={labs} />
        </TalkProvider>
      </VoiceProvider>
    </SessionProvider>
  );
}

/**
 * The persistent shell: Scene (sky), then the View for the current place,
 * then Overlays. The sky mounts once and never restarts across places.
 */
function Shell({ labs }: { labs: boolean }) {
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const projectBrand: Brand | null =
    place.name === "project" ? (portfolio.data?.projects.find((p) => p.slug === place.slug)?.brand ?? null) : null;
  const brand = place.name === "project" ? projectBrand : (portfolio.data?.brand ?? null);

  return (
    <>
      <Sky />
      <Scope kind="portfolio" brand={portfolio.data?.brand ?? null} className="shell">
        <Scope kind="project" brand={brand} as="header" className="chrome">
          <Places />
          <div className="chrome-tools">
            {labs && <ActivityTicker />}
            <Weather />
            {labs && <Switcher />}
            {labs && <VoiceButtons />}
            <SchemeSwitch />
          </div>
        </Scope>
        <Scope kind="project" brand={brand} className="main">
          <main key={place.name === "project" ? place.slug : place.name} data-labs={labs ? "" : undefined}>
            {place.name === "board" ? (
              <Focus step={place.step} focus={place.focus ?? null} />
            ) : place.name === "portfolio" ? (
              <Portfolio />
            ) : place.name === "new" ? (
              <NewProject />
            ) : place.name === "remote" ? (
              <Remote />
            ) : (
              <Project slug={place.slug} tab={place.tab} sheet={place.sheet} />
            )}
          </main>
        </Scope>
        {place.name !== "remote" && (
          // The bottom-right corner: the merge button beside the folded companion, neither over the other.
          <>
            <MergeDock />
            <Companion portfolio={portfolio.data ?? null} />
          </>
        )}
        {labs && <CaptionDock />}
        {labs && <StageSync portfolio={portfolio.data ?? null} />}
      </Scope>
    </>
  );
}

function Places() {
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const p = portfolio.data;
  const project = place.name === "project" ? p?.projects.find((x) => x.slug === place.slug) : undefined;
  return (
    <nav className="places" aria-label="Places">
      <a className="place" href={href({ name: "board", step: null })} aria-label="arcadia: Focus">
        <Scope kind="portfolio" brand={p?.brand ?? null}>
          <Mark brand={p?.brand ?? null} size="lg" fallback="arcadia" />
        </Scope>
        <span className="wordmark">arcadia</span>
      </a>
      {(place.name === "board" || place.name === "portfolio" || place.name === "new") && (
        <span className="seg">
          <a className="seg-item" href={href({ name: "board", step: null })} aria-current={place.name === "board" ? "page" : undefined}>
            Focus
          </a>
          <a className="seg-item" href={href({ name: "portfolio" })} aria-current={place.name === "portfolio" || place.name === "new" ? "page" : undefined}>
            Projects
          </a>
        </span>
      )}
      {place.name === "remote" && (
        <>
          <span className="place-sep crumb-remote" aria-hidden="true">
            /
          </span>
          <a className="place crumb-remote" href={href({ name: "remote" })} aria-current="page">
            <span>Remote</span>
          </a>
        </>
      )}
      {place.name === "project" && (
        <>
          <span className="place-sep" aria-hidden="true">
            /
          </span>
          <a className="place" href={href({ name: "project", slug: place.slug, tab: "map", sheet: null })} aria-current="page">
            <Mark brand={project?.brand ?? null} size="lg" fallback={project?.title ?? place.slug} />
            <span>{project?.title ?? place.slug}</span>
          </a>
        </>
      )}
    </nav>
  );
}

/** Health overall, as one glyph; the line and reasons are behind it. */
function Weather() {
  const weather = useRead("weather", (s) => s.weather());
  if (!weather.data) {
    const label = weather.state === "error" ? `Weather unavailable: ${weather.error.message}` : "Reading weather";
    return <StatusGlyph status="unknown" size="lg" label={label} />;
  }
  const w = weather.data;
  return (
    <span className="row-tight" title={[w.line, ...w.reasons].join("\n")}>
      <StatusGlyph status={w.health} size="lg" label={w.line} />
      <span className="t-small weather-line">{w.line}</span>
    </span>
  );
}

type Scheme = "auto" | "light" | "dark";
function SchemeSwitch() {
  const [scheme, setScheme] = useState<Scheme>(() => {
    try {
      const saved = localStorage.getItem("scheme");
      return saved === "light" || saved === "dark" ? saved : "auto";
    } catch {
      return "auto";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (scheme === "auto") delete root.dataset.scheme;
    else root.dataset.scheme = scheme;
    try {
      localStorage.setItem("scheme", scheme);
    } catch {
      /* storage off: the choice lasts this page */
    }
  }, [scheme]);
  const next: Record<Scheme, Scheme> = { auto: "light", light: "dark", dark: "auto" };
  return (
    <button type="button" className="btn btn-quiet" onClick={() => setScheme(next[scheme])} aria-label={`Colour scheme: ${scheme}. Change.`} title={`Scheme: ${scheme}`}>
      <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
        {scheme === "light" && <circle cx="8" cy="8" r="4" fill="currentColor" />}
        {scheme === "dark" && <path d="M10.5 2 A6 6 0 1 0 14 10 A5 5 0 0 1 10.5 2 Z" fill="currentColor" />}
        {scheme === "auto" && (
          <>
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 2 A6 6 0 0 1 8 14 Z" fill="currentColor" />
          </>
        )}
      </svg>
    </button>
  );
}

/** Where a device is, in words, for the other devices in the session. */
function placeLabel(place: Place, portfolio: PortfolioT | null): string {
  if (place.name === "portfolio") return "the portfolio";
  if (place.name === "new") return "a new project";
  if (place.name === "remote") return "the remote";
  if (place.name === "board") return "the Focus Board";
  const title = portfolio?.projects.find((p) => p.slug === place.slug)?.title ?? place.slug;
  if (place.sheet) return `${title}, a ${place.sheet.kind}`;
  return place.tab === "map" ? title : `${title}, ${place.tab}`;
}

/**
 * The stage's half of the shared session (UX-VISION.md §7): tell the other
 * devices what this screen shows, and go where the phone asks ("Show on the
 * big screen"). Focus is ephemeral and grants nothing.
 */
function StageSync({ portfolio }: { portfolio: PortfolioT | null }) {
  const session = useSession();
  const voice = useVoice();
  const place = usePlace();
  const live = !!session?.live;
  const hash = href(place);
  const label = placeLabel(place, portfolio);
  const focusCard = voice?.focusCardId ?? null;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  useEffect(() => {
    if (!live || place.name === "remote") return;
    sessionRef.current?.publishFocus({ hash, cardId: focusCard, label }, false);
  }, [live, hash, focusCard, label, place.name]);

  const isRemote = place.name === "remote";
  useEffect(() => {
    if (!live || isRemote) return;
    return sessionRef.current?.onEvent((ev) => {
      if (ev.kind !== "focus" || !ev.follow || ev.role !== "remote") return;
      if (ev.focus.cardId) voiceRef.current?.setFocusCardId(ev.focus.cardId);
      if (window.location.hash !== ev.focus.hash) window.location.hash = ev.focus.hash.slice(1);
    });
  }, [live, isRemote]);
  return null;
}
