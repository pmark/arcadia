/**
 * Velocity (docs/design/velocity/README.md): how fast work is planned and
 * merged, in rough T-shirt points. One panel, the same in a Project's views
 * (#/p/<slug>/velocity) and for the portfolio (#/velocity), which adds a row
 * per Project. It informs and asks nothing: no attention glyph, no ping.
 *
 * Accessible: the summary sentence comes first and describes the chart; each
 * tile has a full-phrase name; the day buttons fill a polite live readout and
 * arrow keys move between them; the table is always in the DOM (screen
 * readers get it after the chart) and "Show as table" swaps it in for eyes.
 */
import { withoutCode } from "../design/titles.ts";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Brand, PortfolioVelocity, VelocityView } from "../contract/operator.ts";
import { OperatorError } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { Mark } from "../components/Mark.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import {
  SIZE_KEY,
  arrow,
  chartShape,
  dayLong,
  dayButtonName,
  dayReadout,
  dayShort,
  dayValues,
  deliveryRows,
  duration,
  miniBars,
  tilePhrase,
  tokenCount,
  unitOf,
  unitShort,
  velocitySentence,
  weekValues,
  type Unit
} from "../design/velocity.ts";

const OFF = "This host can't count velocity yet.";

/** A Project's Velocity view, in its views pane. */
export function ProjectVelocity({ slug }: { slug: string }) {
  const read = useRead(`velocity:${slug}`, (s) => (s.velocity ? s.velocity(slug) : Promise.reject(new OperatorError("unavailable", OFF))));
  if (!read.data) return read.state === "error" ? <Failed error={read.error} /> : <Reading what="velocity" />;
  const view = read.data;
  return (
    <>
      <Stale read={read} />
      <VelocityPanel view={view} who={view.title} table={<DayTable view={view} caption={`${view.title} velocity, ${unitOf(view)} per day`} />} />
    </>
  );
}

/** The portfolio's Velocity place: the summed panel, then one row per Project. */
export function PortfolioVelocityPage() {
  const read = useRead("velocity:portfolio", (s) => (s.portfolioVelocity ? s.portfolioVelocity() : Promise.reject(new OperatorError("unavailable", OFF))));
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const brandOf = (slug: string | null): Brand | null => portfolio.data?.projects.find((p) => p.slug === slug)?.brand ?? null;
  return (
    <div className="velocity-page stack">
      <header className="row panel">
        <h1 className="t-title grow">{portfolio.data?.title ?? "Portfolio"} · Velocity</h1>
      </header>
      {!read.data ? (
        read.state === "error" ? <Failed error={read.error} /> : <Reading what="velocity" />
      ) : (
        <>
          <Stale read={read} />
          <VelocityPanel view={read.data} who="The portfolio" table={<ProjectTable view={read.data} />}>
            <ProjectRows view={read.data} brandOf={brandOf} />
          </VelocityPanel>
        </>
      )}
    </div>
  );
}

/** The portfolio home's one row: "Velocity · 40 pts merged this week ↓4 ›". */
export function VelocityHomeRow() {
  const read = useRead("velocity:portfolio", (s) => (s.portfolioVelocity ? s.portfolioVelocity() : Promise.reject(new OperatorError("unavailable", OFF))));
  if (!read.data) return null;
  const view = read.data;
  const unit = unitOf(view);
  const now = weekValues(view.thisWeek, unit).merged;
  const was = weekValues(view.lastWeek, unit).merged;
  return (
    <a className="panel row velocity-home" href={href({ name: "velocity" })} aria-label={`Velocity. ${tilePhrase("Merged", now, was, unit)}. Open velocity.`}>
      <span className="t-heading" aria-hidden="true">Velocity</span>
      <span className="grow t-small velocity-was" aria-hidden="true">
        · {now} {unitShort(unit)} merged this week {arrow(now, was)}
      </span>
      <span className="chevron" aria-hidden="true" />
    </a>
  );
}

/** The panel both places share: sentence, tiles, chart (or table), unsized, size key. */
export function VelocityPanel({ view, who, table, children }: { view: VelocityView; who: string; table: ReactNode; children?: ReactNode }) {
  const id = useId();
  const unit = unitOf(view);
  const [asTable, setAsTable] = useState(false);
  const sentence = velocitySentence(view, who);
  return (
    <section className="velocity stack" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="t-heading">
        Velocity
      </h2>
      <p id={`${id}-sum`} className="t-small velocity-sum">
        {sentence}
      </p>
      <Tiles view={view} unit={unit} />
      {!asTable && <Chart view={view} unit={unit} describedBy={`${id}-sum`} />}
      <div id={`${id}-table`} className={asTable ? "velocity-table" : "velocity-table sr-only"}>
        {table}
      </div>
      <Unsized view={view} />
      <Delivery view={view} />
      {children}
      <div className="row velocity-foot">
        <button type="button" className="btn" aria-expanded={asTable} aria-controls={`${id}-table`} onClick={() => setAsTable(!asTable)}>
          {asTable ? "Show as chart" : "Show as table"}
        </button>
        {unit === "points" && <span className="t-small velocity-key">{SIZE_KEY}</span>}
      </div>
    </section>
  );
}

