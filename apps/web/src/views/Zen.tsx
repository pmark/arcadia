import { useEffect, useRef, useState } from "react";
import type { DecisionCard, ProjectSummary } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { setZenFull } from "../client/zen.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { markName, moreAfter, zenState } from "./zen.ts";

/**
 * Zen Mode's home (Zen design §4.1 to §4.3, §4.7): one sentence on a panel
 * over the sky, a mark per project that says its one-sentence state in place,
 * and, when something needs the operator, one button into the asks, one at a
 * time, each in everyday words. No lists, no counts of zero, no history.
 */
export function Zen() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const [asking, setAsking] = useState(false);
  const p = portfolio.data;
  const left = cards.data ? cards.data.filter((card) => card.answer === null && (card.kind === "needs-you" || card.kind === "failed")).length : 0;
  // Back to calm by itself once the last ask is answered, so a later ask waits for "Show me" again.
  useEffect(() => {
    if (asking && cards.data && left === 0) setAsking(false);
  }, [asking, cards.data, left]);
  // Never "All calm" before the asks are read: not knowing isn't calm.
  if (!p || !cards.data) {
    const failed = portfolio.state === "error" || cards.state === "error";
    return (
      <section className="zen" aria-busy="true">
        <div className="panel zen-panel">
          <h1 className="t-title zen-sentence">{failed ? "Arcadia can't be reached right now." : "One moment."}</h1>
        </div>
      </section>
    );
  }
  const state = zenState(p, cards.data ?? []);
  const projectOf = (slug: string) => p.projects.find((project) => project.slug === slug) ?? null;
  if (asking && state.asks.length > 0) {
    return <ZenAsk card={state.asks[0]} left={state.asks.length - 1} project={projectOf(state.asks[0].project)} onBack={() => setAsking(false)} />;
  }
  return <ZenHome sentence={state.sentence} line={state.line} asks={state.asks} projects={p.projects} onShow={() => setAsking(true)} backFromAsks={asking} />;
}

function ZenHome({ sentence, line, asks, projects, onShow, backFromAsks }: { sentence: string; line: string; asks: DecisionCard[]; projects: ProjectSummary[]; onShow: () => void; backFromAsks: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Back from the last ask: focus the calm sentence, so a screen reader hears where it landed.
  useEffect(() => {
    if (backFromAsks) heading.current?.focus();
  }, [backFromAsks]);
  const asking = new Set(asks.map((card) => card.project));
  const shown = open ? projects.find((project) => project.slug === open) : undefined;
  return (
    <section className="zen" aria-labelledby="zen-sentence">
      <div className="panel zen-panel stack">
        <h1 id="zen-sentence" className="t-display zen-sentence" ref={heading} tabIndex={-1}>
          {asks.length > 0 && (
            <span className="zen-amber" aria-hidden="true">
              ▲{" "}
            </span>
          )}
          {sentence}
        </h1>
        {line && <p className="zen-line">{line}</p>}
        {asks.length > 0 && (
          <div>
            <button type="button" className="btn btn-primary btn-large zen-show" onClick={onShow}>
              Show me
            </button>
          </div>
        )}
      </div>
      {projects.length > 0 && (
        <div className="panel zen-panel">
          <ul className="zen-marks" aria-label="Projects">
            {projects.map((project) => {
              const needs = asking.has(project.slug);
              return (
                <li key={project.slug}>
                  <Scope kind="project" brand={project.brand}>
                    <button
                      type="button"
                      className="zen-mark"
                      aria-label={markName(project, needs)}
                      aria-expanded={open === project.slug}
                      aria-controls="zen-said"
                      data-needs={needs ? "" : undefined}
                      onClick={() => setOpen(open === project.slug ? null : project.slug)}
                    >
                      <Mark brand={project.brand} size="lg" fallback={project.title} decorative />
                      <span className="zen-mark-glyph" aria-hidden="true">
                        {needs ? <span className="zen-amber">▲</span> : <StatusGlyph status={project.paused ? "idle" : project.health} size="sm" />}
                      </span>
                    </button>
                  </Scope>
                </li>
              );
            })}
          </ul>
          <p id="zen-said" className="zen-said" aria-live="polite">
            {shown ? (shown.summary.trim() ? `${shown.title}: ${shown.summary.trim().replace(/[.]*$/, ".")}` : `${shown.title}.`) : ""}
          </p>
        </div>
      )}
      <ZenFoot />
    </section>
  );
}

function ZenAsk({ card, left, project, onBack }: { card: DecisionCard; left: number; project: ProjectSummary | null; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Each new ask takes focus, so the operator always hears which one is in front of them.
  useEffect(() => {
    heading.current?.focus();
  }, [card.id]);
  const more = moreAfter(left);
  return (
    <section className="zen zen-ask" aria-labelledby="zen-ask-where">
      <Scope kind="project" brand={project?.brand ?? null}>
        <div className="panel zen-panel stack">
          <div className="row">
            <button type="button" className="btn btn-quiet" onClick={onBack} aria-label="Back to calm">
              ‹ Back
            </button>
            <span className="grow" />
            {more && <span className="t-small zen-more">{more}</span>}
          </div>
          <h1 id="zen-ask-where" className="t-heading row" ref={heading} tabIndex={-1}>
            {project && <Mark brand={project.brand} size="md" fallback={project.title} decorative />}
            <span>{project?.title ?? card.project}</span>
          </h1>
          <DecisionCardView key={card.id} card={card} project={project} />
        </div>
      </Scope>
    </section>
  );
}

function ZenFoot() {
  return (
    <div className="zen-foot">
      <button type="button" className="btn" onClick={() => setZenFull(true)}>
        Full view
      </button>
    </div>
  );
}
