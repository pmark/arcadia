import { useRead, useWrite } from "../client/data.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { Failed, Stale } from "./Reading.tsx";

/**
 * The loop's own On/Off. A real switch (role="switch", aria-checked), its
 * state in words beside a status glyph, and one sentence on what the state
 * means, announced when it changes. Pressing it is the operator's act; it
 * never sets ARCADIA_LOOP or runs a tick.
 *
 * Compact (the Focus Board's header): glyph, "Loop on/off" and the switch on
 * one line. The sentence stays as the switch's description and is shown only
 * while the OFF switch is set, when it matters.
 */
export function LoopSwitch({ compact = false }: { compact?: boolean }) {
  const sw = useRead("loop", (s) => s.loopSwitch());
  const { run, busy, error } = useWrite();
  if (!sw.data) return sw.state === "error" ? <Failed error={new Error(`The loop's switch couldn't be read: ${sw.error.message}`)} /> : null;
  const { on, killed, line } = sw.data;
  const toggle = (label: string) => (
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
      {label}
    </button>
  );
  if (compact) {
    return (
      <div className="loop-switch-compact stack" style={{ gap: 0 }}>
        <Stale read={sw} />
        <span className="row-tight">
          <StatusGlyph status={on ? "working" : killed ? "blocked" : "idle"} size="md" />
          {toggle(on ? "Loop on" : "Loop off")}
        </span>
        <p id="loop-switch-line" className={killed ? "t-small" : "sr-only"} role="status" style={{ margin: 0 }}>
          {line}
        </p>
        {error && <Failed error={error} />}
      </div>
    );
  }
  return (
    <section className="panel stack loop-switch" aria-labelledby="loop-switch-label">
      <Stale read={sw} />
      <div className="row" style={{ flexWrap: "wrap" }}>
        <StatusGlyph status={on ? "working" : killed ? "blocked" : "idle"} size="lg" />
        <h2 id="loop-switch-label" className="t-heading grow" style={{ margin: 0 }}>
          The loop is <span className={on ? "t-accent" : undefined}>{on ? "on" : "off"}</span>
        </h2>
        {toggle("Run the loop")}
      </div>
      <p id="loop-switch-line" className="t-small" role="status" style={{ margin: 0 }}>
        {line}
      </p>
      {error && <Failed error={error} />}
    </section>
  );
}
