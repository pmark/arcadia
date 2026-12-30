/**
 * The morning brief (docs/design/calm/README.md §3.6, §4.6, §4.7), at
 * #/brief: phone first, one column. The headline says what needs the
 * operator, the lines say what happened since they last looked (or
 * overnight) and what is next. "Hear it" reads it aloud; with voice on it is
 * read once on opening. The words heard are the words shown (src/design/brief.ts).
 */
import { useEffect, useRef, useState } from "react";
import { OperatorError, type Brief } from "../contract/operator.ts";
import { useRead, useSourceWithRefresh } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { speak, speechAvailable, stopSpeaking } from "../voice/speech.ts";

const OFF = "This host can't compose the morning brief yet.";

export function BriefView() {
  const { refresh } = useSourceWithRefresh();
  const read = useRead("brief", (s) => (s.brief ? s.brief() : Promise.reject(new OperatorError("unavailable", OFF))));
  // Opening the brief reads only: it records no look and acknowledges nothing (Zen launchpad plan, zen-handoffs).
  if (!read.data) return read.state === "error" ? <Failed error={read.error} /> : <Reading what="the morning brief" />;
  return (
    <>
      <Stale read={read} />
      {read.state === "error" && <button className="btn" onClick={refresh}>Refresh brief</button>}
      <BriefPanel brief={read.data} />
    </>
  );
}

function BriefPanel({ brief }: { brief: Brief }) {
  const voice = useVoice();
  const said = useRef(false);
  const [hearing, setHearing] = useState(false);
  const first = brief.needYou[0];

  // With voice on, opening the brief reads it once (spoken with read-back on, captioned and announced with it off).
  useEffect(() => {
    if (!voice || said.current) return;
    said.current = true;
    voice.say(brief.spoken);
  }, [voice, brief.spoken]);
  useEffect(() => () => stopSpeaking(), []);

  const hear = () => {
    if (voice) return voice.say(brief.spoken);
    if (hearing) {
      stopSpeaking();
      return setHearing(false);
    }
    void speak(brief.spoken, setHearing);
  };
  const day = new Date(brief.at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  return (
    <article className="brief stack-group" aria-labelledby="brief-headline">
      <section className="panel stack brief-panel">
        <time className="t-small muted" dateTime={brief.at}>
          {day}
        </time>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <StatusGlyph status={first ? first.status : "done"} size="lg" />
          <h1 id="brief-headline" className="t-title grow">
            {brief.headline}
          </h1>
        </div>
        <div className="stack brief-lines" style={{ gap: "var(--space-gap-tight)" }}>
          {brief.lines.map((line) => (
            <p key={line} style={{ margin: 0 }}>
              {line}
            </p>
          ))}
        </div>
        <div className="row brief-actions">
          {first && (
            <a className="btn btn-primary grow" href={href({ name: "board", step: null, focus: { kind: first.kind === "step" ? "step" : "card", id: first.id } })}>
              Show me
            </a>
          )}
          {speechAvailable() && (
            <button type="button" className="btn" aria-pressed={voice ? undefined : hearing} onClick={hear}>
              {hearing ? "■ Stop" : "▶ Hear it"}
            </button>
          )}
        </div>
      </section>
    </article>
  );
}
