import type { DecisionCard, Portfolio as PortfolioT, ProjectSummary, Status, YourStep } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { barParts, tileLabel, tileStatusWord, TASK_MEANING, TASK_ORDER, TASK_WORD, type BarPart } from "../design/taskBar.ts";
import { useMenu } from "../components/useMenu.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Chevron } from "../components/Chevron.tsx";
import { TapRow } from "../components/TapRow.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { inWorkOrder, needsYouNow, portfolioSteps, stepsNeedingYou } from "../design/attention.ts";
import { useWorkPriority } from "../components/WorkPriority.tsx";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { CardPattern } from "../components/CardPattern.tsx";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { VelocityHomeRow } from "./Velocity.tsx";
import { ReleasesHomeRow } from "./Releases.tsx";
import { needsSentence } from "./one.ts";
import { useNeeds } from "./oneFacts.ts";
import { portfolioSettingsHref } from "../design/settingsRows.ts";

const ORDER: Status[] = ["attention", "failed", "blocked", "working", "waiting", "idle", "done", "unknown"];

/**
 * The portfolio: every Project as a room seen from the hall. Needs-you first
 * (one Card in front, the rest stacked behind it), then the rooms, brightest
 * need first.
 */
export function Portfolio() {
  const needs = useNeeds();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  // The host's shared work order, so the stopped plans list as the brief and the voice name them.
  const priority = useWorkPriority();
  // With the voice preview on, the Card the operator is talking about comes to the front.
  const focusId = useVoice()?.focusCardId ?? null;

  if (!portfolio.data) return portfolio.state === "error" ? <Failed error={portfolio.error} /> : <Reading what="the portfolio" card="wide" />;
  const p = portfolio.data;
  const projects = [...p.projects].sort((a, b) => ORDER.indexOf(a.health) - ORDER.indexOf(b.health) || b.openCards - a.openCards);
  const asking = (cards.data ?? []).filter(needsYouNow);
  // Plans stopped at the operator count with the cards, once each (design/attention.ts).
  const steps = inWorkOrder(stepsNeedingYou(cards.data ?? [], portfolioSteps(p)), priority.data?.ranked);

  return (
    <div className="stack-group">
      {/* The place's name for screen readers; the header already shows Projects as the current place. */}
      <h1 className="sr-only">Projects</h1>
      <Stale read={portfolio} />
      <Stale read={cards} />
      {cards.data ? <NeedsYou cards={asking} steps={steps} portfolio={p} focusId={focusId} total={needs.count} putOff={needs.putOff} /> : cards.state === "error" ? <Failed error={cards.error} /> : <Reading what="what needs you" card="standard" />}
      <section className="stack" aria-label="Projects">
        <div className="portfolio-grid">
          {projects.map((proj) => (
            <ProjectTile key={proj.slug} project={proj} />
          ))}
          <a className="panel tile tile-new card-surface" href={href({ name: "new" })}>
            <CardPattern />
            <span className="tile-head">
              <span className="mark sz-lg tile-new-plus" aria-hidden="true">
                +
              </span>
              <span className="t-heading grow">New project</span>
            </span>
          </a>
        </div>
        <BarKey />
      </section>
      {/* Every other place about the whole portfolio, one calm list after the projects. */}
      <nav className="panel tap-rows" aria-label="About every project">
        <ReleasesHomeRow />
        <VelocityHomeRow />
        <TapRow to={href({ name: "scheduled" })}>Scheduled work</TapRow>
        <TapRow to={href({ name: "vision" })}>Portfolio Vision</TapRow>
        <TapRow to={href({ name: "display" })}>Room display</TapRow>
        <TapRow to={portfolioSettingsHref()}>Settings shared by every project</TapRow>
      </nav>
    </div>
  );
}

/** Whose step it is, what it holds up and how long it takes: "Garden · 3 steps wait for it · about 5 min". */
const stepFacts = (step: YourStep, project: string): string =>
  [project, step.waiting.count > 0 ? (step.waiting.count === 1 ? "1 step waits for it" : `${step.waiting.count} steps wait for it`) : "", step.minutes ? `about ${step.minutes} min` : ""].filter(Boolean).join(" · ");

/**
 * What needs the operator, folded to one row that goes to Focus, where cards
 * are answered. The card the voice is talking about opens here in full.
 */
