/**
 * The shared session (docs/design/UX-VISION.md §7 and §8): one ordered,
 * resumable stream that every device of the operator's subscribes to, so the
 * big screen (stage) and the phone (remote) agree on what "this" is.
 *
 * It carries only ephemeral presence, focus and captions. It stores nothing,
 * and nothing on it is a record or grants anything: answering a Card still
 * goes through the operator API's own verbs.
 *
 *   GET  /api/v1/session                         { live }
 *   GET  /api/v1/session/stream?device=&role=    server-sent events; resumes from Last-Event-ID
 *   POST /api/v1/session/events                  publish one SessionInput, answers the stored SessionEvent
 */

export const SESSION_STATUS_PATH = "/session" as const;
export const SESSION_STREAM_PATH = "/session/stream" as const;
export const SESSION_EVENTS_PATH = "/session/events" as const;

export type SessionRole = "stage" | "remote";

export interface Device {
  id: string;
  role: SessionRole;
  since: string;
}

/** What a device is showing or pointing at. `hash` is an app route such as `#/p/ppn`. */
export interface Focus {
  hash: string;
  cardId: string | null;
  /** One plain sentence naming the place, e.g. "Private Practice Now, map". */
  label: string;
}

export type SessionInput =
  /** follow: true asks the other devices to go there too ("Show on the big screen"). */
  | { kind: "focus"; device: string; role: SessionRole; focus: Focus; follow: boolean }
  /** What a device heard or said aloud, so every screen can caption it. */
  | { kind: "caption"; device: string; role: SessionRole; who: "heard" | "said"; text: string }
  /** This device just changed something through the operator API; the others re-read now instead of at their next poll. */
  | { kind: "changed"; device: string; role: SessionRole };

export type SessionEvent = (SessionInput | { kind: "presence"; devices: Device[] }) & { seq: number; at: string };

export interface SessionStatus {
  live: boolean;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Validates untrusted input. Returns the clean value or a reason. */
export function checkSessionInput(body: unknown): SessionInput | string {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return "body must be an object";
  if (typeof b.device !== "string" || !ID.test(b.device)) return "device is invalid";
  if (b.role !== "stage" && b.role !== "remote") return "role must be stage or remote";
  if (b.kind === "focus") {
    const f = b.focus as Record<string, unknown> | null;
    if (!f || typeof f !== "object") return "focus is required";
    if (typeof f.hash !== "string" || !f.hash.startsWith("#/") || f.hash.length > 300) return "focus.hash must be an app route";
    if (f.cardId !== null && (typeof f.cardId !== "string" || f.cardId.length > 128)) return "focus.cardId is invalid";
    if (typeof f.label !== "string" || f.label.length > 200) return "focus.label is invalid";
    return { kind: "focus", device: b.device, role: b.role, focus: { hash: f.hash, cardId: f.cardId, label: f.label }, follow: b.follow === true };
  }
  if (b.kind === "caption") {
    if (b.who !== "heard" && b.who !== "said") return "who must be heard or said";
    if (typeof b.text !== "string" || !b.text.trim() || b.text.length > 1000) return "text is invalid";
    return { kind: "caption", device: b.device, role: b.role, who: b.who, text: b.text };
  }
  if (b.kind === "changed") return { kind: "changed", device: b.device, role: b.role };
  return "kind must be focus, caption or changed";
}
