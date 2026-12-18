/**
 * Arcadia's own voice in the app: the host turns text into speech with its
 * local speech route (`arcadia intelligence narrate`: LiteLLM, then oMLX), and
 * the browser plays the audio where the operator is, phone or desk. Nothing is
 * played on the host. The same route as the arcadia-narrate skill.
 */

/** POST { text } → the spoken audio (audio/mp4, or audio/wav when the host can't convert). 503 when the voice is off. */
export const SPEECH_PATH = "/speech" as const;

/** The most text one request may voice: about eight minutes of listening. */
export const MAX_SPEECH_CHARS = 8000;

/** What the app asks the coordinator when the operator presses "Catch me up" (Clara's recap skin). */
export const CATCH_UP_WORDS = "Catch me up";

/** A recap's words as a voice should hear them: no Markdown marks, links as their words, no bare URLs. */
export function speakable(text: string): string {
  return text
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
