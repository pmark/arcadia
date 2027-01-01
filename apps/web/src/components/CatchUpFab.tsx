/**
 * The "Catch me up" button: pinned to the bottom-left corner on every place,
 * the operator's one press to hear what happened. By default it covers every
 * Project: it asks for Clara's recap of all of them in Arcadia's own Project
 * (client/catchUp.ts homeProject). Inside a Project a second button, "Just
 * <Project>", narrows it to that one in one tap. Both the buttons and the
 * recap say which they cover. The recap lands in that conversation and plays
 * in Arcadia's own voice here, where the operator pressed it. When that voice
 * can't be reached, its words show here and the screen says so. While it
 * speaks, or gets the voice ready, a press stops it; the writing itself runs
 * to the end (the recap lands in the conversation either way). After it ends,
 * "Play again" stays on the button for ten minutes.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CATCH_UP_ALL_WORDS, CATCH_UP_WORDS } from "../contract/speech.ts";
import { homeProject, hostVoice, rememberProject, replyWords, unlockedPlayer, unreachableNote } from "../client/catchUp.ts";
import { useTalk } from "../client/talk.tsx";
import { usePlace } from "../client/router.ts";
import { useRead } from "../client/data.tsx";
import { speak, speechAvailable, stopSpeaking } from "../voice/speech.ts";

type Phase = "idle" | "writing" | "voicing" | "playing" | "ready" | "failed";

/** What one press covers: every Project (the default), or the one on screen. */
export type RecapScope = "all" | "project";

const REPLAY_MS = 10 * 60 * 1000;

const WORDS: Record<Phase, string> = {
  idle: "Catch me up",
  writing: "Writing your recap…",
  voicing: "Getting the voice ready…",
  playing: "Stop",
  ready: "Play again",
  failed: "Catch me up"
};

/** What a recap covers, as the button and its notes say it. */
const ALL = "all projects";

/** The App owns the player even in places that hide or move its control. */
export function useCatchUp() {
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const onScreen = place.name === "project" ? place.slug : null;
  useEffect(() => {
    if (onScreen) rememberProject(onScreen);
  }, [onScreen]);
  const projects = portfolio.data?.projects ?? [];
  const home = homeProject(projects);
  const here = onScreen ? { slug: onScreen, title: projects.find((p) => p.slug === onScreen)?.title ?? onScreen } : null;

  const [phase, setPhase] = useState<Phase>("idle");
  const [note, setNote] = useState<string | null>(null);
  /** What the recap being written, played or replayed covers: "all projects" or a Project's title. */
  const [covers, setCovers] = useState<{ scope: RecapScope; slug: string; title: string } | null>(null);
  /** The recap's words, shown here when Arcadia's voice couldn't read them. */
  const [shown, setShown] = useState<string | null>(null);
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
    // Arcadia's voice couldn't be reached: the words are on screen, and the device's own voice reads them.
    if (speechAvailable()) {
      await speak(words);
      setPhase((p) => (p === "playing" ? "ready" : p));
    } else setPhase("ready");
  }, []);

  const stop = useCallback(() => {
    abort.current?.abort();
    player.current?.pause();
    stopSpeaking();
    setPhase(audioUrl.current || spoken.current ? "ready" : "idle");
  }, []);

  /** Undefined scope: the main button, which plays a held recap again, else asks for all projects. */
  const press = useCallback(async (send: ReturnType<typeof useTalk>["send"], scope?: RecapScope) => {
    // The coordinator's turn can't be called back once sent: while it writes, a press does nothing.
    if (phase === "writing") return;
    if (phase === "voicing" || phase === "playing") return stop();
    const target = scope === "project" && here ? { scope, slug: here.slug, title: here.title } : home ? { scope: "all" as const, slug: home, title: ALL } : null;
    setNote(null);
    // Made inside the press, so the phone lets it play when the recap is ready.
    const audio = (player.current ??= unlockedPlayer());
    // The same scope again: the recap just heard, played again.
    if (phase === "ready" && (scope === undefined || (covers && target && covers.scope === target.scope && covers.slug === target.slug))) return play(audio, spoken.current);
    if (!target) {
      setNote("There's no Project to catch up on yet.");
      return setPhase("failed");
    }
    release();
    spoken.current = "";
    setShown(null);
    setCovers(target);
    const controller = new AbortController();
    abort.current = controller;
    setPhase("writing");
    try {
      // Quiet: this button voices the recap itself, so the reply isn't also announced or read by the device.
      const sent = await send(target.slug, target.scope === "all" ? CATCH_UP_ALL_WORDS : CATCH_UP_WORDS, { quiet: true });
      if (controller.signal.aborted) return;
      const words = replyWords(sent ? sent.reply : null);
      if (!sent || !words) throw new Error(sent && sent.storedOnly ? "The coordinator is off on this host, so no recap was written." : "No recap came back. Try again in a moment.");
      spoken.current = words;
      setPhase("voicing");
      let blob: Blob | null = null;
      let why = "";
      try {
        blob = await hostVoice(words, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        why = error instanceof Error ? error.message : String(error);
      }
      if (controller.signal.aborted) return;
      if (blob) audioUrl.current = URL.createObjectURL(blob);
      else {
        // Arcadia's voice is off or failed here: the words show, and the screen says why.
        setShown(words);
        setNote(unreachableNote(speechAvailable(), why));
      }
      await play(audio, words);
    } catch (error) {
      if (controller.signal.aborted) return;
      setNote(error instanceof Error ? error.message : String(error));
      setPhase("failed");
    }
  }, [phase, here, home, covers, play, stop, release]);

  // At rest the button says what a press covers; once pressed, what the recap it is writing or holds covers.
  const atRest = phase === "idle" || phase === "failed";
  const mainCovers = atRest || !covers ? ALL : covers.title;
  // The other scope, one tap away: inside a Project, just that Project; after a recap of one, all of them again.
  const other: { scope: RecapScope; title: string } | null = atRest || phase === "ready" ? (here && !(phase === "ready" && covers?.scope === "project" && covers.slug === here.slug) ? { scope: "project", title: here.title } : phase === "ready" && covers?.scope === "project" ? { scope: "all", title: ALL } : null) : null;

  return { phase, note, covers: mainCovers, other, shown, hide: () => setShown(null), press, stop };
}

