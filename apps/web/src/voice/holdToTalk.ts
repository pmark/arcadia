/**
 * Push-to-talk for a message to the coordinator (docs/design/UX-VISION.md §5:
 * "a held button ... starts listening"). Hold the Talk button, speak, let go:
 * the words heard are sent as the message. The mic is open only while the
 * button is held, never otherwise.
 *
 * A press too short to be a hold (a tap, a keyboard press, VoiceOver's double
 * tap, a switch) latches instead: listening goes on until the next press,
 * which sends. So every way of pressing a button can talk, not only a finger
 * that can hold.
 *
 * The controller is plain TypeScript so its rules are tested without a
 * browser; `useHoldToTalk` binds it to React and the Web Speech API.
 */
import { useEffect, useRef, useState } from "react";
import { listenOnce, recognitionAvailable, stopSpeaking, type Listening } from "./speech.ts";

/** A press shorter than this, with nothing heard yet, is a tap: it latches. */
export const TAP_MS = 350;

export type TalkState = "idle" | "held" | "latched" | "sending";

export interface HoldToTalkDeps {
  listen: (h: { onText: (text: string, final: boolean) => void; onEnd: () => void; onError: (message: string) => void; held: true }) => Listening | null;
  now: () => number;
  /** Words heard, said or shown as they come. */
  onHeard: (text: string) => void;
  onState: (state: TalkState) => void;
  /** The words to send, once, when the hold ends. */
  onWords: (text: string) => void;
  /** Something to tell the operator: nothing heard, the mic refused. */
  onProblem: (message: string) => void;
  /** Words heard before the mic failed: kept for the operator to send by hand, never sent on their own. */
  onKept: (text: string) => void;
}

export class HoldToTalk {
  private handle: Listening | null = null;
  private text = "";
  private pressed = false;
  private latched = false;
  private ended = true;
  private failed = false;
  private dropped = false;
  private pressedAt = 0;
  /** The press that finished a latched turn: its release does nothing. */
  private swallow = false;

  constructor(private readonly deps: HoldToTalkDeps) {}

  /** Button down (pointer, Space or Enter). */
  press(): void {
    if (this.latched) {
      this.swallow = true;
      this.finish();
      return;
    }
    if (this.pressed || this.handle) return;
    // The operator is talking: whatever Arcadia was saying stops.
    stopSpeaking();
    this.text = "";
    this.failed = false;
    this.dropped = false;
    this.ended = false;
    const handle = this.deps.listen({
      held: true,
      onText: (t) => {
        this.text = t;
        this.deps.onHeard(t);
      },
      onError: (message) => {
        this.failed = true;
        this.deps.onProblem(message);
      },
      onEnd: () => {
        this.ended = true;
        this.handle = null;
        // Still held: the words wait for the release. Latched, the mic has closed by itself,
        // so what was heard goes now rather than the button saying it still listens.
        if (this.failed || !this.pressed) this.deliver();
      }
    });
    if (!handle) {
      this.ended = true;
      this.deps.onProblem("Voice input isn't available in this browser. Type your message instead.");
      return;
    }
    this.handle = handle;
    this.pressed = true;
    this.pressedAt = this.deps.now();
    this.deps.onState("held");
  }

  /** Button up. */
  release(): void {
    if (this.swallow) {
      this.swallow = false;
      return;
    }
    if (!this.pressed) return;
    this.pressed = false;
    if (this.deps.now() - this.pressedAt < TAP_MS && !this.text && !this.ended) {
      this.latched = true;
      this.deps.onState("latched");
      return;
    }
    this.finish();
  }

  /** The held press lost its key-up or pointer (focus moved, capture lost): drop it. A latched turn waits on. */
  lost(): void {
    if (this.pressed) this.cancel();
  }

  /** The press was taken away (a scroll, the page hidden): nothing is sent. */
  cancel(): void {
    if (!this.pressed && !this.latched) return;
    this.dropped = true;
    this.pressed = false;
    this.latched = false;
    this.swallow = false;
    if (this.handle) this.handle.abort();
    else this.deliver();
  }

  private finish(): void {
    this.pressed = false;
    this.latched = false;
    if (this.handle) {
      this.deps.onState("sending");
      this.handle.stop();
    } else this.deliver();
  }

  private deliver(): void {
    const words = this.text.trim();
    this.text = "";
    this.pressed = false;
    this.latched = false;
    this.deps.onState("idle");
    if (this.dropped) return;
    if (this.failed) {
      if (words) this.deps.onKept(words);
      return;
    }
    if (words) this.deps.onWords(words);
    else this.deps.onProblem("I didn't hear anything, so nothing was sent.");
  }
}

/** The Talk button's state and handlers; null where the browser can't listen. */
export function useHoldToTalk(onWords: (text: string) => void, onProblem: (message: string) => void, onKept: (text: string) => void = () => {}) {
  const [state, setState] = useState<TalkState>("idle");
  const [heard, setHeard] = useState("");
  const words = useRef(onWords);
  words.current = onWords;
  const problem = useRef(onProblem);
  problem.current = onProblem;
  const kept = useRef(onKept);
  kept.current = onKept;
  const ctl = useRef<HoldToTalk | null>(null);
  ctl.current ??= new HoldToTalk({
    listen: listenOnce,
    now: () => performance.now(),
    onHeard: setHeard,
    onState: (s) => {
      setState(s);
      if (s === "idle") setHeard("");
    },
    onWords: (t) => words.current(t),
    onProblem: (m) => problem.current(m),
    onKept: (t) => kept.current(t)
  });
  useEffect(() => {
    // The mic never stays open behind the operator's back: a hidden page ends the turn,
    // and a window losing focus drops a held press whose release it will never see.
    const hidden = () => document.hidden && ctl.current?.cancel();
    const blur = () => ctl.current?.lost();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("blur", blur);
      ctl.current?.cancel();
    };
  }, []);
  if (!recognitionAvailable()) return null;
  return { state, heard, controller: ctl.current };
}
