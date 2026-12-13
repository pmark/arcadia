import { useEffect, useRef, useState } from "react";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { setUi, uiNow, useUi } from "../client/ui.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { useHoldReload } from "../client/reloadHolds.ts";

/**
 * The voice controls in the chrome: talk (push to talk, Alt+V), read-back on
 * or off, and a glyph that shows whether Arcadia is listening, thinking or
 * speaking. Each state has a shape and a word, never colour or sound alone.
 * On a phone the read-back switch lives in the header's menu instead.
 * Where the browser can't listen, the mic opens the typed command line.
 */
export function VoiceButtons({ readAloud = true }: { readAloud?: boolean }) {
  const v = useVoice();
  if (!v) return null;
  const state = v.listening ? "Listening" : v.speaking ? "Speaking" : v.working ? "Working" : "Ready";
  return (
    <div className="row-tight voice-buttons">
      <button
        type="button"
        className="btn mic"
        data-state={state.toLowerCase()}
        aria-pressed={v.canListen ? v.listening : undefined}
        onClick={v.canListen ? v.toggleListen : (e) => (uiNow().dock ? closeDock() : openDock(e.currentTarget))}
        title={v.canListen ? "Talk (Alt+V). Say help to hear what you can say." : "Voice input isn't available in this browser: type a command instead."}
        aria-label={v.canListen ? (v.listening ? "Stop listening" : "Talk") : "Type a command"}
      >
        <MicGlyph />
        {/* Ready is the resting state and goes unsaid; the others show while they last. */}
        {state !== "Ready" && <span className="t-label">{state}</span>}
      </button>
      {readAloud && <ReadAloudButton />}
    </div>
  );
}

export function ReadAloudButton({ withLabel = false }: { withLabel?: boolean }) {
  const v = useVoice();
  if (!v) return null;
  return (
    <button
      type="button"
      className={withLabel ? "btn btn-quiet menu-item" : "btn btn-quiet"}
      aria-pressed={v.readBack}
      onClick={() => v.setReadBack(!v.readBack)}
      title={v.canSpeak ? "Read answers aloud" : "Speech isn't available in this browser; answers are captioned"}
      aria-label={withLabel ? undefined : `Read aloud: ${v.readBack ? "on" : "off"}`}
    >
      <SpeakerGlyph on={v.readBack} />
      {withLabel && <span className="grow">Read answers aloud</span>}
      {withLabel && <span className="t-label">{v.readBack ? "On" : "Off"}</span>}
    </button>
  );
}

/** Where focus returns when the command line closes: whatever opened it. */
let dockOpener: HTMLElement | null = null;

export function openDock(from: HTMLElement | null): void {
  dockOpener = from;
  setUi({ dock: true });
}

function closeDock(): void {
  setUi({ dock: false });
  const back = dockOpener;
  dockOpener = null;
  if (back?.isConnected) back.focus();
}

/** How long a caption stays on screen after it lands, when the command line is folded. */
const CAPTION_LINGER_MS = 8000;

/**
 * Captions and the command line. Folded by default, so nothing covers the
 * page: a caption strip appears while Arcadia is listening or speaking, or a
 * yes/no is waiting, then folds itself away. The header's menu (or the mic,
 * where the browser can't listen) opens the full dock with the typed command
 * line. Everything Arcadia says or hears still reaches the live region (the
 * sound-off test), and a pending yes/no always shows as two buttons, so a
 * confirmation never depends on the voice.
 */
export function CaptionDock() {
  const v = useVoice();
  const { dock: open } = useUi();
  const [typed, setTyped] = useState("");
  // Typed and folded away, the command line still holds it: no automatic reload over it.
  useHoldReload("caption-dock", typed.trim() !== "");
  const [fresh, setFresh] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Keyed on the latest caption's id: the list is capped, so its length stops changing.
  const latest = v?.captions.at(-1)?.id ?? null;
  useEffect(() => {
    if (latest === null) return;
    setFresh(true);
    const t = window.setTimeout(() => setFresh(false), CAPTION_LINGER_MS);
    return () => window.clearTimeout(t);
  }, [latest]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        closeDock();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!v) return null;
  const live = (
    // Screen readers already speak; only announce here when Arcadia isn't speaking itself.
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {v.readBack ? "" : v.announcement}
    </div>
  );
  const strip = v.listening || v.speaking || !!v.interim || !!v.pending || fresh;
  const shown = open ? v.captions : v.captions.slice(-1);
  // The live region stays mounted in one place whatever shows, so no announcement is lost to a remount.
  return (
    <>
      {live}
      {(open || strip) && (
        <section className="caption-dock panel" aria-label="Voice and captions" data-open={open ? "" : undefined}>
          {open && (
            <div className="spread">
              <span className="t-label">Captions</span>
              <button type="button" className="btn btn-quiet" onClick={closeDock} aria-label="Close the command line">
                <CloseGlyph />
              </button>
            </div>
          )}
          <ol className="captions" aria-label="Recent captions">
            {shown.map((c) => (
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
            {v.listening && !v.interim && shown.length === 0 && (
              <li className="caption muted">Listening…</li>
            )}
            {open && v.captions.length === 0 && !v.interim && <li className="caption muted">Try “what's new” or “read the card”.</li>}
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
          {open && (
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
                ref={input}
                className="field"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Type a command"
                autoComplete="off"
                enterKeyHint="go"
              />
              <button type="submit" className="btn" disabled={!typed.trim()}>
                Run
              </button>
            </form>
          )}
        </section>
      )}
    </>
  );
}

export function CloseGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function pendingLine(p: NonNullable<ReturnType<typeof useVoice>>["pending"]): string {
  if (!p) return "";
  if (p.kind === "answer") return `Answer “${p.card.title}” with ${p.card.options[p.optionIndex].label}?`;
  if (p.kind === "add-task") return `Add to ${p.title}: ${p.text}?`;
  if (p.kind === "reply") return `Reply in ${p.title}: ${p.text}?`;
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

export function SpeakerGlyph({ on }: { on: boolean }) {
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
