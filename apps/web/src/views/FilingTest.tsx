/** Settings › Message filing: one press tests how well a model would file the operator's past messages, and shows the scores. */
import { useState } from "react";
import type { FilingShares, FilingTest } from "../contract/filingTest.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { Failed, Reading } from "../components/Reading.tsx";
import { fieldDomId } from "../design/settingsRows.ts";

const modelName = (model: string) => (/^(?:haiku|sonnet|opus)$/i.test(model) ? `Claude ${model[0].toUpperCase()}${model.slice(1).toLowerCase()}` : model);
const when = (at: string) => new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

export function sharesLine(s: FilingShares): string {
  const all = s.right + s.wrongButSure + s.asked;
  return all === 0 ? "no messages to score" : `${Math.round((100 * s.right) / all)}% right, ${s.wrongButSure} wrong while sure, ${s.asked} it would ask about`;
}

export function resultLines(test: FilingTest): string[] {
  if (test.state !== "done" || !test.projects || !test.threads) return [];
  return [
    test.passes ? "It passed. Nothing changes until you decide." : "It isn't good enough yet, so you'll still be asked.",
    `Right project: ${sharesLine(test.projects)}.`,
    `Right thread: ${sharesLine(test.threads)}. You had confirmed ${test.threadsConfirmed ?? 0} of these threads, so this score is a rough guide.`,
    ...(test.unanswered ? [`${test.unanswered} requests got no answer from the model.`] : [])
  ];
}

/** The button that opened the question is gone, so focus moves to the question, which says what is sent. */
const focusOnce = (el: HTMLDivElement | null) => el?.focus();

export function FilingRow() {
  const read = useRead("filing-test", (s) => (s.filingTest ? s.filingTest() : Promise.reject(new Error("This host can't run the filing test."))));
  const { run, busy, error } = useWrite();
  const [asking, setAsking] = useState(false);
  const test = read.data;
  return (
    <div id={fieldDomId("filing", "test")} tabIndex={-1} className="stack">
      <p className="t-small">When a message doesn't name a step, Arcadia asks which project it is for. This test shows how well a model would choose by itself.</p>
      {!test ? (
        read.state === "error" ? <Failed error={read.error} /> : <Reading what="the last test" />
      ) : (
        <>
          <div role="status" className="stack">
            {test.state === "running" && <p>Testing now. This can take about 10 minutes, and you can leave this page.</p>}
            {test.state === "failed" && <p>The last test didn't finish. {test.problem}</p>}
            {test.state === "done" && (
              <>
                <p className="t-small">{test.messages} messages, {when(test.finishedAt ?? test.startedAt!)}</p>
                <ul>{resultLines(test).map((line) => <li key={line}>{line}</li>)}</ul>
              </>
            )}
          </div>
          {test.state !== "running" &&
            (asking ? (
              <div className="settings-readback stack" role="group" aria-label="Check the test" aria-describedby="filing-test-sends" tabIndex={-1} ref={focusOnce}>
                <p id="filing-test-sends" className="t-small">
                  This sends up to {test.limit} of your past messages to {modelName(test.model)}. With them go your project, step and thread names, the line you're on in each open step, a few recent words from each thread, and the start of messages you moved. It uses your Claude plan, and it stops first if it could cost extra.
                </p>
                <div className="row">
                  <button type="button" className="btn btn-primary" disabled={busy} data-confirm onClick={() => void run((s) => s.startFilingTest!()).then(() => setAsking(false))}>
                    Send and test
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => setAsking(false)}>
                    Not now
                  </button>
                </div>
              </div>
            ) : (
              <div className="row">
                <button type="button" className="btn" onClick={() => setAsking(true)}>
                  {test.state === "never" ? "Run the filing test" : "Run it again"}
                </button>
              </div>
            ))}
          {error && <p className="t-small settings-problem" role="alert">It didn't start: {error.message}</p>}
        </>
      )}
    </div>
  );
}
