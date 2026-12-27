/**
 * The rover world as plain facts (docs/design/zen/rover-world.md, "The list"):
 * for each thing the scene draws, what it is called, how it looks out there
 * and what the record says. Pure, and read from the same `World` as the
 * drawing, so the list can't leave out something the scene shows.
 */
import { sinceClock } from "../design/digest.ts";
import type { Rover, RoverState } from "./world.ts";

export type FactKey = "goal" | "agents" | "plans" | "merge" | "steps" | "reached" | "released" | "last";

/** Every fact the scene draws about a project beside what it is doing now, in the order the list gives them. */
export const FACTS: readonly { key: FactKey; name: string; /** What it looks like in the scene. */ scene: string }[] = [
  { key: "goal", name: "Goal", scene: "The trail: one lamp for each step" },
  { key: "agents", name: "Agents", scene: "Small robots" },
  { key: "plans", name: "Plans", scene: "Cranes, foundations and white flags" },
  { key: "merge", name: "Finished changes", scene: "Rockets" },
  { key: "steps", name: "Steps ever finished", scene: "The size of the base" },
  { key: "reached", name: "Goals reached", scene: "Stone monuments" },
  { key: "released", name: "Releases in five weeks", scene: "Satellites" },
  { key: "last", name: "Last finished", scene: "Not drawn" }
];

/** What the record says, one line each; none when there is nothing, and then nothing is drawn. */
export function factOf(rover: Rover, key: FactKey, now: Date, timeZone?: string): string[] {
  const { goal, total, done, bots, plans, upNext, pad, built, reached, released, lastDoneAt } = rover;
  const lines = (...words: (string | false | null)[]) => words.filter((word): word is string => !!word);
  switch (key) {
    case "goal":
      return lines(goal, total > 0 && `${done} of ${total} steps`);
    case "agents":
      return lines(bots > 0 && `${bots} working`);
    case "plans":
      return lines(plans.running > 0 && `${plans.running} running`, plans.next > 0 && `${plans.next} up next`, plans.drafts > 0 && `${plans.drafts} not started`, upNext && `Next: ${upNext}`);
    case "merge":
      return lines(pad.ready.length > 0 && `${pad.ready.length} ready to merge`, pad.landed.length > 0 && `${pad.landed.length} merged since you last looked`);
    case "steps":
      return lines(built > 0 && String(built));
    case "reached":
      return reached ? lines(String(reached.count), reached.title && `Latest: ${reached.title}`) : [];
    case "released":
      return released ? [String(released.count), `Latest: ${released.version}`] : [];
    case "last":
      return lines(lastDoneAt && sinceClock(lastDoneAt, now, timeZone));
  }
}

const LOOKS: Record<RoverState, string> = {
  crevasse: "Rover in a crevasse",
  hill: "Rover slipping on a steep hill",
  broken: "Rover smoking, a wheel off",
  drive: "Rover on its trail",
  short: "Rover waiting, a robot in a bubble",
  still: "Rover standing still",
  parked: "Rover with its panels folded",
  arrived: "Rover at its goal",
  storm: "A dust storm over it"
};

/** How the project looks out there right now. */
export function looksLike(rover: Rover): string {
  return [LOOKS[rover.state], rover.you && (rover.later ? "a small gold lantern" : "a gold beam"), rover.tied.length > 0 && "a gold road"].filter(Boolean).join(", ");
}

export const SKY = { clear: "Clear", dust: "Dusty", storm: "Dust storm" } as const;
