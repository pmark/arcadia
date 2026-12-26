/**
 * Quiet nights: from 10 PM to 7 AM on this computer's own clock, pings that
 * can wait are held, and the first check after 7 AM sends what gathered.
 * On by default; the portfolio's Settings (Ping at most) or `arcadia loop
 * notify nights off` turns it off.
 *
 * Nothing is stored for a held ping: it simply isn't taken yet. Cards stay
 * unbatched, returns stay unclaimed and the merge ladder isn't climbed, so a
 * question answered or a pull request merged overnight never pings at all.
 * A setup that is broken (a fix-it card) stops all work, so it still pings.
 */
import type { LoopConfig } from "./store.js";

export const QUIET_FROM_HOUR = 22;
export const QUIET_TO_HOUR = 7;

export function quietNow(config: Pick<LoopConfig, "quietNights">, now: Date): boolean {
  if (config.quietNights === false) return false;
  const hour = now.getHours();
  return hour >= QUIET_FROM_HOUR || hour < QUIET_TO_HOUR;
}
