/**
 * Reading a coding agent's "you're out of usage" message: whether a finished
 * run ended on one, and when the allowance comes back. Both CLIs print the
 * reset in the host's own time ("resets Dec 17 at 8pm (America/Los_Angeles)",
 * "try again at Dec 19th, 2026 11:21 AM", "try again at 3:45 PM").
 */

/** How long an agent rests when its message names no readable reset. */
export const UNKNOWN_RESET_MINUTES = 60;

const LIMIT = /(?:hit|reached) your (?:[\w-]+ ){0,4}limit|out of (?:extra usage|usage credits)|usage limit (?:has been )?reached/i;
const RESET = /(?:resets?|try again)\s+(?:at\s+|on\s+)?(?:([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?:,|\s+at)?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function saysUsageLimit(text: string): boolean {
  return LIMIT.test(text);
}

/** When the message says usage comes back: never in the past, and an hour from now when it doesn't say. */
export function usageResetAt(text: string, now: Date): Date {
  const unknown = new Date(now.getTime() + UNKNOWN_RESET_MINUTES * 60_000);
  const match = RESET.exec(text);
  if (!match) return unknown;
  const [, month, day, year, hour, minute, half] = match;
  const at = new Date(now);
  at.setHours((Number(hour) % 12) + (half.toLowerCase() === "pm" ? 12 : 0), Number(minute ?? 0), 0, 0);
  if (month && day) {
    const index = MONTHS.indexOf(month.toLowerCase());
    if (index === -1) return unknown;
    at.setFullYear(year ? Number(year) : now.getFullYear(), index, Number(day));
    // "Jan 2" read in late December is next year's.
    if (!year && now.getTime() - at.getTime() > 180 * 86_400_000) at.setFullYear(at.getFullYear() + 1);
  } else if (now.getTime() - at.getTime() > 10 * 60_000) {
    // A time of day already well past is tomorrow's.
    at.setDate(at.getDate() + 1);
  }
  const soonest = now.getTime() + 5 * 60_000;
  return at.getTime() > soonest ? at : new Date(soonest);
}
