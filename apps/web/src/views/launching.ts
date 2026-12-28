/** Approved merges as the rover world shows them (client/launches.ts, docs/design/zen/rover-world.md, "Launches"). */
import { underWay, type Launch } from "../client/launches.ts";
import type { Portfolio } from "../contract/operator.ts";
import { inPlainWords } from "./one.ts";
import type { Pad, Rocket, World } from "./world.ts";

const titleOf = ({ pr }: Launch, projects: Portfolio["projects"]) => inPlainWords(pr.title, projects, `Change ${pr.number}`).title;

/** Each approved rocket stays on its pad and shows how its merge is going, also once the host's list has dropped it. */
export function withLaunches(world: World, launches: readonly Launch[], projects: Portfolio["projects"]): World {
  const standing = launches.filter(({ state }) => state !== "launched");
  if (!standing.length) return world;
  const slugs = new Set(world.rovers.map(({ slug }) => slug));
  const padOf = (pad: Pad, slug: string | null): Pad => {
    const mine = standing.filter(({ pr }) => (pr.project && slugs.has(pr.project) ? pr.project : null) === slug);
    if (!mine.length) return pad;
    const phases = new Map(mine.map((one): [string, Rocket] => [one.key, { key: one.key, title: titleOf(one, projects), phase: underWay(one) ? "go" : one.state === "held" ? "held" : "wait" }]));
    const landed = new Set(pad.landed.map(({ key }) => key));
    return { ...pad, ready: [...[...phases.values()].filter(({ key }) => !landed.has(key)), ...pad.ready.filter(({ key }) => !phases.has(key))] };
  };
  return { ...world, pad: padOf(world.pad, null), rovers: world.rovers.map((rover) => ({ ...rover, pad: padOf(rover.pad, rover.slug) })) };
}

/** How the whole sequence stands, in a few words. */
export function sequenceWords(launches: readonly Launch[]): string {
  const away = launches.filter(({ state }) => state === "launched").length;
  const held = launches.filter(({ state }) => state === "held").length;
  const wait = launches.filter(({ state }) => state === "waiting").length;
  return [`${away} of ${launches.length} merged.`, wait > 0 && `${wait} waiting for GitHub.`, held > 0 && `${held} held on the ground.`].filter(Boolean).join(" ");
}

/** What the operator should hear once the sequence is over: whatever didn't launch, and why. Null when everything did. */
export function groundedWords(launches: readonly Launch[], projects: Portfolio["projects"]): { title: string; lines: string[]; /** The project of the first. */ at: string | null } | null {
  const left = launches.filter(({ state }) => state === "held" || state === "waiting");
  if (!left.length || launches.some(underWay)) return null;
  return {
    at: left[0].pr.project ?? null,
    title: left.length === 1 ? `“${titleOf(left[0], projects)}” didn't launch.` : `${left.length} changes didn't launch.`,
    lines: left.map((one) => {
      const why = one.state === "waiting" ? "GitHub hasn't confirmed it. If it does, it launches by itself." : inPlainWords(one.line, projects, "GitHub wouldn't merge it yet.").title;
      return left.length === 1 ? why : `“${titleOf(one, projects)}”: ${why}`;
    })
  };
}
