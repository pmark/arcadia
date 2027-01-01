/** Getting around the rover world (views/spots.ts): the way through one project, what stands at a stop, and the list of every session. */
import { useEffect, useRef, useState } from "react";
import type { PersonaId, ProjectSummary } from "../contract/operator.ts";
import { BASE, botWords, ROVER, sessionCount, type Spot, type SpotWords } from "../views/spots.ts";
import type { Rover, World } from "../views/world.ts";
import { AgentsNow } from "./AgentsNow.tsx";
import { Insignia } from "./Insignia.tsx";
import { Mark } from "./Mark.tsx";
import { useSheetFocus } from "./useSheetFocus.ts";

const Picture = ({ part }: { part: string }) => (
  <svg className="glyph sz-lg" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
    {part === BASE ? <path d="M1.5 13 V11 A5 5 0 0 1 11.5 11 V13 Z M12.5 13 V7 H15 V13 Z" />
      : part === ROVER ? <path d="M2 7 H14 V10 H2 Z M10 3 H13 V5 H12.2 V7 H11 V5 H10 Z M4 14 A2 2 0 1 1 4.01 14 Z M12 14 A2 2 0 1 1 12.01 14 Z M8 14 A2 2 0 1 1 8.01 14 Z" />
      : <path fillRule="evenodd" d="M7.4 1 H8.6 V3 H7.4 Z M3 7.5 A5 4.5 0 0 1 13 7.5 V12 H3 Z M5.2 7 V9 H7 V7 Z M9 7 V9 H10.8 V7 Z M4.5 13 H11.5 V14.5 H4.5 Z" />}
  </svg>
);

const Arrow = ({ back }: { back?: boolean }) => (
  <svg className="glyph sz-lg" viewBox="0 0 16 16" aria-hidden="true">
    <path d={back ? "M10 3 L5 8 L10 13" : "M6 3 L11 8 L6 13"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function WorldNav({ rover, part, count, steps, onStep, onPart, onList }: {
  /** The project the view is at, or null over the whole plain. */
  rover: Rover | null;
  part: string | null;
  /** Sessions under way. */
  count: number;
  /** There is somewhere to step to. */
  steps: boolean;
  onStep: (by: 1 | -1) => void;
  onPart: (part: string) => void;
  onList: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = strip.current?.querySelector<HTMLElement>("[aria-current]");
    // Only the strip itself moves, never the page.
    if (at && strip.current) strip.current.scrollLeft = at.offsetLeft - (strip.current.clientWidth - at.clientWidth) / 2;
  }, [part, rover?.slug]);
  const stop = (at: string, name: string, persona: PersonaId | null = null) => (
    <button key={at} type="button" className="world-stop" aria-label={name} title={name} aria-current={part === at ? "true" : undefined} onClick={() => onPart(at)}>
      {persona ? <Insignia persona={persona} decorative /> : <Picture part={at} />}
    </button>
  );
  return (
    <nav className="world-nav" aria-label="Getting around">
      <button type="button" className="btn" aria-label="Back one stop" disabled={!steps} onClick={() => onStep(-1)}><Arrow back /></button>
      <div ref={strip} className="world-strip">
        {rover && (
          <>
            {stop(BASE, `${rover.name}: its base`)}
            {stop(ROVER, `${rover.name}: its rover`)}
            {rover.crew.map((bot) => stop(bot.id, `${bot.who}: ${bot.title}`, bot.persona))}
          </>
        )}
      </div>
      <button type="button" className="btn" aria-label="Next stop" disabled={!steps} onClick={() => onStep(1)}><Arrow /></button>
      <button type="button" className="btn" aria-haspopup="dialog" aria-label={`${count} ${count === 1 ? "robot" : "robots"}: see the list`} onClick={onList}><Picture part="bot" /> {count}</button>
    </nav>
  );
}

/** A stop's few words. The rest is behind "More", and its own page behind that. */
export function SpotCard({ words, note, label, more, onMore }: { words: SpotWords; /** Which robot of how many. */ note?: string | null; label: string; more: boolean; onMore: (open: boolean) => void }) {
  const { title, said, facts, link } = words;
  return (
    <section className="world-caption world-spot" aria-label={label}>
      {note && <p className="t-small">{note}</p>}
      <p className="t-heading">{title}</p>
      {said && <p>{said}</p>}
      {more && (
        <>
          {facts.length > 0 && <dl className="world-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
          {link && <a className="btn" href={link.to}>{link.words}</a>}
        </>
      )}
      <button type="button" className="btn btn-quiet" aria-expanded={more} onClick={() => onMore(!more)}>{more ? "Less" : "More"}</button>
    </section>
  );
}

/** Every session under way, by project; a tap goes there. Below them, every project. */
export function BotList({ world, projects, maybeMore, onGo, onClose }: { world: World; projects: readonly ProjectSummary[]; /** Sessions Arcadia has no way to see. */ maybeMore: boolean; onGo: (spot: Spot) => void; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useSheetFocus(sheet, "bots");
  const [now] = useState(() => Date.now());
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const count = sessionCount(world.rovers, world.guests);
  const unnamed = count - world.guests.length - world.rovers.reduce((n, { crew }) => n + crew.length, 0);
  const brandOf = (slug: string) => projects.find((project) => project.slug === slug)?.brand ?? null;
  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={onClose} />
      <div ref={sheet} className="sheet stack-group world-bots" role="dialog" aria-modal="true" aria-labelledby="world-bots" tabIndex={-1}>
        <div className="spread">
          <h2 id="world-bots" className="t-title">{count === 0 ? "No robot is at work" : `${count} ${count === 1 ? "robot" : "robots"}`}</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>Back</button>
        </div>
        {world.unchecked ? <p>Arcadia couldn't check everything, so there may be more.</p> : maybeMore && <p className="t-small">There may be more: Arcadia can't see every coding agent.</p>}
        <ul className="world-bot-list">
          {world.rovers.flatMap((rover) => rover.crew.map((bot) => (
            <li key={bot.id}>
              <button type="button" className="world-bot" onClick={() => onGo({ slug: rover.slug, part: bot.id })}>
                <Mark brand={rover.brand} size="md" fallback={rover.name} project={rover.slug} decorative />
                <span>
                  <strong>{bot.title}</strong>
                  <span className="t-small">{rover.name}. {botWords(bot, rover.slug, now).said}</span>
                </span>
                {bot.persona && <Insignia persona={bot.persona} decorative />}
              </button>
            </li>
          )))}
          {world.guests.map((bot) => {
            const words = botWords(bot, null, now);
            return (
              <li key={bot.id}>
                <a className="world-bot" href={words.link!.to}>
                  <span><strong>{bot.title}</strong><span className="t-small">In no project here. {words.said}</span></span>
                </a>
              </li>
            );
          })}
        </ul>
        {unnamed > 0 && <p className="t-small">{unnamed === 1 ? "One more is working, but this host doesn't say on what." : `${unnamed} more are working, but this host doesn't say on what.`}</p>}
        <AgentsNow projects={projects} only="recent" />
        <section className="stack" aria-labelledby="world-projects">
          <h3 id="world-projects" className="t-heading">Projects</h3>
          <div className="world-ways">
            {world.rovers.map(({ slug, name }) => (
              <button key={slug} type="button" className="btn" onClick={() => onGo({ slug, part: BASE })}><Mark brand={brandOf(slug)} size="md" fallback={name} project={slug} decorative /> {name}</button>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
