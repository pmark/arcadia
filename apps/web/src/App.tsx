import { useEffect, useState } from "react";
import type { Brand } from "./contract/operator.ts";
import { useRead } from "./client/data.tsx";
import { href, usePlace } from "./client/router.ts";
import { Sky } from "./sky/Sky.tsx";
import { Mark } from "./components/Mark.tsx";
import { Scope } from "./components/Scope.tsx";
import { StatusGlyph } from "./components/StatusGlyph.tsx";
import { Portfolio } from "./views/Portfolio.tsx";
import { Focus } from "./views/Focus.tsx";
import { Project } from "./views/Project.tsx";

/**
 * The persistent shell: Scene (sky), then the View for the current place,
 * then Overlays. The sky mounts once and never restarts across places.
 */
export function App() {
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
            <Weather />
            <SchemeSwitch />
          </div>
        </Scope>
        <Scope kind="project" brand={brand} className="main">
          <main key={place.name === "project" ? place.slug : place.name}>
            {place.name === "board" ? (
              <Focus step={place.step} />
            ) : place.name === "portfolio" ? (
              <Portfolio />
            ) : (
              <Project slug={place.slug} tab={place.tab} sheet={place.sheet} />
            )}
          </main>
        </Scope>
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
      {place.name !== "project" && (
        <span className="seg">
          <a className="seg-item" href={href({ name: "board", step: null })} aria-current={place.name === "board" ? "page" : undefined}>
            Focus
          </a>
          <a className="seg-item" href={href({ name: "portfolio" })} aria-current={place.name === "portfolio" ? "page" : undefined}>
            Projects
          </a>
        </span>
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
