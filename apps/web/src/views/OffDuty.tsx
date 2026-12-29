import { useEffect, useRef, useState } from "react";
import type { OffDutyChange, OffDutyView } from "../../../../src/loop/offDuty.ts";
import { useWrite } from "../client/data.tsx";
import { Scope } from "../components/Scope.tsx";
import { DecisionBreak } from "./DecisionBreak.tsx";

function nextMorning() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(7, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return new Date(next.getTime() - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const when = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What stops an exception reaching the operator right now, in plain words; empty when nothing recorded does. */
function coverageProblems(coverage: OffDutyView["coverage"]): string[] {
  if (!coverage) return [];
  return [
    ...(coverage.watching ? [] : [coverage.lastWatchAt
      ? `Arcadia's watch isn't running. It last ran ${when(coverage.lastWatchAt)}.`
      : "Arcadia's watch isn't running, and no earlier run is recorded."]),
    ...(coverage.channel ? [] : [coverage.channel === null
      ? "Arcadia's settings couldn't be read, so its notification channels can't be checked."
      : "No notification channel can take a ping. Set one up in Settings."])
  ];
}

function Items({ title, items, empty }: { title: string; items: OffDutyView["needsYou"]; empty: string }) {
  return <section>
    <h2>{title}</h2>
    {items.length ? <ul>{items.map(({ id, project, title, detail }) => <li key={id}>
      <strong>{title}</strong> · {project}{detail && <p>{detail}</p>}
    </li>)}</ul> : <p>{empty}</p>}
  </section>;
}

export function OffDuty({ view, close, onBackToWork, stale, passive }: {
  view: OffDutyView; close: () => void; onBackToWork?: (since: string) => void; stale: boolean; passive: boolean;
}) {
  const [returnTime, setReturnTime] = useState(nextMorning);
  const [outages, setOutages] = useState(false);
  const [setup, setSetup] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { run, busy, error } = useWrite();
  const { period, needsYou, catchUp, coverage } = view;
  const problems = coverageProblems(coverage);
  const title = catchUp ? "While you were off duty" : period ? "You're off duty" : "Go off duty";
  useEffect(() => { if (!passive) heading.current?.focus(); }, [title, passive]);
  const save = (change: OffDutyChange) => run((source) => {
    if (!source.changeOffDuty) throw new Error("This host can't save off-duty time.");
    return source.changeOffDuty(change);
  });

  return <Scope kind="portfolio" brand={null} className="protected-focus">
    <main className="protected-focus-body stack" aria-labelledby="off-duty-heading">
      <h1 id="off-duty-heading" ref={heading} tabIndex={-1}>{passive ? "Off-duty time" : title}</h1>
      {passive ? null : <>
        {stale && <p role="status">The host couldn't refresh this summary. These are the last records this device could read.</p>}
        {period && <p>{catchUp ? "Return was set for" : "Back at"} <time dateTime={period.returnAt}>{when(period.returnAt)}</time>.</p>}
        <Items title={catchUp ? "Needs you now" : "Unresolved risks and requests"} items={needsYou} empty="No open requests in the loop's Cards." />
        {catchUp && period ? <>
          {!stale && <DecisionBreak reason="returned" breakKey={`returned:${period.since}`} />}
          <Items title="Finished" items={catchUp.finished} empty="No completion reports were recorded during this window." />
          <Items title="Exception pings" items={catchUp.exceptions} empty="No exception pings were recorded." />
          <Items title="Expired requests" items={catchUp.expired} empty="No request expirations were recorded." />
          <section>
            <h2>Gaps in coverage</h2>
            {catchUp.gaps.length ? <ul>{catchUp.gaps.map(({ from, to }) => <li key={from}>{when(from)} to {when(to)} · worker watch unverified</li>)}</ul>
              : <p>No long worker-watch gaps were recorded.</p>}
            <p>The worker watch can miss interruptions of 20 minutes or less. Its record doesn't verify individual product checks.</p>
          </section>
          <button type="button" className="btn" disabled={busy || stale} onClick={() => {
            void save({ seen: period.since }).then((saved) => {
              if (saved && !saved.period) {
                onBackToWork?.(period.since);
                close();
              }
            });
          }}>Back to work</button>
        </> : <>
          <section>
            <h2>What keeps going</h2>
            <p>Running workers can continue while the Mac is awake. Enabled checks and eligible automatic work keep their existing schedule and rules. Requests that need approval can still wait or expire.</p>
            <h2>What Arcadia can watch</h2>
            {problems.length > 0 && <div role="status">
              <p><strong>Exceptions can't reach you right now.</strong></p>
              <ul>{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
            </div>}
            <p>Coverage depends on the Mac staying awake, online and running Arcadia's watches. Arcadia can't check products or send exceptions from this Mac while it sleeps. It only watches products with checks set up.</p>
          </section>
          {period ? <>
            <p>New loop pings wait until your return.{period.exceptions.length > 0 && ` You allowed pings for ${period.exceptions.map((kind) => kind === "fix-it" ? "broken setup" : "confirmed product outages outside quiet hours").join(" and ")}${problems.length ? ", but they can't reach you until the problem above is fixed" : ""}.`}</p>
            <button type="button" className="btn" disabled={busy || stale} onClick={() => void save({ returnNow: period.since })}>Return now</button>
          </> :
            <form className="stack" onSubmit={(event) => {
              event.preventDefault();
              const end = new Date(returnTime);
              if (!busy && !stale && Number.isFinite(end.getTime())) void save({ returnAt: end.toISOString(),
                exceptions: [...(outages ? ["product-outage" as const] : []), ...(setup ? ["fix-it" as const] : [])] });
            }}>
              <label>Return time (your device's time) <input type="datetime-local" required value={returnTime} onChange={(event) => setReturnTime(event.target.value)} /></label>
              <fieldset className="stack">
                <legend>Exceptions to waiting</legend>
                <label><input type="checkbox" checked={outages} onChange={(event) => setOutages(event.target.checked)} /> Confirmed product outages outside quiet hours</label>
                <label><input type="checkbox" checked={setup} onChange={(event) => setSetup(event.target.checked)} /> Broken Arcadia setup, including overnight</label>
              </fieldset>
              <p>Quiet nights still follow the host's 10 PM to 7 AM schedule when enabled. Exceptions use the notification channels already set up.</p>
              <div className="row row-wrap">
                <button className="btn" type="submit" disabled={busy || stale}>Go off duty</button>
                <button className="btn" type="button" disabled={busy} onClick={close}>Cancel</button>
              </div>
            </form>}
        </>}
        {error && <p role="alert">{error.message}</p>}
      </>}
    </main>
  </Scope>;
}
