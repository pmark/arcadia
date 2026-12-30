/**
 * Arcadia's own voice in the app: the host turns text into speech with its
 * local speech route (`arcadia intelligence narrate`: LiteLLM, then oMLX), and
 * the browser plays the audio where the operator is, phone or desk. Nothing is
 * played on the host. The same route as the arcadia-narrate skill.
 */
import { withNames } from "./personaNames.ts";

/** POST { text } → the spoken audio (audio/mp4, or audio/wav when the host can't convert). 503 when the voice is off. */
export const SPEECH_PATH = "/speech" as const;

/** The most text one request may voice: about eight minutes of listening. */
export const MAX_SPEECH_CHARS = 8000;

/** What the app asks a Project's coordinator when the operator narrows "Catch me up" to that Project (Clara's recap skin). */
export const CATCH_UP_WORDS = "Catch me up";

/** What the app asks when the operator presses "Catch me up": the default, a recap of every Project (server/tldr.ts recapScope). */
export const CATCH_UP_ALL_WORDS = "Catch me up on every project";

/** What the screen says when the host's voice can't be reached: the words stay on screen, and this says why nothing in Arcadia's voice plays. */
export const VOICE_UNREACHABLE = "Arcadia's voice can't be reached on this host right now.";

/** A recap's words as a voice should hear them: no Markdown marks, links as their words, no bare URLs. */
export function speakable(text: string): string {
  return withNames(text)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_`#>]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * POST raw audio (the browser's own recording: audio/mp4 on iPhone, audio/webm
 * in Chrome) → { words }. The host transcribes it with ARCADIA_TRANSCRIBE_CMD
 * (whisper.cpp), the same transcriber as the Telegram front door; audio never
 * leaves the Mac. 503 when no transcriber is set.
 */
export const HEAR_PATH = "/hear" as const;

/** The most audio one request may carry: a few seconds of speech is about 50 KB. */
export const MAX_HEAR_BYTES = 2 * 1024 * 1024;

/**
 * POST body: the recording as base64, in JSON, so it passes the same
 * cross-site guard as every other write (writes must be application/json).
 */
export interface HearRequest {
  /** The recording's content type, e.g. audio/mp4 or audio/webm. */
  type: string;
  audio: string;
}

export interface Heard {
  words: string;
}
