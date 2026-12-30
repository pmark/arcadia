/**
 * Customers: whether people find, use and buy a Project's live product, in
 * the Project's Velocity view beside how fast it ships. Each line is measured
 * (four weeks where the source keeps them, with its source and date), not
 * connected (why, and the one prepared step when there is one) or
 * unavailable (old, failed or unreadable, in words). Unknown is never zero.
 * The numbers come from reports the host keeps (src/loop/productUsage.ts).
 */
import type { ProductUsageView, UsageMetric, UsageSetup, UsageWeek } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { safeHref } from "../design/links.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = (day: string) => {
  const [, m, d] = day.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
};
const lastDay = (end: string) => new Date(Date.parse(`${end}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
/** A week as its first and last day: "Dec 23 – Dec 29". */
export const weekWords = (week: UsageWeek) => `${dayWords(week.start)} – ${dayWords(lastDay(week.end))}`;
/** A value as words; null stays unknown, never 0. */
export const valueWords = (key: string, week: UsageWeek) => {
  if (week.value === null) return "unknown";
  if (key === "ratings") return `${week.value.toFixed(1)} of 5${week.count !== undefined ? ` (${week.count.toLocaleString("en-US")} ${week.count === 1 ? "rating" : "ratings"})` : ""}`;
  return week.value.toLocaleString("en-US");
};

export function ProductUsage({ slug }: { slug: string }) {
  // A host whose loop can't read usage shows nothing here, not an error.
  const read = useRead(`usage:${slug}`, (s) => (s.usage ? s.usage(slug) : Promise.resolve(null)));
  if (read.data === undefined) return read.state === "error" ? <Failed error={read.error} /> : <Reading what="customers" />;
  if (!read.data?.live) return null;
  return (
    <>
      <Stale read={read} />
      <UsagePanel view={read.data} />
    </>
  );
}

export function UsagePanel({ view }: { view: ProductUsageView }) {
  const id = `usage-${view.slug}`;
  return (
    <section className="panel stack usage" aria-labelledby={id} style={{ overflowWrap: "anywhere" }}>
      <h2 id={id} className="t-heading">Customers</h2>
      {view.changes?.length ? (
        <section className="stack">
          <h3 className="t-label">Changes you chose</h3>
          {view.changes.map((change) => <p key={change} className="t-small">{change}</p>)}
        </section>
      ) : null}
      <p className="t-small">Whether people find {view.title}, use it and buy it, from the reports this Mac keeps.</p>
      <ul className="stack usage-lines">
        {view.lines.map((line) => (
          <li key={line.label} className="stack usage-line" data-state={line.metric.state}>
            <h3 className="t-label">{line.label}</h3>
            <Metric label={line.label} kind={line.key} metric={line.metric} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Metric({ label, kind, metric }: { label: string; kind: string; metric: UsageMetric }) {
  if (metric.state === "not-connected") {
    return (
      <>
        <p className="t-small">Not connected. {metric.why}</p>
        {metric.setup && <Setup setup={metric.setup} />}
      </>
    );
  }
  if (metric.state === "unavailable") {
    return <p className="t-small" role="note">Unavailable. {metric.why} <span className="usage-source">{metric.source}{metric.asOf ? `, ${dayWords(metric.asOf)}` : ""}.</span></p>;
  }
  const latest = metric.weeks.at(-1);
  return (
    <>
      {metric.stale && <p className="t-small usage-stale" role="note">{metric.stale}</p>}
      {latest ? (
        <div className="velocity-table"><table>
          <caption className="sr-only">{label} by week</caption>
          <thead><tr><th scope="col">Week</th><th scope="col">{label}</th></tr></thead>
          <tbody>
            {metric.weeks.map((week) => (
              <tr key={week.start}><th scope="row">{weekWords(week)}</th><td>{valueWords(kind, week)}</td></tr>
            ))}
          </tbody>
        </table></div>
      ) : <p className="t-small">The report has no weeks for this yet.</p>}
      <p className="t-small usage-source">{metric.source}, as of {dayWords(metric.asOf)}.{metric.note ? ` ${metric.note}` : ""}</p>
    </>
  );
}

/** The one prepared step that connects it. Arcadia never looks for, makes or tests the key. */
function Setup({ setup }: { setup: UsageSetup }) {
  return (
    <details className="usage-setup">
      <summary className="t-small">Connect it: one step, about {setup.minutes} {setup.minutes === 1 ? "minute" : "minutes"}</summary>
      <ol className="stack t-small">
        {/* The exact page, written out: the operator may type it on another device. */}
        <li>Open {safeHref(setup.page) ? <a href={safeHref(setup.page)!} target="_blank" rel="noreferrer">{setup.page}</a> : setup.page}.</li>
        <li>Make a read-only key: {setup.access}.</li>
        <li>It goes in {setup.keyPlace}.</li>
        {setup.command && <li>Then run this in Terminal: <code className="usage-command">{setup.command}</code></li>}
      </ol>
    </details>
  );
}
