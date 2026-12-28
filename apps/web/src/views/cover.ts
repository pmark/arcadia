/**
 * The glass over the merge button (docs/design/zen/rover-world.md): what is
 * coming that only the operator can merge, and why it can't be merged yet.
 * Every word comes from the PR flow's own record; no guess at when it's done.
 */
import { onHold, type FlowPr, type FlowStage, type PrFlowView } from "../contract/prFlow.ts";
import { plainTitle } from "./one.ts";

export type Light = "done" | "now" | "bad" | "wait";

export interface Cover {
  key: string;
  /** The change it is about. */
  title: string;
  /** What is happening, in two or three small words. */
  now: string;
  /** Who has it. */
  said: string;
  lights: { name: string; light: Light }[];
  /** How many more are on their way. */
  more: number;
  /** Nobody is on it, and the operator can send someone: to fix it, or to read it again. */
  fix: FlowPr | null;
}

/** Nearest to ready first. */
const NEAR: FlowStage[] = ["checking", "reviewing", "needs-review", "needs-fix", "draft"];

export function coverOf(view: PrFlowView): Cover | null {
  if (!view.on || view.prs.some(({ owner, stage }) => owner === "operator" && stage === "ready")) return null;
  const coming = view.prs.filter((pr) => pr.forOperator && NEAR.includes(pr.stage)).sort((a, b) => NEAR.indexOf(a.stage) - NEAR.indexOf(b.stage));
  const pr = coming[0];
  if (!pr) return null;
  const fix = (pr.stage === "needs-fix" && pr.move === "fix" && !pr.fixing && view.canFix) || unread(pr) ? pr : null;
  return { key: `${pr.repo}#${pr.number}`, title: plainTitle(pr.title), ...words(pr, fix !== null), lights: lightsOf(pr), more: coming.length - 1, fix };
}

/** Its reading failed, and Arcadia starts only one by itself for each version. */
const unread = (pr: FlowPr) => pr.stage === "needs-review" && pr.review.state === "failed" && !onHold(pr);

function words(pr: FlowPr, sendable: boolean): Pick<Cover, "now" | "said"> {
  if (onHold(pr)) return { now: "On hold", said: "Someone paused this one. They'll say when it can go." };
  if (pr.stage === "checking") {
    // Checks that GitHub refuses to start are failing, with nothing to fix in the change.
    if (pr.checks === "failing") return { now: "Stuck", said: pr.why };
    return { now: "Testing it", said: pr.checks === "unknown" ? "Arcadia couldn't see the tests. It looks again soon." : "The tests are running." };
  }
  if (pr.stage === "reviewing") return { now: "Second look", said: "Sage is reading it, to catch mistakes." };
  if (unread(pr)) return { now: "Second look failed", said: "Nobody finished reading it. Try again to send Sage." };
  if (pr.stage === "needs-review") return { now: "Waiting in line", said: "Sage reads it next, to catch mistakes." };
  if (pr.fixing) return { now: "Fixing it", said: "Something was wrong. Ellis is fixing it." };
  if (pr.owner === "arcadia" || (pr.move === "wait" && pr.owner !== "author")) return { now: "Checking again", said: "Arcadia is reading the newest version." };
  if (sendable) return { now: "Needs a fix", said: "Something is wrong, and nobody is on it yet." };
  return { now: "Stuck", said: pr.why };
}

function lightsOf(pr: FlowPr): Cover["lights"] {
  const tests: Light = pr.checks === "failing" ? "bad" : pr.checks === "passing" || pr.checks === "none" ? "done" : "now";
  const look: Light = pr.review.state === "pass" ? "done" : pr.review.state === "blocking" ? "bad" : pr.review.state === "running" ? "now" : "wait";
  return [{ name: "Tests", light: tests }, { name: "Second look", light: look }, { name: "Your turn", light: "wait" }];
}