export type CatchUp = ReturnType<typeof useCatchUp>;

export function CatchUpFab({ recap: { phase, note, covers, other, shown, hide, press } }: { recap: CatchUp }) {
  const { send } = useTalk();
  const busy = phase === "writing" || phase === "voicing";
  // Each name starts with the words on the button, so a voice user can say what they see (WCAG 2.5.3).
  // The visible words come first: the button's words, then what it covers.
  const label =
    phase === "playing"
      ? `Stop, ${covers}: the recap is playing`
      : phase === "voicing"
        ? `${WORDS[phase]} ${covers}. Press to stop.`
        : phase === "writing"
          ? `${WORDS[phase]} ${covers}.`
          : phase === "ready"
            ? `Play again, ${covers}: the recap just heard`
            : `Catch me up, ${covers}: a recap read aloud in Arcadia's voice`;
  const narrow = other ? (other.scope === "project" ? `Just ${other.title}` : "All projects") : "";
  return (
    <aside className="catchup" aria-label="Catch me up">
      <div className="catchup-row">
        <button type="button" className="catchup-fab" data-phase={phase} onClick={() => void press(send)} aria-label={label} title={label} aria-busy={busy || undefined}>
          <span className="catchup-mark" aria-hidden="true">
            {phase === "playing" ? "■" : busy ? <span className="catchup-spin" /> : "🎧"}
          </span>
          <span className="catchup-words" aria-hidden="true">
            {WORDS[phase]}{" "}
            <span className="catchup-covers">{covers}</span>
          </span>
        </button>
        {other && (
          <button type="button" className="catchup-narrow" onClick={() => void press(send, other.scope)} aria-label={`${narrow}: catch me up on ${other.title} alone, read aloud`} title={`Catch me up on ${other.title} alone`}>
            {narrow}
          </button>
        )}
      </div>
      {/* Always mounted, so a screen reader hears each change of state and each note. */}
      {note && <p className="catchup-note t-small">{note}</p>}
      {shown && (
        <section className="catchup-text" aria-label={`Recap of ${covers}`}>
          <div className="catchup-text-head">
            <strong>Recap of {covers}</strong>
            <button type="button" className="btn btn-quiet" onClick={hide}>Hide</button>
          </div>
          {shown.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
        </section>
      )}
      <span className="sr-only" role="status">
        {note ?? (phase === "writing" || phase === "voicing" ? WORDS[phase] : "")}
      </span>
    </aside>
  );
}
