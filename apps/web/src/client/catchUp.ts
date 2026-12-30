/**
 * "Catch me up": one press asks for Clara's recap (the arcadia-recap skill;
 * server/tldr.ts RECAP_BRIEF) of every Project, or, from inside a Project,
 * of that one. It lands in a conversation as any reply, then the host speaks
 * it in Arcadia's own voice (contract/speech.ts) and it plays here, on the
 * phone or the desk the operator pressed it on, never on the host. When the
 * host's voice can't be reached, the words show on screen, the screen says
 * so, and the device's voice reads them where it can.
 */
import { OPERATOR_API_PREFIX, OperatorError, type ConversationMessage } from "../contract/operator.ts";
import { SPEECH_PATH, VOICE_UNREACHABLE, speakable } from "../contract/speech.ts";

const LAST_PROJECT = "arcadia.catchUp.project";

/** The Project a press catches up on: the one on screen, else the last one visited, else Arcadia's own, else the first. */
export function catchUpProject(onScreen: string | null, projects: { slug: string }[], selfSlug = "arcadia"): string | null {
  if (onScreen) return onScreen;
  let last: string | null = null;
  try {
    last = window.localStorage.getItem(LAST_PROJECT);
  } catch {
    last = null;
  }
  if (last && projects.some((p) => p.slug === last)) return last;
  return projects.find((p) => p.slug === selfSlug)?.slug ?? projects[0]?.slug ?? null;
}

/** Where a recap of every Project is asked and kept: Arcadia's own Project, else the first. */
export function homeProject(projects: { slug: string }[], selfSlug = "arcadia"): string | null {
  return projects.find((p) => p.slug === selfSlug)?.slug ?? projects[0]?.slug ?? null;
}

/** Remembers the Project on screen, so a press elsewhere catches up on it. */
export function rememberProject(slug: string): void {
  try {
    window.localStorage.setItem(LAST_PROJECT, slug);
  } catch {
    // Private browsing: the press falls back to Arcadia's own Project.
  }
}

/** A reply's words, as a voice should hear them. */
export function replyWords(m: ConversationMessage | null | undefined): string {
  if (!m) return "";
  return speakable(m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n"));
}

/** Asks the host to speak the words in Arcadia's own voice; resolves to an audio blob, or null when the host's voice is off. */
export async function hostVoice(text: string, signal?: AbortSignal, base = ""): Promise<Blob | null> {
  const res = await fetch(`${base}${OPERATOR_API_PREFIX}${SPEECH_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    signal
  });
  // 503 (or an older host's 404): the voice is off here. Anything else is a voice that failed, and says why.
  if (res.status === 503 || res.status === 404) return null;
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    throw new OperatorError("unavailable", json.message ?? res.statusText);
  }
  return res.blob();
}

/**
 * A player made inside the press itself, so a phone lets it play later:
 * iOS only plays audio started by a tap, and the recap takes a minute to
 * write and voice. Playing nothing on the press unlocks the element.
 */
export function unlockedPlayer(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  const audio = new Audio();
  audio.preload = "auto";
  // A tiny silent WAV: playing it inside the tap is what unlocks the element.
  audio.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  void audio.play().catch(() => undefined);
  // The device's own voice is the fallback; iOS lets a page speak later only if it spoke inside a tap.
  try {
    if ("speechSynthesis" in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
  } catch {
    // No speech here: the recap is still in the conversation.
  }
  return audio;
}

/** Why Arcadia's voice didn't play, as the screen says it: the words are on screen either way. */
export function unreachableNote(deviceReads: boolean, why = ""): string {
  return `${VOICE_UNREACHABLE}${why ? ` (${why})` : ""} The words are on screen${deviceReads ? ", and this device is reading them" : ""}.`;
}
