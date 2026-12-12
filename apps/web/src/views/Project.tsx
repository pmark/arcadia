import { useEffect, useState } from "react";
import type { Brand, LoopProject, Persona } from "../contract/operator.ts";
import { useOverHttp, useRead, useWrite } from "../client/data.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { Insignia } from "../components/Insignia.tsx";
import { DocGlyph } from "./Conversation.tsx";
import { href, type Sheet, type Tab } from "../client/router.ts";
import { projectHealth } from "../design/status.ts";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { Mark } from "../components/Mark.tsx";
import { StatusPair } from "../components/StatusGlyph.tsx";
import { Conversation } from "./Conversation.tsx";
import { ProjectMap } from "./ProjectMap.tsx";
import { DocsList } from "./Docs.tsx";
import { Crew } from "./Crew.tsx";
import { RecordSheet } from "./Sheets.tsx";

export type FullProject = LoopProject & { brand: Brand | null };

/**
 * A Project is a room: the one conversation with its coordinator in the
 * middle, the map of what's being built beside it.
 */
export function Project({ slug, tab, sheet }: { slug: string; tab: Tab; sheet: Sheet }) {
  const project = useRead(`project:${slug}`, (s) => s.project(slug));
  const people = useRead("personas", (s) => s.personas());
  const { run, busy, error: pauseError } = useWrite();
  // On a phone the room shows one pane at a time; the desk shows both.
  const [pane, setPane] = useState<"talk" | "map">(tab === "map" ? "talk" : "map");
  // Docs and Crew live in the map pane: a route to them shows that pane.
  useEffect(() => {
    if (tab === "docs" || tab === "crew") setPane("map");
  }, [tab]);
  // The voice preview's "show the conversation" on a phone.
  useEffect(() => {
    const on = (e: Event) => setPane((e as CustomEvent<"talk" | "map">).detail === "talk" ? "talk" : "map");
    window.addEventListener("arcadia:pane", on);
    return () => window.removeEventListener("arcadia:pane", on);
  }, []);

  if (!project.data) return project.state === "error" ? <Failed error={project.error} /> : <Reading what="the project" />;
  const p = project.data;
  const crew: Persona[] = people.data ?? [];
  const health = projectHealth(p);

  return (
    <div className="project" data-pane={pane}>
      <Stale read={project} />
      <header className="project-head row panel">
        <span className="project-head-mark">
          <Mark brand={p.brand} size="xl" fallback={p.title} />
        </span>
        <div className="grow">
          <h1 className="t-title project-title">{p.title}</h1>
          <StatusPair status={health} size="sm" word={p.settings.paused ? "Paused" : undefined} />
        </div>
        <MemoryChip slug={slug} people={crew} />
        <button
          type="button"
          className="btn"
          aria-pressed={p.settings.paused}
          disabled={busy}
          onClick={() => void run((s) => s.setPaused(slug, !p.settings.paused))}
          title={p.settings.paused ? "Resume: the loop may start this project's tasks again." : "Pause: the loop starts no new tasks here. Running ones finish."}
        >
          <PauseGlyph paused={p.settings.paused} />
          <span className="pause-word">{p.settings.paused ? "Resume" : "Pause"}</span>
        </button>
      </header>
      {pauseError && <Failed error={pauseError} />}

      {/* Phone: one row of four (Talk, Map, Docs, Crew). The desk shows Talk beside the map, which has its own tabs. */}
      <nav className="seg pane-switch" aria-label="Views">
        <button type="button" aria-current={pane === "talk" ? "page" : undefined} onClick={() => setPane("talk")}>
          Talk
        </button>
        {(["map", "docs", "crew"] as const).map((t) => (
          <a
            key={t}
            className="seg-item"
            href={href({ name: "project", slug, tab: t, sheet: null })}
            aria-current={pane === "map" && tab === t ? "page" : undefined}
            onClick={() => setPane("map")}
          >
            {t === "map" ? "Map" : t === "docs" ? "Docs" : "Crew"}
          </a>
        ))}
      </nav>

      <section aria-label="Conversation" className="pane-talk">
        <Conversation key={p.slug} project={p} people={crew} />
      </section>

      <aside className="panel side stack pane-map" aria-label="Project map">
        <nav className="seg tabs" role="tablist" aria-label="Views">
          {(["map", "docs", "crew"] as const).map((t) => (
            <a key={t} role="tab" className="seg-item" aria-selected={tab === t} href={href({ name: "project", slug, tab: t, sheet: null })}>
              {t === "map" ? "Map" : t === "docs" ? "Docs" : "Crew"}
            </a>
          ))}
        </nav>
        {tab === "map" && <ProjectMap project={p} people={crew} current={sheet} />}
        {tab === "docs" && <DocsList slug={slug} />}
        {tab === "crew" && <Crew project={p} people={crew} />}
      </aside>

      {sheet && <RecordSheet project={p} people={crew} sheet={sheet} />}
    </div>
  );
}

/**
 * What the coordinator knows: the Project's docs index, which a fresh
 * coordinator session is given (server/memory.ts). Shown only when a live
 * coordinator answers here, so the claim is true. Opens the Docs tab.
 */
function MemoryChip({ slug, people }: { slug: string; people: Persona[] }) {
  const coordinator = useCoordinatorStatus(useOverHttp());
  const docs = useRead(`docs:${slug}`, (s) => s.docs(slug));
  if (!coordinator.live || !docs.data) return null;
  const persona = coordinator.persona ?? "rowan";
  const name = people.find((p) => p.id === persona)?.name ?? "The coordinator";
  const n = docs.data.entries.length;
  const sentence = n === 0 ? `${name} has no notes yet: ${docs.data.indexPath} is empty or missing` : `${name} knows ${n} ${n === 1 ? "note" : "notes"} from ${docs.data.indexPath}`;
  return (
    <a className="ref memory-chip" href={href({ name: "project", slug, tab: "docs", sheet: null })} aria-label={`${sentence}. Open the docs.`} title="What the coordinator knows about this project">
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
    </a>
  );
}

function PauseGlyph({ paused }: { paused: boolean }) {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      {paused ? <path d="M4 2.5 L13.5 8 L4 13.5 Z" fill="currentColor" /> : <path d="M4 2.5 H7 V13.5 H4 Z M9 2.5 H12 V13.5 H9 Z" fill="currentColor" />}
    </svg>
  );
}
