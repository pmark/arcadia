import { useEffect, useRef, useState } from "react";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { coalesce, diffActivity, newCardsSentence, type ActivityEvent, type Snapshot } from "../voice/activity.ts";
import { earcon } from "../voice/speech.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { useAnnouncer } from "../client/announcer.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

/**
 * Activity in the chrome (UX-VISION.md §4, "Watch"): how many tasks are being
 * worked on right now, drawn as the working glyph, and the latest change
 * landing with an arrival pulse. The full list opens on request. Changes are
 * announced politely through the app's announcer, ten at a time as one
 * sentence, and a new Card gets one soft earcon: never unprompted speech. New
 * cards themselves are announced by `useCardAnnouncements`, once.
 */
export function ActivityTicker({ quiet = false }: { quiet?: boolean }) {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const voice = useVoice();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const announcer = useAnnouncer();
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
    // New cards are announced on their own (useCardAnnouncements), so they aren't heard twice.
    announcer.say(coalesce(fresh.filter((e) => !e.cardId)));
    if (fresh.some((e) => e.status === "attention")) earcon("notice", soundsRef.current);
  }, [portfolio.data, cards.data, announcer]);

  const working = (portfolio.data?.projects ?? []).reduce((n, p) => n + (p.paused ? 0 : (p.counts.running ?? 0)), 0);
  const latest = events[events.length - 1];
  const crewLine = working ? `${working} ${working === 1 ? "task" : "tasks"} being worked on` : "No work running";

  // Zero is never drawn. `quiet` (a phone header) keeps the announcements and earcons and leaves the drawing to the menu.
  const drawn = !quiet && (working > 0 || !!latest);
  return (
    <>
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
              {crewLine}. <a href={href({ name: "activity" })}>Open Activity</a>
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

/**
 * Each new open card, announced once in the app's live region, voice preview
 * or not. The cards open when the app is first read are what the chrome's
 * count already shows, so they are not announced. A card a message already
 * announced (the coordinator raising it) is skipped by its key.
 */
export function useCardAnnouncements(): void {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const announcer = useAnnouncer();
  const known = useRef<Set<string> | null>(null);
  const projects = useRef(portfolio.data?.projects ?? []);
  projects.current = portfolio.data?.projects ?? projects.current;
  useEffect(() => {
    if (!cards.data) return;
    if (!known.current) {
      known.current = new Set(cards.data.map((c) => c.id));
      return;
    }
    const seen = known.current;
    // Oldest first, so the sentence ends on the newest.
    const fresh = cards.data.filter((c) => !seen.has(c.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    fresh.forEach((c) => seen.add(c.id));
    const unheard = fresh.filter((c) => announcer.claim(`card:${c.id}`));
    const title = (slug: string) => projects.current.find((p) => p.slug === slug)?.title ?? slug;
    announcer.say(newCardsSentence(unheard, title));
  }, [cards.data, announcer]);
}