export function NeedsYou({ cards, steps = [], portfolio, focusId, total, putOff = false }: { cards: DecisionCard[]; steps?: YourStep[]; portfolio: PortfolioT; focusId: string | null; total?: number | null; /** Something was put off on this device. */ putOff?: boolean }) {
  const waiting = cards.length + steps.length;
  // The one count, as the header, Everything and the home screen say it. Null is a zero nobody is sure of: never amber, never calm.
  const n = total === undefined ? waiting : (total ?? 0);
  const spoken = focusId ? cards.find((c) => c.id === focusId) : undefined;
  const projectOf = (slug: string) => portfolio.projects.find((x) => x.slug === slug) ?? null;
  // Held back by the host, or put off on this device: open, and not asked now.
  if (n === 0 && waiting > 0) {
    return (
      <section className="needs-you" aria-label="Needs you">
        <a className="panel row needs-row" href={href({ name: "everything" })}>
          <StatusGlyph status={total === null ? "unknown" : "waiting"} size="md" />
          <span className="grow">{`${total === null ? "Arcadia can't tell yet whether anything needs you." : "Nothing needs you yet."} ${waiting} ${waiting === 1 ? "is" : "are"} waiting or put off.`}</span>
          <span className="chevron" aria-hidden="true" />
        </a>
        {spoken && <DecisionCardView key={spoken.id} card={spoken} project={projectOf(spoken.project)} />}
      </section>
    );
  }
  if (n === 0) {
    return (
      <section className="panel row needs-row" aria-label="Needs you">
        <StatusGlyph status={total === null ? "unknown" : "done"} size="md" />
        <p className="grow" style={{ margin: 0 }}>
          {needsSentence({ count: total === null ? null : 0, putOff })}
        </p>
      </section>
    );
  }
  const word = n === 1 ? "thing" : "things";
  return (
    <section className="needs-you" aria-label={`Needs you: ${n}`}>
      {/* The route to what needs the operator. Its total is said in words: the one amber badge is in the header. */}
      <a className="panel row needs-row" href={href({ name: "everything" })} aria-label={`Needs you: ${n} ${word}. Open Everything.`}>
        <StatusGlyph status="attention" size="md" />
        <span className="t-heading grow">Needs you</span>{" "}
        <span className="t-label needs-total">
          {n} {word}
        </span>
        <span className="chevron" aria-hidden="true" />
      </a>
      {steps.length > 0 && (
        <ul className="panel tap-rows needs-stopped" aria-label="Plans stopped at you">
          {steps.map((step) => {
            const project = projectOf(step.project);
            return (
              <Scope key={`${step.project}:${step.taskId}`} as="li" kind="project" brand={project?.brand ?? null}>
                <a className="tap-row" href={href({ name: "board", step: null, focus: { kind: "step", id: step.code } })}>
                  <Mark brand={project?.brand ?? null} size="md" fallback={project?.title ?? step.project} project={step.project} decorative />
                  <span className="grow">
                    <span className="t-heading">{step.title}</span>{" "}
                    <span className="t-small needs-why">{stepFacts(step, project?.title ?? step.project)}</span>
                  </span>
                  <Chevron open={false} />
                </a>
              </Scope>
            );
          })}
        </ul>
      )}
      {spoken && <DecisionCardView key={spoken.id} card={spoken} project={projectOf(spoken.project)} />}
    </section>
  );
}

/**
 * A project as a room: its mark, title and one status line (the cards that
 * need the operator said in words, not a second badge), then its task bar
 * with the count and name of every segment written under it. The whole tile
 * is one link; nothing inside it is interactive.
 */
export function ProjectTile({ project }: { project: ProjectSummary }) {
  const parts = barParts(project.counts);
  return (
    <Scope kind="project" brand={project.brand}>
      <a className="panel tile card-surface" href={href({ name: "project", slug: project.slug, tab: "map", sheet: null })} data-paused={project.paused ? "" : undefined} aria-label={tileLabel(project)}>
        <CardPattern />
        <div className="tile-head">
          <Mark brand={project.brand} size="lg" fallback={project.title} project={project.slug} decorative />
          <div className="grow">
            <div className="t-heading tile-title">{project.title}</div>
            <StatusPair status={project.health} size="sm" word={tileStatusWord(project)} />
          </div>
        </div>
        {!project.unavailable && <TaskBar parts={parts} />}
        {project.summary && <p className={project.summaryIsWait ? "t-small tile-wait" : "t-small tile-summary"}>{project.summary}</p>}
      </a>
    </Scope>
  );
}

/**
 * How much: one bar of task states, a segment per state (striped for
 * waiting, solid for the rest), and under it each segment's count and name
 * beside its status shape. The tile's own name already says the same.
 */
function TaskBar({ parts }: { parts: BarPart[] }) {
  if (!parts.length)
    return (
      <p className="t-small taskbar-key" aria-hidden="true">
        No tasks yet
      </p>
    );
  return (
    <div className="taskbar-block" aria-hidden="true">
      <div className="taskbar">
        {parts.map((p) => (
          <span key={p.state} className="taskbar-seg" data-status={p.look} style={{ flexGrow: p.count }} />
        ))}
      </div>
      <ul className="t-small taskbar-key">
        {parts.map((p) => (
          <li key={p.state} data-status={p.look}>
            <StatusGlyph status={p.look} size="sm" label={p.word} />
            <span>
              {p.count} {p.word}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What the bars mean, for anyone who wants it said once: a disclosure beside
 * the project list (never inside a tile, so no control nests in a link).
 * Escape, a press outside or Close puts it away; Escape and Close return
 * focus to the button.
 */
export function BarKey() {
  const { open, setOpen, close, button, panel, id } = useMenu();
  return (
    <div className="bar-key">
      <button ref={button} type="button" className="btn bar-key-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        What the bars mean
      </button>
      {open && (
        <div ref={panel} id={id} className="panel bar-key-panel" role="region" aria-label="What the bars mean">
          <p className="t-small" style={{ margin: 0 }}>
            Each project's bar has one segment per task state; the longer the segment, the more tasks. The words under the bar give the counts.
          </p>
          <ul className="bar-key-list">
            {TASK_ORDER.map((k) => (
              <li key={k}>
                <span className="taskbar-seg taskbar-swatch" data-status={taskStatus(k)} aria-hidden="true" />
                <StatusGlyph status={taskStatus(k)} size="sm" label={TASK_WORD[k]} />
                <span>
                  <strong>{TASK_WORD[k][0].toUpperCase() + TASK_WORD[k].slice(1)}</strong>: {TASK_MEANING[k]}
                </span>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-quiet" onClick={() => close()}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}
