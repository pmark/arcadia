import { useEffect, useRef, useState } from "react";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { coalesce, diffActivity, type ActivityEvent, type Snapshot } from "../voice/activity.ts";
import { earcon } from "../voice/speech.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

/**
 * Activity in the chrome (UX-VISION.md §4, "Watch"): how many tasks are being
 * worked on right now, drawn as the working glyph, and the latest change
 * landing with an arrival pulse. The full list opens on request. Changes are
 * announced politely, ten at a time as one sentence, and a new Card gets one
 * soft earcon: never unprompted speech.
 */
export function ActivityTicker({ quiet = false }: { quiet?: boolean }) {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const voice = useVoice();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [announce, setAnnounce] = useState("");
  const last = useRef<Snapshot | null>(null);
  const soundsRef = useRef(voice?.sounds ?? false);
  soundsRef.current = voice?.sounds ?? false;

  useEffect(() => {
    if (!portfolio.data || !cards.data) return;
    const next = { portfolio: portfolio.data, open: cards.data };
    const fresh = diffActivity(last.current, next);
    last.current = next;
    if (fresh.length === 0) return;
    setEvents((e) => [...e, ...fresh].slice(-20));
    setAnnounce(coalesce(fresh));
    if (fresh.some((e) => e.status === "attention")) earcon("notice", soundsRef.current);
  }, [portfolio.data, cards.data]);

  const working = (portfolio.data?.projects ?? []).reduce((n, p) => n + (p.paused ? 0 : (p.counts.running ?? 0)), 0);
  const latest = events[events.length - 1];
  const crewLine = working ? `${working} ${working === 1 ? "task" : "tasks"} being worked on` : "No work running";

  const politely = (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {announce}
    </div>
  );
  // Zero is never drawn: with nothing running and nothing new, only the live region stays.
  // `quiet` (a phone header) keeps the announcements and earcons and leaves the drawing to the menu.
  const drawn = !quiet && (working > 0 || !!latest);
  return (
    <>
      {politely}
      {drawn && (
        <details className="activity">
          <summary className="btn btn-quiet" aria-label={`Activity. ${crewLine}.${latest ? ` Latest: ${latest.text}.` : ""}`}>
            <StatusGlyph status={working ? "working" : "idle"} size="md" label={crewLine} />
            <span className="t-label" aria-hidden="true">
              {working}
            </span>
            {latest && (
              <span key={latest.id} className="activity-latest t-small" aria-hidden="true">
                <StatusGlyph status={latest.status} size="sm" />
                {latest.text}
              </span>
            )}
          </summary>
          <div className="activity-list panel">
            <p className="t-small" style={{ margin: 0 }}>
              {crewLine}.
            </p>
            {events.length === 0 ? (
              <p className="t-small muted" style={{ margin: 0 }}>
                Changes since you opened Arcadia appear here.
              </p>
            ) : (
              <ol aria-label="Recent activity">
                {[...events].reverse().map((e) => (
                  <li key={e.id}>
                    <a className="ref" href={e.project ? href({ name: "project", slug: e.project, tab: "map", sheet: null }) : href({ name: "portfolio" })}>
                      <StatusGlyph status={e.status} size="sm" />
                      <span className="t-small">{e.text}</span>
                      <time className="t-label" dateTime={e.at}>
                        {new Date(e.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                      </time>
                    </a>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>
      )}
    </>
  );
}
