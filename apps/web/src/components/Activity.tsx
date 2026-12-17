import { useEffect, useRef, useState } from "react";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { diffActivity, newCardsSentence, type ActivityEvent, type Snapshot } from "../voice/activity.ts";
import { earcon } from "../voice/speech.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { useAnnouncer } from "../client/announcer.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { activityAttention } from "../design/activity.ts";

/**
 * Activity in the chrome (UX-VISION.md §4, "Watch"): how many tasks are being
 * worked on right now, drawn as the working glyph, and the latest change
 * landing with an arrival pulse. The full list opens on request. Changes are
 * shown silently. Attention notices use the app's shared announcer.
 */
export function ActivityTicker({ quiet = false }: { quiet?: boolean }) {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const last = useRef<Snapshot | null>(null);

  useEffect(() => {
    if (!portfolio.data || !cards.data) return;
    const next = { portfolio: portfolio.data, open: cards.data };
    const fresh = diffActivity(last.current, next);
    last.current = next;
    if (fresh.length === 0) return;
    setEvents((e) => [...e, ...fresh].slice(-20));
  }, [portfolio.data, cards.data]);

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
 * New blockers and sustained stalls share the app's live region. The first
 * read establishes a baseline. On later loads, saved IDs distinguish new
 * attention from anything that was already visible.
 */
export function useCardAnnouncements(): void {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const announcer = useAnnouncer();
  const voice = useVoice();
  const sounds = voice?.sounds ?? false;
  const known = useRef<string[] | null>(null);
  useEffect(() => {
    if (cards.state !== "ready" || portfolio.state !== "ready") return;
    const projects = portfolio.data.projects;
    const { blockers, stalls } = activityAttention(projects, cards.data);
    const keys = [...blockers.map((card) => `card:${card.id}`), ...stalls.map((stall) => stall.key)];
    // Persist only attention IDs, never titles or content. Keep the last good
    // set on read errors. The first-ever read is already visible in the app.
    const saved = readAttentionKeys();
    const previous = new Set(saved ?? known.current ?? keys);
    const freshCards = blockers.filter((c) => !previous.has(`card:${c.id}`)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const freshStalls = stalls.filter((s) => !previous.has(s.key));
    known.current = keys;
    writeAttentionKeys(keys);
    const unheard = freshCards.filter((c) => announcer.claim(`card:${c.id}`));
    const title = (slug: string) => projects.find((p) => p.slug === slug)?.title ?? slug;
    announcer.say(newCardsSentence(unheard, title));
    const unreported = freshStalls.filter((s) => announcer.claim(s.key));
    if (unreported.length === 1) {
      const [{ project, task }] = unreported;
      announcer.say(`${task.title} is stalled in ${project.title}.`);
    } else if (unreported.length > 1) {
      announcer.say(`${unreported.length} tasks are stalled. Open Activity for details.`);
    }
    if (unheard.length || unreported.length) earcon("notice", sounds);
  }, [portfolio, cards, announcer, sounds]);
}

const ATTENTION_KEY = "arcadia.activity.attention";

function readAttentionKeys(): string[] | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(ATTENTION_KEY) ?? "null");
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : null;
  } catch {
    return null;
  }
}

function writeAttentionKeys(keys: string[]): void {
  try {
    const value = JSON.stringify(keys);
    if (localStorage.getItem(ATTENTION_KEY) !== value) localStorage.setItem(ATTENTION_KEY, value);
  } catch {
    // Without storage, the current page still remembers its last good set.
  }
}
