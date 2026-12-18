/**
 * Listening for one short answer, after Arcadia has asked a question
 * (docs/design/voice-menu/README.md §4.2). Two ways, in this order:
 *
 * 1. The host's ears: record on this device and let the Mac transcribe it
 *    (POST /hear, whisper.cpp). Works on iPhone, where the browser can't
 *    recognise speech, and keeps audio on the operator's own machines.
 * 2. The browser's own recognition, where it has one (Chrome, desktop Safari).
 *
 * The microphone stream is opened once, inside the operator's press, and kept
 * for the session: a phone allows recording only after a tap.
 */
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { HEAR_PATH, type Heard, type HearRequest } from "../contract/speech.ts";
import { listenOnce, recognitionAvailable } from "./speech.ts";

export type EarsKind = "host" | "browser" | "none";

/** Asks the host whether it can transcribe: an empty recording answers 200 when it can, 503 when it can't. */
export async function hostCanHear(base = ""): Promise<boolean> {
  try {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${HEAR_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "audio/wav", audio: "" } satisfies HearRequest) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function pickEars(base = ""): Promise<EarsKind> {
  const host = typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia && (await hostCanHear(base));
  if (host) return "host";
  return recognitionAvailable() ? "browser" : "none";
}

/** Opens the microphone (inside a tap). Null when refused or unavailable. */
export async function openMic(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    return null;
  }
}

export interface ListenOptions {
  /** How long to wait for speech to start. */
  windowMs: number;
  /** The open microphone, for the host's ears. */
  stream: MediaStream | null;
  signal?: AbortSignal;
  base?: string;
}

/** Listens for one answer; resolves to its words, "" when nothing was said. */
export function listenForAnswer(kind: EarsKind, opts: ListenOptions): Promise<string> {
  if (kind === "host" && opts.stream) return recordAndHear(opts);
  if (kind === "browser") return browserHear(opts);
  return Promise.resolve("");
}

function browserHear({ windowMs, signal }: ListenOptions): Promise<string> {
  return new Promise((resolve) => {
    let words = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(words);
    };
    const l = listenOnce({
      onText: (text, final) => {
        words = text;
        if (final) finish();
      },
      onEnd: finish,
      onError: finish
    });
    if (!l) return finish();
    const timer = setTimeout(() => l.stop(), windowMs);
    signal?.addEventListener("abort", () => {
      l.abort();
      words = "";
      finish();
    });
  });
}

/** Speech louder than this (RMS, 0 to 1) counts as the operator talking. */
const VOICE_LEVEL = 0.03;
/** This much quiet after speech ends the answer. */
const TRAILING_QUIET_MS = 900;
/** The longest answer recorded. */
const MAX_ANSWER_MS = 8000;

async function recordAndHear({ windowMs, stream, signal, base = "" }: ListenOptions): Promise<string> {
  const clip = await recordAnswer(stream!, windowMs, signal);
  if (!clip || signal?.aborted) return "";
  const body: HearRequest = { type: clip.type || "audio/mp4", audio: await base64(clip) };
  const res = await fetch(`${base}${OPERATOR_API_PREFIX}${HEAR_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok) {
    const why = ((await res.json().catch(() => null)) as { message?: string } | null)?.message;
    throw new Error(why ?? `the Mac answered ${res.status}`);
  }
  return ((await res.json()) as Heard).words ?? "";
}

/**
 * Records from the open stream until the operator has spoken and gone quiet,
 * or until the window passes with no speech (null). A level meter decides,
 * so a short "one" is sent in about a second.
 */
function recordAnswer(stream: MediaStream, windowMs: number, signal?: AbortSignal): Promise<Blob | null> {
  return new Promise((resolve) => {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const ctx = Ctx ? new Ctx() : null;
    const analyser = ctx?.createAnalyser();
    // iOS may start a context suspended outside a tap; a suspended meter reads only silence.
    void ctx?.resume?.().catch(() => undefined);
    if (ctx && analyser) {
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
    }
    const buf = new Float32Array(analyser?.fftSize ?? 0);
    const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported?.(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    let heardAt = 0;
    let lastVoice = 0;
    const started = performance.now();
    let finished = false;
    const finish = (keep: boolean) => {
      if (finished) return;
      finished = true;
      clearInterval(meter);
      rec.onstop = () => {
        void ctx?.close();
        resolve(keep && chunks.length ? new Blob(chunks, { type: rec.mimeType || type || "audio/mp4" }) : null);
      };
      if (rec.state !== "inactive") rec.stop();
      else rec.onstop(new Event("stop"));
    };
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.start(250);
    const meter = setInterval(() => {
      const now = performance.now();
      if (analyser) {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        if (Math.sqrt(sum / buf.length) > VOICE_LEVEL) {
          lastVoice = now;
          heardAt ||= now;
        }
      } else if (now - started > 3000) {
        // No level meter on this browser: a fixed three seconds.
        heardAt ||= started;
        lastVoice = started + 3000 - TRAILING_QUIET_MS;
      }
      if (!heardAt && now - started > windowMs) finish(false);
      else if (heardAt && (now - lastVoice > TRAILING_QUIET_MS || now - heardAt > MAX_ANSWER_MS)) finish(true);
    }, 100);
    signal?.addEventListener("abort", () => finish(false), { once: true });
  });
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
