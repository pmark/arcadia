import type { DecisionCard, Portfolio as PortfolioT, ProjectSummary, Status, TaskStatus } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { STATUS_WORD, taskStatus } from "../design/status.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { useVoice } from "../voice/VoiceProvider.tsx";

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
  const asking = (cards.data ?? []).filter((c) => c.kind === "needs-you" || c.kind === "failed");
  const open = [...asking.filter((c) => c.id === focusId), ...asking.filter((c) => c.id !== focusId)];

  return (
    <div className="stack-group">
      <Stale read={portfolio} />
      <Stale read={cards} />
      {cards.data ? <NeedsYou cards={open} portfolio={p} /> : cards.state === "error" ? <Failed error={cards.error} /> : <Reading what="what needs you" />}
      <section aria-label="Projects">
        <div className="portfolio-grid">
          {projects.map((proj) => (
            <ProjectTile key={proj.slug} project={proj} />
          ))}
          <a className="panel tile tile-new" href={href({ name: "new" })}>
            <span className="tile-head">
              <span className="mark sz-xl tile-new-plus" aria-hidden="true">
                +
              </span>
              <span className="t-heading grow">New project</span>
            </span>
            <span className="t-small">Pick a folder, give it a name and a look. Rowan takes it from there.</span>
          </a>
        </div>
      </section>
    </div>
  );
}

export function NeedsYou({ cards, portfolio }: { cards: DecisionCard[]; portfolio: PortfolioT }) {
  if (cards.length === 0) {
    return (
      <section className="panel row" aria-label="Needs you">
        <StatusGlyph status="done" size="lg" />
        <p className="t-heading" style={{ margin: 0 }}>
          Nothing needs you.
        </p>
      </section>
    );
  }
  const [first, ...rest] = cards;
  const projectOf = (slug: string) => portfolio.projects.find((x) => x.slug === slug) ?? null;
  return (
    <section className="needs-you" aria-label={`Needs you: ${cards.length}`}>
      <div className="row panel" style={{ paddingBlock: "var(--space-gap-related)" }}>
        <StatusGlyph status="attention" size="lg" />
        <h2 className="t-title grow">
          Needs <span className="t-accent">you</span>
        </h2>
        <span className="count" aria-label={`${cards.length} cards`}>
          {cards.length}
        </span>
      </div>
      <DecisionCardView key={first.id} card={first} project={projectOf(first.project)} />
      {rest.length > 0 && (
        <div className="row panel" style={{ flexWrap: "wrap", paddingBlock: "var(--space-gap-related)" }}>
          <span className="t-label">Next</span>
          {rest.map((c) => {
            const proj = projectOf(c.project);
            return (
              <a key={c.id} className="ref" href={href({ name: "project", slug: c.project, tab: "map", sheet: null })} title={c.title}>
                <StatusGlyph status={c.kind === "failed" ? "failed" : "attention"} size="sm" />
                {proj && (
                  <Scope kind="project" brand={proj.brand}>
                    <Mark brand={proj.brand} size="md" fallback={proj.title} />
                  </Scope>
                )}
                <span className="t-small" style={{ color: "var(--color-ink-primary)" }}>
                  {c.title}
                </span>
              </a>
            );
          })}
        </div>
      )}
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
        aria-label={`${project.title}: ${STATUS_WORD[project.health]}${project.openCards ? `, ${project.openCards} cards` : ""}`}
      >
        <div className="tile-head">
          <Mark brand={project.brand} size="xl" fallback={project.title} />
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
        <p className="t-small" style={{ margin: 0 }}>
          {project.summary}
        </p>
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
