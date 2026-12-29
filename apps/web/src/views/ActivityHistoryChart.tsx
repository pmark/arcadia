import type { ActivityEvent, ActivityHistory, ActivityQuery } from "../contract/operator.ts";

const SERIES = [
  { label: "Finished or closed", tone: "done" },
  { label: "Worker activity", tone: "working" },
  { label: "Waits or failures", tone: "waiting" }
] as const;

const SERIES_INDEX: Record<ActivityEvent["kind"], 0 | 1 | 2> = {
  finished: 0, answered: 0, closed: 0,
  started: 1, progress: 1,
  asked: 2, waiting: 2, failed: 2
};

export function historyBuckets(history: ActivityHistory, hours: ActivityQuery["hours"]) {
  const end = Date.parse(history.asOf);
  const start = end - hours * 3_600_000;
  const size = hours === 1 ? 4 : hours === 24 ? 6 : 7;
  const step = (end - start) / size;
  const buckets = Array.from({ length: size }, (_, index) => ({
    start: start + index * step,
    end: start + (index + 1) * step,
    counts: [0, 0, 0],
    events: [] as ActivityEvent[]
  }));
  for (const event of history.events) {
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || at < start || at > end) continue;
    const bucket = buckets[Math.min(size - 1, Math.floor((at - start) / step))];
    bucket.events.push(event);
    const series = SERIES_INDEX[event.kind];
    bucket.counts[series] = (bucket.counts[series] ?? 0) + 1;
  }
  return buckets;
}

const date = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

export function ActivityHistoryChart({ buckets, hours, truncated, selected, onSelect }: {
  buckets: ReturnType<typeof historyBuckets>;
  hours: ActivityQuery["hours"];
  truncated: boolean;
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  const peak = Math.max(1, ...buckets.map(({ events }) => events.length));
  const format = new Intl.DateTimeFormat(undefined, { weekday: hours === 168 ? "short" : undefined, hour: "numeric", minute: "2-digit" });
  return (
    <div className="stack">
      <div className="row">
        <h3 className="t-heading grow">Recorded events over time</h3>
        {selected !== null && <button type="button" className="btn btn-quiet" onClick={() => onSelect(null)}>Show all times</button>}
      </div>
      <div className="activity-history-chart" role="group" aria-label="Filter history by time range">
        {buckets.map((bucket, index) => (
          <button type="button" key={index} className="activity-history-bucket" aria-pressed={selected === index} onClick={() => onSelect(selected === index ? null : index)}>
            <span className="sr-only">{date(bucket.start)} to {date(bucket.end)}. </span>
            <strong>{truncated && !bucket.events.length ? "—" : bucket.events.length}</strong>
            <span className="sr-only">{bucket.events.length ? " recorded events. " : " No events returned. "}{SERIES.map(({ label }, i) => `${bucket.counts[i]} ${label.toLowerCase()}`).join(", ")}.</span>
            <span className="activity-history-column" aria-hidden="true" style={{ blockSize: `${bucket.events.length / peak * 4.5}rem` }}>
              {SERIES.map(({ tone }, i) => bucket.counts[i] ? <span key={tone} className={`activity-history-series ${tone}`} style={{ flex: bucket.counts[i] }} /> : null)}
            </span>
            <span className="t-label">{format.format(bucket.start)}</span>
          </button>
        ))}
      </div>
      <ul className="activity-history-legend" aria-label="Event types">
        {SERIES.map(({ label, tone }) => <li key={tone}><span aria-hidden="true" className={`activity-history-series ${tone}`} />{label}</li>)}
      </ul>
      {selected !== null && buckets[selected] && (
        <p className="t-small muted" role="status">{date(buckets[selected].start)} to {date(buckets[selected].end)}</p>
      )}
    </div>
  );
}
