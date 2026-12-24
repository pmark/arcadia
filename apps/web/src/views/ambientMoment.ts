/**
 * Milestone moments on the room display (REQ-11; docs/design/zen/room-display.md
 * "Milestone moments"). A fresh verified win may slowly brighten its project
 * and trace a short arc into the sky, for six seconds at most, on one screen.
 *
 * The screen asks only while it could play: visible, not private, motion not
 * paused, reduced motion off and no answer being typed. It plays only after
 * the host confirms the one durable claim for that win (src/loop/milestoneMoments.ts),
 * and stops at once, for good, if any of that changes. It never asks twice
 * for a win, never replays, and never opens a dialog, makes a sound, flashes,
 * moves focus or waits to be dismissed. The recap holds every win either way.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OperatorSource } from "../contract/operator.ts";
import type { MomentClaimAnswer } from "../contract/moments.ts";
import type { AmbientTile, AmbientWin } from "./ambient.ts";

/** The whole moment: a slow brighten, a short arc, and back to still. */
export const MOMENT_PLAY_MS = 6_000;
/**
 * A win older than this by this screen's clock is not asked about. The host's
 * own 30-second window decides; this margin only allows for a slow clock.
 */
export const MOMENT_LOOKBACK_MS = 90_000;

export interface MomentPlay {
  slug: string;
  win: string;
}

/** Wins a screen may still ask about, newest first. */
export function momentCandidates(tiles: readonly AmbientTile[], now: number, asked: ReadonlySet<string>): AmbientWin[] {
  return tiles.flatMap((t) => t.wins)
    .filter((w) => !asked.has(w.id) && Number.isFinite(Date.parse(w.at)) && now - Date.parse(w.at) < MOMENT_LOOKBACK_MS)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** An answer being written: a text field, a choice list or editable text has focus. */
export function answerFocused(el: Element | null = document.activeElement): boolean {
  if (!el || el === document.body) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "image"].includes(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

function subscribe(notify: () => void) {
  const media = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  document.addEventListener("visibilitychange", notify);
  document.addEventListener("focusin", notify);
  document.addEventListener("focusout", notify);
  media?.addEventListener?.("change", notify);
  return () => {
    document.removeEventListener("visibilitychange", notify);
    document.removeEventListener("focusin", notify);
    document.removeEventListener("focusout", notify);
    media?.removeEventListener?.("change", notify);
  };
}

/** Visible, motion allowed by the system, and no answer focused: the screen's own part of eligibility. */
function screenAllows(): boolean {
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // focusout fires before the next element has focus: read it after the event settles.
  return document.visibilityState === "visible" && !reduced && !answerFocused();
}

function useScreenAllows(): boolean {
  return useSyncExternalStore((notify) => subscribe(() => queueMicrotask(notify)), screenAllows, () => false);
}

/**
 * Which win is playing on this screen now, if any. `source.claimMoment`
 * absent (fixtures, an older host) means the recap only.
 */
export function useMilestoneMoment(
  source: OperatorSource, tiles: readonly AmbientTile[], device: string, opts: { privateMode: boolean; paused: boolean }
): MomentPlay | null {
  const allows = useScreenAllows();
  const eligible = allows && !opts.privateMode && !opts.paused;
  const [playing, setPlaying] = useState<MomentPlay | null>(null);
  const [retry, setRetry] = useState(0);
  const asked = useRef(new Set<string>());
  const busy = useRef(false);
  const live = useRef(eligible);
  live.current = eligible;

  // Anything that makes the screen ineligible stops the moment at once; it never resumes or replays.
  useEffect(() => {
    if (!eligible) setPlaying(null);
  }, [eligible]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setPlaying(null), MOMENT_PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [playing]);

  const candidate = eligible && !playing && source.claimMoment ? momentCandidates(tiles, Date.now(), asked.current)[0] : undefined;
  useEffect(() => {
    if (!candidate || busy.current || !source.claimMoment) return;
    busy.current = true;
    let waiting = 0;
    const sent = performance.now();
    void source.claimMoment({ project: candidate.slug, win: candidate.id, device, eligible: true })
      .catch((): MomentClaimAnswer => ({ status: "recap-only", win: candidate.id, reason: "uncertain" }))
      .then((answer) => {
        busy.current = false;
        if (answer.status === "wait") {
          waiting = window.setTimeout(() => setRetry((n) => n + 1), Math.max(250, answer.retryInMs));
          return;
        }
        asked.current.add(candidate.id);
        // Granted is durable, so this win never plays anywhere else: play only if this screen still may, inside the window.
        if (answer.status === "granted" && live.current && performance.now() - sent < answer.remainingMs) {
          setPlaying({ slug: candidate.slug, win: candidate.id });
        } else setRetry((n) => n + 1);
      });
    return () => window.clearTimeout(waiting);
    // One claim per candidate; `retry` asks again after a wait.
  }, [candidate?.id, retry]);

  return playing;
}
