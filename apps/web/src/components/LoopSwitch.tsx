import { useRead, useWrite } from "../client/data.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { Failed, Stale } from "./Reading.tsx";

/**
 * The loop's own On/Off. A real switch (role="switch", aria-checked), its
 * state in words beside a status glyph, and one sentence on what the state
 * means, announced when it changes. Pressing it is the operator's act; it
 * never sets ARCADIA_LOOP or runs a tick.
 */
export function LoopSwitch() {
  const sw = useRead("loop", (s) => s.loopSwitch());
  const { run, busy, error } = useWrite();
  if (!sw.data) return sw.state === "error" ? <Failed error={new Error(`The loop's switch couldn't be read: ${sw.error.message}`)} /> : null;
  const { on, killed, line } = sw.data;
  return (
    <section className="panel stack loop-switch" aria-labelledby="loop-switch-label">
      <Stale read={sw} />
      <div className="row" style={{ flexWrap: "wrap" }}>
        <StatusGlyph status={on ? "working" : killed ? "blocked" : "idle"} size="lg" />
        <h2 id="loop-switch-label" className="t-heading grow" style={{ margin: 0 }}>
          The loop is <span className={on ? "t-accent" : undefined}>{on ? "on" : "off"}</span>
        </h2>
        <button
          type="button"
          className="btn switch"
          role="switch"
          aria-checked={on}
          aria-describedby="loop-switch-line"
          disabled={busy}
          onClick={() => void run((s) => s.setLoop(!on))}
        >
          <span className="switch-track" aria-hidden="true">
            <span className="switch-word">{on ? "On" : "Off"}</span>
          </span>
          Run the loop
        </button>
      </div>
      <p id="loop-switch-line" className="t-small" role="status" style={{ margin: 0 }}>
        {line}
      </p>
      {error && <Failed error={error} />}
    </section>
  );
}
