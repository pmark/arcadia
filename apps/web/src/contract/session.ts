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
 *
 * Pairing (docs/design/two-screen/README.md §3.1 and §7) says which phone is
 * the remote of which big screen. It is routing, not access control: a pair
 * id is not a credential and grants nothing.
 *
 *   POST   /api/v1/pair/offer    { device, name }          → PairOffer      (the big screen asks for a code)
 *   POST   /api/v1/pair/accept   { code, device, name }    → { pair }       (the phone enters it; single use)
 *   POST   /api/v1/pair/restore  { pair }                  → { pair }       (a remembered pair after a host restart)
 *   GET    /api/v1/pair                                    → { pairs }
 *   DELETE /api/v1/pair/:id      { device }                → { pairs }      (Forget, from either side)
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
  /**
   * follow: true asks the other devices to go there too ("Show on the big screen").
   * held: true says the view is on the phone and its big screen holds (docs/design/two-screen/README.md §3.2, §4.4):
   * sent with follow by either side of a pair it is "Bring to phone"; without follow it is the held stage's own state.
   */
  | { kind: "focus"; device: string; role: SessionRole; focus: Focus; follow: boolean; held?: boolean }
  /**
   * What a device heard or said aloud, so every screen can caption it.
   * speak: true, only on a "said" line from a paired phone, asks its big screen to read the line aloud:
   * the operator chose to hear replies there (docs/design/two-screen/README.md §3.3 Sound).
   */
  | { kind: "caption"; device: string; role: SessionRole; who: "heard" | "said"; text: string; speak?: boolean }
  /** This device just changed something through the operator API; the others re-read now instead of at their next poll. */
  | { kind: "changed"; device: string; role: SessionRole };

export type SessionEvent = (
  | SessionInput
  | { kind: "presence"; devices: Device[] }
  /** Published by the host only, when a code is accepted or a remembered pair comes back. */
  | { kind: "paired"; pair: Pair }
  /** Published by the host only; `by` is the device that chose Forget. */
  | { kind: "unpaired"; pair: Pair; by: string }
) & { seq: number; at: string };

export const PAIR_PATH = "/pair" as const;
export const PAIR_OFFER_PATH = "/pair/offer" as const;
export const PAIR_ACCEPT_PATH = "/pair/accept" as const;
export const PAIR_RESTORE_PATH = "/pair/restore" as const;
/** A code lasts two minutes and works once. */
export const PAIR_CODE_TTL_MS = 120_000;
/** Wrong codes allowed while an offer is open; the fifth voids every open code. */
export const PAIR_MAX_TRIES = 5;

export interface PairSide {
  device: string;
  /** The name the operator sees, e.g. "iPhone" or "Mac". */
  name: string;
}

/** One phone (remote) paired to one big screen (stage). */
export interface Pair {
  id: string;
  stage: PairSide;
  remote: PairSide;
  since: string;
}

export interface PairOffer {
  /** Four digits. */
  code: string;
  /** The tailnet link that opens the phone's entry with the code filled in. The host refuses an offer without one. */
  url: string;
  expiresAt: string;
}

export interface PairList {
  pairs: Pair[];
}

const NAME = /^[\p{L}\p{N} ._'()-]{1,40}$/u;

function side(v: unknown): PairSide | null {
  const b = v as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || typeof b.device !== "string" || !ID.test(b.device)) return null;
  if (typeof b.name !== "string" || !NAME.test(b.name)) return null;
  return { device: b.device, name: b.name };
}

/** `{ device, name }` for an offer. */
export function checkPairOffer(body: unknown): PairSide | string {
  return side(body) ?? "device and name are required";
}

/** `{ code, device, name }` for an accept. */
export function checkPairAccept(body: unknown): (PairSide & { code: string }) | string {
  const s = side(body);
  if (!s) return "device and name are required";
  const code = (body as Record<string, unknown>).code;
  if (typeof code !== "string" || !/^\d{4}$/.test(code)) return "code must be four digits";
  return { ...s, code };
}

/** `{ pair }` for a restore. */
export function checkPairRestore(body: unknown): Omit<Pair, "since"> | string {
  const p = (body as Record<string, unknown> | null)?.pair as Record<string, unknown> | undefined;
  if (!p || typeof p !== "object" || typeof p.id !== "string" || !ID.test(p.id)) return "pair is invalid";
  const stage = side(p.stage);
  const remote = side(p.remote);
  if (!stage || !remote || stage.device === remote.device) return "pair is invalid";
  return { id: p.id, stage, remote };
}

/** `{ device }` for a Forget: the side that chose it. */
export function checkPairForget(body: unknown): string | { device: string } {
  const d = (body as Record<string, unknown> | null)?.device;
  return typeof d === "string" && ID.test(d) ? { device: d } : "device is required";
}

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
    const focus = { hash: f.hash, cardId: f.cardId, label: f.label };
    return { kind: "focus", device: b.device, role: b.role, focus, follow: b.follow === true, ...(b.held === true ? { held: true } : {}) };
  }
  if (b.kind === "caption") {
    if (b.who !== "heard" && b.who !== "said") return "who must be heard or said";
    if (typeof b.text !== "string" || !b.text.trim() || b.text.length > 1000) return "text is invalid";
    return { kind: "caption", device: b.device, role: b.role, who: b.who, text: b.text, ...(b.speak === true && b.who === "said" ? { speak: true } : {}) };
  }
  if (b.kind === "changed") return { kind: "changed", device: b.device, role: b.role };
  return "kind must be focus, caption or changed";
}
