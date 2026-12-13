import { useId } from "react";
import { useRead, useWrite } from "../client/data.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { Failed, Stale } from "./Reading.tsx";

/**
 * The loop's own On/Off, called "Autopilot" for the operator (pmark,
 * 2026-12-12: "Loop" means nothing to a layman). On: Arcadia starts the next
 * steps of approved plans by itself, within the caps. Off: nothing new starts
 * unless the operator presses Start. Sized for the Focus Board's header. A real switch
 * (role="switch", aria-checked) beside a status glyph, "Autopilot on/off" in
 * words. The sentence on what the state means is the switch's description,
 * announced when it changes, and shown only while the OFF switch is set,
 * when it matters. Pressing it is the operator's act; it never sets
 * ARCADIA_LOOP or runs a tick.
 */
export function LoopSwitch() {
  const sw = useRead("loop", (s) => s.loopSwitch());
  const { run, busy, error } = useWrite();
  const lineId = useId();
  if (!sw.data) return sw.state === "error" ? <Failed error={new Error(`Autopilot's switch couldn't be read: ${sw.error.message}`)} /> : null;
  const { on, killed, line } = sw.data;
  return (
    <div className="loop-switch-compact stack" style={{ gap: 0 }}>
      <Stale read={sw} />
      <span className="row-tight">
        <StatusGlyph status={on ? "working" : killed ? "blocked" : "idle"} size="md" label={on ? "Autopilot on" : killed ? "Autopilot off, OFF switch set" : "Autopilot off"} />
        <button type="button" className="btn switch" role="switch" aria-checked={on} aria-describedby={lineId} disabled={busy} onClick={() => void run((s) => s.setLoop(!on))}>
          <span className="switch-track" aria-hidden="true">
            <span className="switch-word">{on ? "On" : "Off"}</span>
          </span>
          Autopilot
        </button>
      </span>
      <p id={lineId} className={killed ? "t-small" : "sr-only"} role="status" style={{ margin: 0 }}>
        {line}
      </p>
      {error && <Failed error={error} />}
    </div>
  );
}