function Tiles({ view, unit }: { view: VelocityView; unit: Unit }) {
  const now = weekValues(view.thisWeek, unit);
  const was = weekValues(view.lastWeek, unit);
  const tile = (kind: "Merged" | "Planned", n: number, w: number) => (
    <li className="velocity-tile" aria-label={tilePhrase(kind, n, w, unit)}>
      <span className="t-label" aria-hidden="true">{kind}</span>
      <span className="t-title velocity-big" aria-hidden="true">
        {n} <small>{unitShort(unit)}</small>
      </span>
      <span className="t-small velocity-was" aria-hidden="true">
        {arrow(n, w)} · last wk {w}
      </span>
    </li>
  );
  return (
    <ul className="velocity-tiles">
      {tile("Merged", now.merged, was.merged)}
      {tile("Planned", now.planned, was.planned)}
    </ul>
  );
}

/** Filled merged bars beside outlined planned ones, a day button under each pair. */
function Chart({ view, unit, describedBy }: { view: VelocityView; unit: Unit; describedBy: string }) {
  const [picked, setPicked] = useState(view.days.length - 1);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const shape = chartShape(view.days, unit);
  const day = view.days[picked] ?? view.days.at(-1);
  const move = (e: KeyboardEvent, i: number) => {
    const last = view.days.length - 1;
    const j = e.key === "ArrowRight" ? Math.min(i + 1, last) : e.key === "ArrowLeft" ? Math.max(i - 1, 0) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (j === null) return;
    e.preventDefault();
    setPicked(j);
    buttons.current[j]?.focus();
  };
  return (
    <div className="velocity-chart">
      <div className="row velocity-legend t-small" aria-hidden="true">
        <span><i className="velocity-swatch" data-kind="merged" />Merged</span>
        <span><i className="velocity-swatch" data-kind="planned" />Planned</span>
      </div>
      <svg viewBox={`0 0 ${shape.width} ${shape.height}`} role="img" aria-label={`Planned and merged ${unit} per day, last 7 days`} aria-describedby={describedBy}>
        <line x1="0" x2={shape.width} y1={shape.ceilingY} y2={shape.ceilingY} className="velocity-grid" />
        <text x="0" y={shape.ceilingY - 2} className="velocity-axis">
          {shape.ceiling}
        </text>
        {shape.bars.map((b, i) => (
          <rect key={i} className="velocity-bar" data-kind={b.kind} x={b.x} y={b.y} width={b.width} height={b.height} rx="2" />
        ))}
        <line x1="0" x2={shape.width} y1={shape.base} y2={shape.base} className="velocity-baseline" />
      </svg>
      <div className="velocity-days" role="group" aria-label="Days">
        {view.days.map((d, i) => (
          <button
            key={d.day}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            aria-pressed={i === picked}
            aria-label={dayButtonName(d, view.today, unit)}
            tabIndex={i === picked ? 0 : -1}
            onClick={() => setPicked(i)}
            onKeyDown={(e) => move(e, i)}
          >
            {dayShort(d.day, view.today)}
          </button>
        ))}
      </div>
      <p className="t-small velocity-readout" aria-live="polite">
        {day ? dayReadout(day, view.today, unit).replace(/, merged/, " · merged") : ""}
      </p>
    </div>
  );
}

