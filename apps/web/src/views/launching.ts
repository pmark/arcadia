/** Approved merges as the rover world shows them (client/launches.ts, docs/design/zen/rover-world.md, "Launches"). */
import { launchKey, underWay, type Launch } from "../client/launches.ts";
import type { Portfolio } from "../contract/operator.ts";
import type { FlowPr, PrFlowView } from "../contract/prFlow.ts";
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
  return [`${away} of ${launches.length} merged.`, wait > 0 && `${wait} waiting for GitHub.`, held > 0 && `${held} refused.`].filter(Boolean).join(" ");
}

export interface Grounded {
  title: string;
  lines: string[];
  /** The project of the first. */
  at: string | null;
  /** Ready again as they are now: one press sends them. */
  again: FlowPr[];
  /** Nobody is on these, and an agent can be sent. */
  fix: FlowPr[];
}

/** Who has a change that didn't launch, from the host's own record of it now. */
function whoHas(one: Launch, now: FlowPr | undefined, canFix: boolean): string {
  const theirs = !!now && (now.fixing || now.owner === "ellis" || now.owner === "author");
  if (one.state === "waiting" && !theirs) return "GitHub hasn't confirmed it. If it does, it launches by itself.";
  if (!now) return "It's no longer on Arcadia's list of open changes.";
  if (now.owner === "operator" && now.stage === "ready") return "You can try it again.";
  if (now.stage === "stale") return "It's been sitting for a while. Open See old changes to decide what to do with it.";
  if (now.fixing) return "An agent is fixing it. It comes back here when it's ready.";
  if (now.owner === "ellis" && now.move === "fix") return canFix ? "Nobody is on it yet. An agent can fix it." : "It needs a fix, and agents can't be started from this app right now.";
  if (now.owner === "author") return "It needs a change from whoever made it. It comes back here when it's ready.";
  return "Arcadia is checking it again. It comes back here when it's ready.";
}

/** What the operator should hear once the sequence is over: whatever didn't launch, why, and who has it. Null when everything did. */
export function groundedWords(launches: readonly Launch[], projects: Portfolio["projects"], flow: Pick<PrFlowView, "prs" | "canFix">): Grounded | null {
  const left = launches.filter(({ state }) => state === "held" || state === "waiting");
  if (!left.length || launches.some(underWay)) return null;
  const nowOf = (one: Launch) => flow.prs.find((pr) => launchKey(pr) === one.key);
  const known = left.flatMap((one) => nowOf(one) ?? []);
  const held = left.filter(({ state }) => state === "held").flatMap((one) => nowOf(one) ?? []);
  return {
    at: left[0].pr.project ?? null,
    title: left.length === 1 ? `“${titleOf(left[0], projects)}” didn't launch.` : `${left.length} changes didn't launch.`,
    lines: left.map((one) => {
      const why = one.state === "held" ? `Merge refused. ${/changed since you looked/i.test(one.line) ? "It changed after you looked, so nothing was merged." : inPlainWords(one.line, projects, "Open the change for details.").title} ` : "";
      const said = why + whoHas(one, nowOf(one), flow.canFix);
      return left.length === 1 ? said : `“${titleOf(one, projects)}”: ${said}`;
    }),
    again: held.filter((pr) => pr.owner === "operator" && pr.stage === "ready"),
    fix: flow.canFix ? known.filter((pr) => pr.owner === "ellis" && pr.move === "fix" && !pr.fixing) : []
  };
}
