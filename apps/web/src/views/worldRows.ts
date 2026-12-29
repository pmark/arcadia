/**
 * The rover world as plain facts (docs/design/zen/rover-world.md, "The list"):
 * for each thing the scene draws, what it is called, how it looks out there
 * and what the record says. Pure, and read from the same `World` as the
 * drawing, so the list can't leave out something the scene shows.
 */
import { sinceClock } from "../design/digest.ts";
import type { Rocket, Rover, RoverState, Stage } from "./world.ts";

export type FactKey = "goal" | "size" | "agents" | "plans" | "merge" | "steps" | "reached" | "released" | "last";

/** Every fact the scene draws about a project beside what it is doing now, in the order the list gives them. */
export const FACTS: readonly { key: FactKey; name: string; /** What it looks like in the scene. */ scene: string }[] = [
  { key: "goal", name: "Goal", scene: "The trail: one lamp for each step" },
  { key: "size", name: "How developed", scene: "The base: a building for each part, taller for a bigger one" },
  { key: "agents", name: "Agents", scene: "Small robots" },
  { key: "plans", name: "Plans", scene: "Cranes, foundations and white flags" },
  { key: "merge", name: "Finished changes", scene: "Rockets" },
  { key: "steps", name: "Steps ever finished", scene: "Not drawn" },
  { key: "reached", name: "Goals reached", scene: "Stone monuments" },
  { key: "released", name: "Releases in five weeks", scene: "Satellites" },
  { key: "last", name: "Last finished", scene: "Not drawn" }
];

const STAGE: Record<Stage, string> = { camp: "A first camp", outpost: "An outpost", station: "A station", settlement: "A settlement", city: "A city" };

/** What the record says, one line each; none when there is nothing, and then nothing is drawn. */
export function factOf(rover: Rover, key: FactKey, now: Date, timeZone?: string): string[] {
  const { goal, total, done, bots, plans, upNext, pad, built, reached, released, lastDoneAt } = rover;
  const lines = (...words: (string | false | null)[]) => words.filter((word): word is string => !!word);
  switch (key) {
    case "goal":
      return lines(goal, total > 0 && `${done} of ${total} steps`);
    case "size": {
      const { stage, parts, measured } = rover.base;
      const files = parts.reduce((sum, n) => sum + n, 0);
      return measured ? [STAGE[stage], parts.length ? `${parts.length} ${parts.length === 1 ? "part" : "parts"}, ${files} ${files === 1 ? "file" : "files"} of code` : "No code yet"] : [`${STAGE[stage]}, by its finished steps: its code isn't measured yet`];
    }
    case "agents":
      return lines(bots > 0 && `${bots} working`, ...rover.crew.map(({ who, title, state }) => `${who}: ${title}${state === "quiet" ? " (gone quiet)" : ""}`));
    case "plans":
      return lines(plans.running > 0 && `${plans.running} running`, plans.next > 0 && `${plans.next} up next`, plans.drafts > 0 && `${plans.drafts} not started`, upNext && `Next: ${upNext}`);
    case "merge": {
      const count = (...phases: Rocket["phase"][]) => pad.ready.filter(({ phase }) => phases.includes(phase)).length;
      const [ready, sent, held] = [count(undefined), count("go", "wait"), count("held")];
      return lines(ready > 0 && `${ready} ready to merge`, sent > 0 && `${sent} waiting for GitHub`, held > 0 && `${held} didn't merge`, pad.landed.length > 0 && `${pad.landed.length} merged since you last looked`);
    }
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
  broken: "Rover tilted, a wheel off",
  drive: "Rover on its trail",
  short: "Rover waiting, a robot in a bubble",
  still: "Rover standing still",
  parked: "Rover with its panels folded",
  arrived: "Rover at its goal",
  storm: "Its sign faded"
};

/** How the project looks out there right now. */
export function looksLike(rover: Rover): string {
  return [LOOKS[rover.state], rover.you && (rover.later ? "a small gold lantern" : "a gold beam"), rover.tied.length > 0 && "a gold road"].filter(Boolean).join(", ");
}
