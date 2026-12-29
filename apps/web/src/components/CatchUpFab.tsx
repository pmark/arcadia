/**
 * The "Catch me up" button: pinned to the bottom-left corner on every place,
 * the operator's one press to hear what happened. It asks the coordinator of
 * the Project on screen (else the last one visited) for Clara's recap, shows
 * the recap in that Project's conversation, and plays it in Arcadia's own
 * voice here, where the operator pressed it (client/catchUp.ts). While it
 * speaks, or gets the voice ready, a press stops it; the writing itself runs
 * to the end (the recap lands in the conversation either way). After it ends,
 * "Play again" stays on the button for ten minutes.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CATCH_UP_WORDS } from "../contract/speech.ts";
import { catchUpProject, hostVoice, rememberProject, replyWords, unlockedPlayer } from "../client/catchUp.ts";
import { useTalk } from "../client/talk.tsx";
import { usePlace } from "../client/router.ts";
import { useRead } from "../client/data.tsx";
import { speak, speechAvailable, stopSpeaking } from "../voice/speech.ts";

type Phase = "idle" | "writing" | "voicing" | "playing" | "ready" | "failed";

const REPLAY_MS = 10 * 60 * 1000;

const WORDS: Record<Phase, string> = {
  idle: "Catch me up",
  writing: "Writing your recap…",
  voicing: "Getting the voice ready…",
  playing: "Stop",
  ready: "Play again",
  failed: "Catch me up"
};

/** The App owns the player even in places that hide or move its control. */
export function useCatchUp() {
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const onScreen = place.name === "project" ? place.slug : null;
  useEffect(() => {
    if (onScreen) rememberProject(onScreen);
  }, [onScreen]);
  const projects = portfolio.data?.projects ?? [];
  const slug = catchUpProject(onScreen, projects);
  const title = projects.find((p) => p.slug === slug)?.title ?? slug ?? "";
  const [recapTitle, setRecapTitle] = useState("");

  const [phase, setPhase] = useState<Phase>("idle");
  const [note, setNote] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const audioUrl = useRef<string | null>(null);
  const spoken = useRef<string>("");
  const abort = useRef<AbortController | null>(null);

  const release = useCallback(() => {
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = null;
  }, []);
  useEffect(() => () => {
    abort.current?.abort();
    player.current?.pause();
    release();
  }, [release]);
  // "Play again" lasts ten minutes; then a press writes a new recap.
  useEffect(() => {
    if (phase !== "ready") return;
    const t = window.setTimeout(() => {
      release();
      setPhase("idle");
    }, REPLAY_MS);
    return () => window.clearTimeout(t);
  }, [phase, release]);

  const play = useCallback(async (audio: HTMLAudioElement | null, words: string) => {
    setPhase("playing");
    if (audio && audioUrl.current) {
      audio.src = audioUrl.current;
      audio.onended = () => setPhase("ready");
      try {
        await audio.play();
        return;
      } catch {
        // The phone refused to play without a fresh tap: the button now says so.
        setNote("Tap Play again to hear it.");
        setPhase("ready");
        return;
      }
    }
    // The host's voice is off: the device's own voice reads it.
    if (speechAvailable()) {
      await speak(words);
      setPhase((p) => (p === "playing" ? "ready" : p));
    } else {
      setNote("This device can't read aloud; the recap is in the conversation.");
      setPhase("ready");
    }
  }, []);

  const stop = useCallback(() => {
    abort.current?.abort();
    player.current?.pause();
    stopSpeaking();
    setPhase(audioUrl.current || spoken.current ? "ready" : "idle");
  }, []);

  const press = useCallback(async (send: ReturnType<typeof useTalk>["send"]) => {
    // The coordinator's turn can't be called back once sent: while it writes, a press does nothing.
    if (phase === "writing") return;
    if (phase === "voicing" || phase === "playing") return stop();
    setNote(null);
    // Made inside the press, so the phone lets it play when the recap is ready.
    const audio = (player.current ??= unlockedPlayer());
    if (phase === "ready") return play(audio, spoken.current);
    if (!slug) {
      setNote("There's no Project to catch up on yet.");
      return setPhase("failed");
    }
    release();
    spoken.current = "";
    setRecapTitle(title);
    const controller = new AbortController();
    abort.current = controller;
    setPhase("writing");
    try {
      // Quiet: this button voices the recap itself, so the reply isn't also announced or read by the device.
      const sent = await send(slug, CATCH_UP_WORDS, { quiet: true });
      if (controller.signal.aborted) return;
      const words = replyWords(sent ? sent.reply : null);
      if (!sent || !words) throw new Error(sent && sent.storedOnly ? "The coordinator is off on this host, so no recap was written." : "No recap came back. Try again in a moment.");
      spoken.current = words;
      setPhase("voicing");
      let blob: Blob | null = null;
      try {
        blob = await hostVoice(words, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        setNote(`Arcadia's voice failed, so this device is reading it. ${error instanceof Error ? error.message : ""}`.trim());
      }
      if (controller.signal.aborted) return;
      if (blob) audioUrl.current = URL.createObjectURL(blob);
      await play(audio, words);
    } catch (error) {
      if (controller.signal.aborted) return;
      setNote(error instanceof Error ? error.message : String(error));
      setPhase("failed");
    }
  }, [phase, slug, title, play, stop, release]);

  return { phase, note, title: phase === "idle" || phase === "failed" ? title : recapTitle, press };
}

export type CatchUp = ReturnType<typeof useCatchUp>;

export function CatchUpFab({ recap: { phase, note, title, press } }: { recap: CatchUp }) {
  const { send } = useTalk();
  const busy = phase === "writing" || phase === "voicing";
  // Each name starts with the words on the button, so a voice user can say what they see (WCAG 2.5.3).
  const label =
    phase === "playing"
      ? "Stop: the recap is playing"
      : phase === "voicing"
        ? `${WORDS[phase]} Press to stop.`
        : phase === "writing"
          ? WORDS[phase]
          : phase === "ready"
            ? `Play again: the recap of ${title}`
            : `Catch me up: a recap of ${title}, read aloud in Arcadia's voice`;
  return (
    <aside className="catchup" aria-label="Catch me up">
      <button type="button" className="catchup-fab" data-phase={phase} onClick={() => void press(send)} aria-label={label} title={label} aria-busy={busy || undefined}>
        <span className="catchup-mark" aria-hidden="true">
          {phase === "playing" ? "■" : busy ? <span className="catchup-spin" /> : "🎧"}
        </span>
        <span className="catchup-words" aria-hidden="true">
          {WORDS[phase]}
        </span>
      </button>
      {/* Always mounted, so a screen reader hears each change of state and each note. */}
      {note && <p className="catchup-note t-small">{note}</p>}
      <span className="sr-only" role="status">
        {note ?? (phase === "writing" || phase === "voicing" ? WORDS[phase] : "")}
      </span>
    </aside>
  );
}
