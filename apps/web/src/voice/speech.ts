/**
 * The browser's speech, sound and vibration, behind small wrappers so the
 * rest of the app never touches a vendor API. Every function is safe to call
 * where the platform lacks the feature: it does nothing and says so through
 * its return value.
 *
 * Privacy: recognition uses the browser's Web Speech API. Some browsers send
 * the audio to their vendor's recognition service; the iOS app (stage 4) is
 * where on-device recognition comes in. Arcadia stores only the words that
 * were understood, never audio. Listening is push-to-talk only.
 */
import { withNames } from "../contract/personaNames.ts";

interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResultLike> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  /** On-device recognition, where the browser has it (Chrome's on-device Web Speech). */
  processLocally?: boolean;
}
type LocalState = "available" | "downloadable" | "downloading" | "unavailable";
type RecognitionCtor = (new () => RecognitionLike) & {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<LocalState>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
};

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function recognitionAvailable(): boolean {
  return typeof window !== "undefined" && recognitionCtor() !== null;
}

/**
 * Whether this browser can recognise speech on the device, with no network:
 * "available", "downloadable" (install first), "downloading", "unavailable",
 * or "unknown" where the browser can't say (Safari decides by itself).
 */
export async function localRecognition(lang = typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US"): Promise<LocalState | "unknown"> {
  const Ctor = typeof window === "undefined" ? null : recognitionCtor();
  if (!Ctor?.available) return "unknown";
  try {
    return await Ctor.available({ langs: [lang], processLocally: true });
  } catch {
    return "unknown";
  }
}

/** Downloads the on-device recognition model for the language, where the browser offers it. */
export async function installLocalRecognition(lang = navigator.language || "en-US"): Promise<boolean> {
  const Ctor = recognitionCtor();
  if (!Ctor?.install) return false;
  try {
    return await Ctor.install({ langs: [lang], processLocally: true });
  } catch {
    return false;
  }
}

export interface Listening {
  /** Stops and keeps what was heard (the last results still arrive, then onEnd). */
  stop(): void;
  /** Stops and drops what was heard; onEnd still follows. */
  abort(): void;
}

/**
 * One push-to-talk utterance. `onText` gets interim words, then the final ones once.
 * With `held`, listening lasts while the button is held (pauses don't end it):
 * `onText` gets everything heard so far each time, never as final, and the
 * caller sends the last words when listening ends.
 */
export function listenOnce(handlers: {
  onText: (text: string, final: boolean) => void;
  onEnd: () => void;
  /** `code` is the browser's error name ("no-speech", "not-allowed", …), when it gave one. */
  onError: (message: string, code?: string) => void;
  held?: boolean;
  /** Ask for on-device recognition (only where localRecognition said "available"). */
  local?: boolean;
}): Listening | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  if (handlers.local && "processLocally" in rec) rec.processLocally = true;
  rec.lang = navigator.language || "en-US";
  rec.continuous = !!handlers.held;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalSent = false;
  rec.onresult = (e) => {
    let text = "";
    let final = false;
    for (let i = 0; i < e.results.length; i += 1) {
      text += e.results[i][0].transcript;
      if (e.results[i].isFinal) final = true;
    }
    // Held, the results are phrases in order; some browsers start each with a space, some don't.
    if (handlers.held) handlers.onText(Array.from(e.results, (r) => r[0].transcript.trim()).filter(Boolean).join(" "), false);
    else if (final && !finalSent) {
      finalSent = true;
      handlers.onText(text.trim(), true);
    } else if (!final) handlers.onText(text.trim(), false);
  };
  rec.onerror = (e) => {
    const why: Record<string, string> = {
      "not-allowed": "The microphone is not allowed. Allow it in the browser's site settings.",
      "service-not-allowed": "Speech recognition is not allowed in this browser.",
      "no-speech": "I didn't hear anything.",
      "audio-capture": "No microphone was found.",
      network: "Speech recognition needs a network connection in this browser."
    };
    if (e.error !== "aborted") handlers.onError(why[e.error] ?? `Listening failed: ${e.error}.`, e.error);
  };
  rec.onend = () => handlers.onEnd();
  try {
    rec.start();
  } catch (error) {
    handlers.onError(error instanceof Error ? error.message : String(error));
    return null;
  }
  return { stop: () => rec.stop(), abort: () => rec.abort() };
}

