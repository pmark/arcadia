import type { DecisionCard, Portfolio as PortfolioT, ProjectSummary, Status, TaskStatus } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { STATUS_WORD, taskStatus } from "../design/status.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { needsYouNow } from "../design/attention.ts";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { VELOCITY } from "../client/labs.ts";
import { VelocityHomeRow } from "./Velocity.tsx";
import { portfolioSettingsHref } from "../design/settingsRows.ts";

const ORDER: Status[] = ["attention", "failed", "blocked", "working", "waiting", "idle", "done", "unknown"];

/**
 * The portfolio: every Project as a room seen from the hall. Needs-you first
 * (one Card in front, the rest stacked behind it), then the rooms, brightest
 * need first.
 */
export function Portfolio() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  // With the voice preview on, the Card the operator is talking about comes to the front.
  const focusId = useVoice()?.focusCardId ?? null;

  if (!portfolio.data) return portfolio.state === "error" ? <Failed error={portfolio.error} /> : <Reading what="the portfolio" />;
  const p = portfolio.data;
  const projects = [...p.projects].sort((a, b) => ORDER.indexOf(a.health) - ORDER.indexOf(b.health) || b.openCards - a.openCards);
  const asking = (cards.data ?? []).filter(needsYouNow);

  return (
    <div className="stack-group">
      {/* The place's name for screen readers; the header already shows Projects as the current place. */}
      <h1 className="sr-only">Projects</h1>
      <Stale read={portfolio} />
      <Stale read={cards} />
      {cards.data ? <NeedsYou cards={asking} portfolio={p} focusId={focusId} /> : cards.state === "error" ? <Failed error={cards.error} /> : <Reading what="what needs you" />}
      <section aria-label="Projects">
        <div className="portfolio-grid">
          {projects.map((proj) => (
            <ProjectTile key={proj.slug} project={proj} />
          ))}
          <a className="panel tile tile-new" href={href({ name: "new" })}>
            <span className="tile-head">
              <span className="mark sz-lg tile-new-plus" aria-hidden="true">
                +
              </span>
              <span className="t-heading grow">New project</span>
            </span>
          </a>
        </div>
      </section>
      {VELOCITY && <VelocityHomeRow />}
      <a className="panel row settings-home" href={portfolioSettingsHref()}>
        <span className="grow">Settings shared by every project</span>
        <span aria-hidden="true">›</span>
      </a>
    </div>
  );
}

/**
 * What needs the operator, folded to one row that goes to Focus, where cards
 * are answered. The card the voice is talking about opens here in full.
 */
export function NeedsYou({ cards, portfolio, focusId }: { cards: DecisionCard[]; portfolio: PortfolioT; focusId: string | null }) {
  if (cards.length === 0) {
    return (
      <section className="panel row needs-row" aria-label="Needs you">
        <StatusGlyph status="done" size="md" />
        <p className="grow" style={{ margin: 0 }}>
          Nothing needs you.
        </p>
      </section>
    );
  }
  const spoken = focusId ? cards.find((c) => c.id === focusId) : undefined;
  const projectOf = (slug: string) => portfolio.projects.find((x) => x.slug === slug) ?? null;
  const n = cards.length;
  return (
    <section className="needs-you" aria-label={`Needs you: ${n}`}>
      <a className="panel row needs-row" href={href({ name: "board", step: null })} aria-label={`Needs you: ${n} ${n === 1 ? "card" : "cards"}. Answer them on Focus.`}>
        <StatusGlyph status="attention" size="md" />
        <span className="t-heading grow">Needs you</span>{" "}
        <span className="count" aria-hidden="true">{n}</span>
        <span className="chevron" aria-hidden="true" />
      </a>
      {spoken && <DecisionCardView key={spoken.id} card={spoken} project={projectOf(spoken.project)} />}
    </section>
  );
}

const COUNT_ORDER: TaskStatus[] = ["needs-you", "failed", "running", "ready", "done", "skipped"];

function ProjectTile({ project }: { project: ProjectSummary }) {
  const total = Object.values(project.counts).reduce((a, b) => a + b, 0);
  return (
    <Scope kind="project" brand={project.brand}>
      <a
        className="panel tile"
        href={href({ name: "project", slug: project.slug, tab: "map", sheet: null })}
        data-paused={project.paused ? "" : undefined}
        aria-label={`${project.title}: ${project.paused ? "Paused" : STATUS_WORD[project.health]}${project.openCards ? `, ${project.openCards} ${project.openCards === 1 ? "card" : "cards"}` : ""}.${project.summary ? ` ${project.summary}` : ""}`}
      >
        <div className="tile-head">
          <Mark brand={project.brand} size="lg" fallback={project.title} decorative />
          <div className="grow">
            <div className="t-heading">{project.title}</div>
            <StatusPair status={project.health} size="sm" word={project.paused ? "Paused" : undefined} />
          </div>
          {project.openCards > 0 && (
            <span className="count" data-tone={project.health === "attention" ? undefined : "quiet"} aria-hidden="true">
              {project.openCards}
            </span>
          )}
        </div>
        <TaskBar counts={project.counts} total={total} />
        {project.summary && <p className="t-small tile-summary">{project.summary}</p>}
      </a>
    </Scope>
  );
}

/** How much: one bar of task states, a segment per state, colour + order. */
function TaskBar({ counts, total }: { counts: Record<TaskStatus, number>; total: number }) {
  if (!total) return null;
  const label = COUNT_ORDER.filter((k) => counts[k]).map((k) => `${counts[k]} ${STATUS_WORD[taskStatus(k)].toLowerCase()}`).join(", ");
  return (
    <div className="taskbar" role="img" aria-label={label} title={label}>
      {COUNT_ORDER.filter((k) => counts[k]).map((k) => (
        <span key={k} className="taskbar-seg" data-status={taskStatus(k)} style={{ flexGrow: counts[k] }} />
      ))}
    </div>
  );
}
