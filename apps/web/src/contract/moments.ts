/**
 * Milestone moments (REQ-11; src/loop/milestoneMoments.ts and
 * docs/design/zen/room-display.md "Milestone moments"). A screen that could
 * play a win's short celebration asks the host for the one durable claim
 * first. The host adds what only it knows (pairing and presence) and answers
 * granted, wait or recap-only. Nothing here is a record or grants authority.
 *
 *   POST /api/v1/moments/claim  { project, win, device, eligible }  → MomentClaimAnswer
 */
export type { MomentClaimAnswer, MomentClaimContext, MomentClaimRequest } from "../../../../src/loop/milestoneMoments.ts";

export const MOMENT_CLAIM_PATH = "/moments/claim" as const;