export function speechAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Counts speak() and stopSpeaking() calls, so words still waiting for the voice list can tell they were stopped. */
let spoken = 0;

/** Speaks, replacing anything already being said. Resolves when done, cancelled or unsupported. */
export function speak(text: string, onState?: (speaking: boolean) => void): Promise<void> {
  if (!speechAvailable() || !text) return Promise.resolve();
  const synth = window.speechSynthesis;
  synth.cancel();
  const mine = ++spoken;
  return voicesReady().then(() => new Promise<void>((resolve) => {
    // Stopped, or replaced by newer words, while the voice list loaded: say nothing.
    if (mine !== spoken) {
      onState?.(false);
      return resolve();
    }
    // Said with the operator's agent names (contract/personaNames.ts).
    const u = new SpeechSynthesisUtterance(withNames(text));
    u.lang = navigator.language || "en-US";
    // A voice on the device first: it works offline and answers at once.
    const voice = localVoice(u.lang);
    if (voice) u.voice = voice;
    const done = () => {
      onState?.(false);
      resolve();
    };
    u.onstart = () => onState?.(true);
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
  }));
}

/**
 * The browser's voice list, loaded: Chrome fills it only after a moment and says so with
 * "voiceschanged". Waits for that (half a second at most) so the first reply can still
 * pick a voice on the device.
 */
function voicesReady(): Promise<void> {
  const synth = window.speechSynthesis;
  if (typeof synth.getVoices !== "function" || (synth.getVoices() ?? []).length > 0 || typeof synth.addEventListener !== "function") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      synth.removeEventListener("voiceschanged", done);
      resolve();
    };
    const timer = setTimeout(done, 500);
    synth.addEventListener("voiceschanged", done);
  });
}

/** The best on-device voice for a language: same language and region, then same language. */
export function localVoice(lang: string): SpeechSynthesisVoice | null {
  if (!speechAvailable() || typeof window.speechSynthesis.getVoices !== "function") return null;
  const local = (window.speechSynthesis.getVoices() ?? []).filter((v) => v.localService);
  const base = lang.split("-")[0].toLowerCase();
  return local.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ?? local.find((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base) ?? null;
}

export function stopSpeaking(): void {
  spoken += 1;
  if (speechAvailable()) window.speechSynthesis.cancel();
}

export type Earcon = "heard" | "done" | "refused" | "notice";

/*
 * Earcons: one short sound each, always paired with a visual twin (the
 * caption strip) and, on phones that allow it, a vibration. Frequencies and
 * lengths live here because they are sound, not layout; DESIGN.md's motion
 * tokens don't cover audio.
 */
const TONES: Record<Earcon, [number, number][]> = {
  heard: [[660, 0.06]],
  done: [
    [523, 0.07],
    [784, 0.1]
  ],
  refused: [
    [330, 0.09],
    [262, 0.12]
  ],
  notice: [[880, 0.08]]
};
const BUZZ: Record<Earcon, number[]> = { heard: [10], done: [15, 40, 25], refused: [60, 40, 60], notice: [20] };

let audio: AudioContext | null = null;

export function earcon(kind: Earcon, sound: boolean): void {
  try {
    navigator.vibrate?.(BUZZ[kind]);
  } catch {
    /* no vibration on this device (iOS Safari has none) */
  }
  if (!sound) return;
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    let t = audio.currentTime;
    for (const [freq, len] of TONES[kind]) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + len + 0.02);
      t += len;
    }
  } catch {
    /* audio unavailable: the visual twin still shows */
  }
}
