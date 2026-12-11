/**
 * Parking switch for the old unattended-production machinery.
 *
 * Arcadia is moving to the simplified loop (docs/loop.md, src/loop). The
 * heavier machinery that kept unattended nights alive (host-load yielding,
 * coordinator generation handoffs, timer-driven night supervision) is not
 * deleted: it is parked. A parked part stops running from the host timer's
 * main path, and its code, commands and tests stay as they are, so it can be
 * unparked by removing one word from an environment variable.
 *
 * Nothing is parked by default. With `ARCADIA_PARK` unset the host timer runs
 * exactly as before, so merging this changes nothing for a live crew.
 *
 *   ARCADIA_PARK=host-yield,generation-handoff   park those two parts
 *   ARCADIA_PARK=all                             park every part listed here
 *
 * An unknown word is refused loudly rather than ignored, so a typo never
 * leaves a part running that the operator meant to park.
 */

export const PARKABLE_PARTS = {
  "host-yield": {
    title: "Host yield (pausing the operator's Codex work for a production run)",
    whenParked: "`arcadia host-yield pause` and `renew` refuse. The host timer still reverts any lease that exists, so Codex is never left paused."
  },
  "generation-handoff": {
    title: "Coordinator generation handoffs (context budget, forced relay launch, predecessor stop)",
    whenParked: "The host timer skips the coordinator context-budget check, the forced relay launch and the predecessor stop."
  },
  "night-supervision": {
    title: "Timer-driven night supervision (momentum alarm, acceptance watchdog, overnight report)",
    whenParked: "The host timer skips the momentum alarm, the acceptance watchdog and the morning overnight report and night-silence page."
  }
} as const;

export type ParkablePart = keyof typeof PARKABLE_PARTS;

const PART_NAMES = Object.keys(PARKABLE_PARTS) as ParkablePart[];

/** The parts parked by `ARCADIA_PARK`. Throws on an unknown word. */
export function parkedParts(env: NodeJS.ProcessEnv = process.env): ReadonlySet<ParkablePart> {
  const raw = env["ARCADIA_PARK"]?.trim() ?? "";
  if (raw === "") return new Set();
  const words = raw.split(",").map((word) => word.trim().toLowerCase()).filter((word) => word !== "");
  if (words.includes("all")) return new Set(PART_NAMES);
  const unknown = words.filter((word) => !(PART_NAMES as string[]).includes(word));
  if (unknown.length > 0) {
    throw new Error(`ARCADIA_PARK names unknown part(s): ${unknown.join(", ")}. Known parts: ${PART_NAMES.join(", ")}, or all.`);
  }
  return new Set(words as ParkablePart[]);
}

export function isParked(part: ParkablePart, env: NodeJS.ProcessEnv = process.env): boolean {
  return parkedParts(env).has(part);
}
