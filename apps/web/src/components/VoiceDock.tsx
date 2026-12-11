import { useState } from "react";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { PHONE_QUERY } from "../client/labs.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

/**
 * The voice controls in the chrome: talk (push to talk, Alt+V), read-back on
 * or off, and a glyph that shows whether Arcadia is listening, thinking or
 * speaking. Each state has a shape and a word, never colour or sound alone.
 */
export function VoiceButtons() {
  const v = useVoice();
  if (!v) return null;
  const state = v.listening ? "Listening" : v.speaking ? "Speaking" : v.working ? "Working" : "Ready";
  return (
    <div className="row-tight voice-buttons">
      <button
        type="button"
        className="btn mic"
        data-state={state.toLowerCase()}
        aria-pressed={v.listening}
        onClick={v.toggleListen}
        title={v.canListen ? "Talk (Alt+V). Say help to hear what you can say." : "Voice input isn't available in this browser. Type a command below."}
        aria-label={v.listening ? "Stop listening" : "Talk"}
      >
        <MicGlyph />
        <span className="t-label">{state}</span>
      </button>
      <button
        type="button"
        className="btn btn-quiet"
        aria-pressed={v.readBack}
        onClick={() => v.setReadBack(!v.readBack)}
        title={v.canSpeak ? "Read answers aloud" : "Speech isn't available in this browser; answers are captioned"}
        aria-label={`Read aloud: ${v.readBack ? "on" : "off"}`}
      >
        <SpeakerGlyph on={v.readBack} />
      </button>
    </div>
  );
}

/**
 * Captions and the command line, docked at the bottom. Everything Arcadia
 * says or hears is written here (the sound-off test). A pending yes/no shows
 * as two buttons, so a confirmation never depends on the voice.
 */
export function CaptionDock() {
  const v = useVoice();
  const [typed, setTyped] = useState("");
  // On a phone the captions start folded, so the dock doesn't cover the remote.
  const [open, setOpen] = useState(() => !window.matchMedia?.(PHONE_QUERY).matches);
  if (!v) return null;
  return (
    <section className="caption-dock panel" aria-label="Voice and captions" data-open={open ? "" : undefined}>
      {/* Screen readers already speak; only announce here when Arcadia isn't speaking itself. */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {v.readBack ? "" : v.announcement}
      </div>
      <div className="spread">
        <span className="t-label">Captions</span>
        <button type="button" className="btn btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <>
          <ol className="captions" aria-label="Recent captions">
            {v.captions.map((c) => (
              <li key={c.id} className="caption" data-who={c.who}>
                <span className="t-label">{c.who === "you" ? "You" : c.who === "arcadia" ? "Arcadia" : c.who === "phone" ? "Phone" : "Screen"}</span>
                <span>{c.text}</span>
              </li>
            ))}
            {v.interim && (
              <li className="caption" data-who="you" data-interim="">
                <span className="t-label">Hearing</span>
                <span>{v.interim}…</span>
              </li>
            )}
            {v.captions.length === 0 && !v.interim && <li className="caption muted">Press Talk or Alt+V and say “what's new”, or type it below.</li>}
          </ol>
          {v.pending && (
            <div className="row confirm" role="group" aria-label="Waiting for your yes">
              <StatusGlyph status="attention" size="md" label="Waiting for your yes" />
              <span className="grow t-small">{pendingLine(v.pending)}</span>
              <button type="button" className="btn btn-answer" onClick={() => void v.confirm()}>
                Yes
              </button>
              <button type="button" className="btn" onClick={v.cancel}>
                Cancel
              </button>
            </div>
          )}
        </>
      )}
      <form
        className="command"
        onSubmit={(e) => {
          e.preventDefault();
          const t = typed;
          setTyped("");
          void v.run(t);
        }}
      >
        <label className="sr-only" htmlFor="voice-command">
          Command
        </label>
        <input
          id="voice-command"
          className="field"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Type a command: what's new, read the card, option 2, go to …"
          autoComplete="off"
        />
        <button type="submit" className="btn" disabled={!typed.trim()}>
          Run
        </button>
      </form>
    </section>
  );
}

function pendingLine(p: NonNullable<ReturnType<typeof useVoice>>["pending"]): string {
  if (!p) return "";
  if (p.kind === "answer") return `Answer “${p.card.title}” with ${p.card.options[p.optionIndex].label}?`;
  if (p.kind === "add-task") return `Add to ${p.title}: ${p.text}?`;
  return `Send to the coordinator in ${p.title}: ${p.text}?`;
}

export function MicGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" fill="currentColor" />
      <path d="M3 7.5 A5 5 0 0 0 13 7.5 M8 12.5 V14.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function SpeakerGlyph({ on }: { on: boolean }) {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 6 H5 L9 2.5 V13.5 L5 10 H2 Z" fill="currentColor" />
      {on ? (
        <path d="M11 5.5 A3.5 3.5 0 0 1 11 10.5 M12.8 3.5 A6 6 0 0 1 12.8 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      ) : (
        <path d="M11 6 L15 10 M15 6 L11 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      )}
    </svg>
  );
}
