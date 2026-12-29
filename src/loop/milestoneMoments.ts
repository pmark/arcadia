/**
 * Milestone moments (REQ-11, docs/design/zen/room-display.md "Milestone
 * moments"): the host's single, durable say over which one screen may play a
 * verified win's short celebration. The recap never depends on it: every win
 * stays in the quiet recap whether or not anything moves.
 *
 * - A claim is keyed by the win's event identity (project, milestone,
 *   achievement revision; visionCheckpoint.ts). It is written before the host
 *   answers "granted", so a screen animates only after the claim is durable.
 * - One claim per win, ever. Asking again, from the same screen after a
 *   reload or from another after the first disconnects, is refused: a claim
 *   never transfers and never replays.
 * - The opportunity opens at the verified achievement and closes 30 seconds
 *   later. Anything uncertain (an unknown win, a time that does not parse, a
 *   future time, a store that cannot be read or written) leaves the recap only.
 * - Wins within 10 minutes of a claimed win share its one animation.
 * - The visible paired big screen goes first: while one is connected, another
 *   screen waits a short grace before it may claim. Presence alone is never a
 *   claim; only this ledger is.
 */
import { existsSync, readFileSync } from "node:fs";
import { withFileLock, writeJsonAtomic } from "./store.js";

/** The opportunity: from the verified achievement until 30 seconds after it. */
export const MOMENT_WINDOW_MS = 30_000;
/** Wins this close together share one animation (and one recap group). */
export const MOMENT_GROUP_MS = 10 * 60_000;
/** While a paired big screen is connected, other screens wait this long after the win before they may claim. */
export const MOMENT_PREFERRED_GRACE_MS = 5_000;

/** A durable recap event: one per verified win (visionCheckpoint.ts milestone events). */
export interface MomentWin {
  id: string;
  project: string;
  milestone: string;
  at: string;
}

export interface MomentClaim {
  win: string;
  device: string;
  at: string;
}

export interface MomentLedger {
  claims: MomentClaim[];
}

/** What a screen sends. It asks only while it could play: visible, not private, motion allowed, nothing focused. */
export interface MomentClaimRequest {
  project: string;
  win: string;
  device: string;
  /** The screen says it is visible and eligible now. The host refuses a claim from one that is not. */
  eligible: boolean;
}

/** What only the host knows, from pairing and presence (apps/web/server/session.ts). */
export interface MomentClaimContext {
  /** This device is the big screen of a pair. */
  preferred: boolean;
  /** Another device, the big screen of a pair, is connected now. Presence proves no claim; it only asks others to wait. */
  preferredPresent: boolean;
}

export type MomentRefusal = "unknown" | "claimed" | "grouped" | "expired" | "uncertain" | "ineligible" | "storage" | "unavailable";

export type MomentClaimAnswer =
  /** Durable: play now. `remainingMs` is the host's time left in the window, so the screen needs no shared clock. */
  | { status: "granted"; win: string; remainingMs: number }
  /** The paired big screen goes first; ask again after this long. */
  | { status: "wait"; win: string; retryInMs: number }
  | { status: "recap-only"; win: string; reason: MomentRefusal };

/** Pure: the answer to one claim, and the ledger to keep when it is granted. */
export function decideMomentClaim(
  ledger: MomentLedger, wins: readonly MomentWin[], request: MomentClaimRequest, context: MomentClaimContext, now: number
): { answer: MomentClaimAnswer; ledger?: MomentLedger } {
  const recap = (reason: MomentRefusal) => ({ answer: { status: "recap-only" as const, win: request.win, reason } });
  const win = wins.find((w) => w.id === request.win && w.project === request.project);
  if (!win) return recap("unknown");
  if (ledger.claims.some((c) => c.win === win.id)) return recap("claimed");
  const at = Date.parse(win.at);
  if (!Number.isFinite(at) || !Number.isFinite(now) || now < at) return recap("uncertain");
  if (now >= at + MOMENT_WINDOW_MS) return recap("expired");
  if (!request.eligible) return recap("ineligible");
  const claimedAt = new Map(wins.map((w) => [w.id, Date.parse(w.at)]));
  if (ledger.claims.some((c) => {
    const other = claimedAt.get(c.win);
    // A claimed win the host no longer knows still holds its group, judged by when it was claimed.
    return Math.abs((other ?? Date.parse(c.at)) - at) < MOMENT_GROUP_MS;
  })) return recap("grouped");
  if (!context.preferred && context.preferredPresent && now < at + MOMENT_PREFERRED_GRACE_MS) {
    return { answer: { status: "wait", win: win.id, retryInMs: at + MOMENT_PREFERRED_GRACE_MS - now } };
  }
  return {
    answer: { status: "granted", win: win.id, remainingMs: at + MOMENT_WINDOW_MS - now },
    ledger: { claims: [...ledger.claims, { win: win.id, device: request.device, at: new Date(now).toISOString() }] }
  };
}

function readLedger(file: string): MomentLedger {
  if (!existsSync(file)) return { claims: [] };
  const value = JSON.parse(readFileSync(file, "utf8")) as MomentLedger;
  if (!value || !Array.isArray(value.claims)) throw new Error("moment ledger is unreadable");
  return value;
}

/**
 * The durable ledger: one file, one lock, so racing screens (two woken
 * together, two tabs) get exactly one grant. A store that cannot be read or
 * written refuses every claim: the recap still holds the win.
 */
export class MomentClaims {
  constructor(private readonly file: string, private readonly now: () => Date = () => new Date()) {}

  claim(wins: readonly MomentWin[], request: MomentClaimRequest, context: MomentClaimContext): MomentClaimAnswer {
    try {
      return withFileLock(this.file, () => {
        const { answer, ledger } = decideMomentClaim(readLedger(this.file), wins, request, context, this.now().getTime());
        // Durable before the answer: a grant whose claim was not written is never sent.
        if (ledger) writeJsonAtomic(this.file, ledger, 0o600);
        return answer;
      });
    } catch {
      return { status: "recap-only", win: request.win, reason: "storage" };
    }
  }
}

/** Checks untrusted input. Returns the clean request or a reason. */
export function checkMomentClaim(body: unknown): MomentClaimRequest | string {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return "body must be an object";
  if (typeof b.project !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(b.project)) return "project is invalid";
  if (typeof b.win !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(b.win)) return "win is invalid";
  if (typeof b.device !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(b.device)) return "device is invalid";
  if (typeof b.eligible !== "boolean") return "eligible must be true or false";
  return { project: b.project, win: b.win, device: b.device, eligible: b.eligible };
}