/** The unsized tasks the numbers leave out, never guessed: a hollow diamond and the list. */
function Unsized({ view }: { view: VelocityView }) {
  const n = view.unsizedTasks.length;
  if (n === 0) return null;
  return (
    <details className="velocity-unsized">
      <summary className="row">
        <span aria-hidden="true">
          <StatusGlyph status="unknown" size="sm" />
        </span>
        <span className="grow t-small">
          {n} unsized {n === 1 ? "task" : "tasks"} not counted
        </span>
      </summary>
      <ul className="stack">
        {view.unsizedTasks.map((t) => (
          <li key={`${t.project}:${t.taskId}`}>
            <a className="ref" href={href({ name: "project", slug: t.project, tab: "map", sheet: { kind: "task", id: t.taskId } })}>
              {view.project ? withoutCode(t.title) : `${withoutCode(t.title)} (${t.project})`}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * How this week's work got done: plain facts, never a target or a
 * utilization. A measurement that isn't there says so, with the unknown
 * glyph, instead of showing a zero. Each completion links to its task.
 */
function Delivery({ view }: { view: VelocityView }) {
  const id = useId();
  const completed = view.delivery?.completed ?? [];
  return (
    <section className="velocity-delivery stack" aria-labelledby={`${id}-d`}>
      <h3 id={`${id}-d`} className="t-label">
        Delivery · last 7 days
      </h3>
      <dl className="velocity-facts">
        {deliveryRows(view).map((row) => (
          <div key={row.label} className="row" data-unavailable={row.unavailable || undefined}>
            <dt className="t-small">{row.label}</dt>
            <dd className="t-small grow">
              {row.unavailable && (
                <span aria-hidden="true">
                  <StatusGlyph status="unknown" size="sm" />{" "}
                </span>
              )}
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      {completed.length > 0 && (
        <details className="velocity-completed">
          <summary className="t-small">
            {completed.length} completed {completed.length === 1 ? "task" : "tasks"}
          </summary>
          <ul className="stack">
            {completed.map((c) => (
              <li key={`${c.project}:${c.taskId}`} className="t-small">
                <a className="ref" href={href({ name: "project", slug: c.project, tab: "map", sheet: { kind: "task", id: c.taskId } })}>
                  {view.project ? withoutCode(c.title) : `${withoutCode(c.title)} (${c.project})`}
                </a>
                {` · ${c.points === null ? "unsized" : `${c.points} ${c.points === 1 ? "point" : "points"}`} · ${duration(c.leadMs)} from request · ${c.attempts} ${c.attempts === 1 ? "attempt" : "attempts"} · ${c.tokens === null ? "usage not measured" : `${tokenCount(c.tokens)} tokens`}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** The Project table: a row per day, then this week, last week and the unsized count. */
export function DayTable({ view, caption }: { view: VelocityView; caption: string }) {
  const unit = unitOf(view);
  const now = weekValues(view.thisWeek, unit);
  const was = weekValues(view.lastWeek, unit);
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">Planned</th>
          <th scope="col">Merged</th>
        </tr>
      </thead>
      <tbody>
        {view.days.map((d) => {
          const v = dayValues(d, unit);
          return (
            <tr key={d.day}>
              <th scope="row">{dayLong(d.day, view.today)}</th>
              <td>{v.planned}</td>
              <td>{v.merged}</td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">This week</th>
          <td>{now.planned}</td>
          <td>{now.merged}</td>
        </tr>
        <tr>
          <th scope="row">Last week</th>
          <td>{was.planned}</td>
          <td>{was.merged}</td>
        </tr>
        {unit === "points" && (
          <tr>
            <th scope="row">Unsized tasks (not counted)</th>
            <td colSpan={2}>{view.unsizedTasks.length}</td>
          </tr>
        )}
      </tfoot>
    </table>
  );
}

/** The portfolio table: a row per Project, busiest first, then All. */
export function ProjectTable({ view }: { view: PortfolioVelocity }) {
  const unit = unitOf(view);
  const cells = (v: VelocityView) => {
    const now = weekValues(v.thisWeek, unit);
    const was = weekValues(v.lastWeek, unit);
    return [now.merged, was.merged, now.planned, was.planned, v.unsizedTasks.length].map((n, i) => <td key={i}>{n}</td>);
  };
  return (
    <table>
      <caption>Portfolio velocity by Project, {unit}</caption>
      <thead>
        <tr>
          <th scope="col">Project</th>
          <th scope="col">Merged this week</th>
          <th scope="col">Merged last week</th>
          <th scope="col">Planned this week</th>
          <th scope="col">Planned last week</th>
          <th scope="col">Unsized</th>
        </tr>
      </thead>
      <tbody>
        {view.projects.map((p) => (
          <tr key={p.project}>
            <th scope="row">{p.title}</th>
            {cells(p)}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">All</th>
          {cells(view)}
        </tr>
      </tfoot>
    </table>
  );
}

/** One row per Project: its mark, mini merged bars, merged this week, the change, its unsized count. */
function ProjectRows({ view, brandOf }: { view: PortfolioVelocity; brandOf: (slug: string | null) => Brand | null }) {
  const unit = unitOf(view);
  if (view.projects.length === 0) return null;
  return (
    <div className="velocity-projects">
      <h3 className="t-label">By Project · merged this week</h3>
      <ul>
        {view.projects.map((p) => {
          const now = weekValues(p.thisWeek, unit).merged;
          const was = weekValues(p.lastWeek, unit).merged;
          const n = p.unsizedTasks.length;
          return (
            <li key={p.project}>
              <a
                className="row velocity-project"
                href={href({ name: "project", slug: p.project ?? "", tab: "velocity", sheet: null })}
                aria-label={`${p.title}: ${tilePhrase("Merged", now, was, unit).replace(/^Merged: /, "merged ")}${n ? `, ${n} unsized` : ""}. Open its velocity.`}
              >
                <Mark brand={brandOf(p.project)} size="md" fallback={p.title} project={p.project} decorative />
                <span className="grow velocity-name" aria-hidden="true">{p.title}</span>
                <svg width="56" height="18" viewBox="0 0 56 18" aria-hidden="true">
                  {miniBars(p.days, unit).map((h, i) => (h > 0 ? <rect key={i} className="velocity-bar" data-kind="merged" x={i * 8} y={18 - h} width="6" height={h} rx="1" /> : <rect key={i} className="velocity-baseline-mini" x={i * 8} y="17" width="6" height="1" />))}
                </svg>
                <span className="velocity-num" aria-hidden="true">{now}</span>
                <span className="velocity-delta" aria-hidden="true">{arrow(now, was)}</span>
                <span className="velocity-uns" aria-hidden="true">
                  {n > 0 && (
                    <>
                      <StatusGlyph status="unknown" size="sm" />
                      {n}
                    </>
                  )}
                </span>
                <span className="chevron" aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
