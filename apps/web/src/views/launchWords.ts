/**
 * Why a finished change is the operator's to launch, in words a child could
 * follow (docs/design/zen/rover-world.md, "The launch list"). The exact reason
 * stays in the full list behind "Details".
 */
import type { FlowPr } from "../contract/prFlow.ts";
import type { Portfolio } from "../contract/operator.ts";
import { inPlainWords } from "./one.ts";

/** The reasons src/loop/prFlow.ts gives (`operatorMergeReason`), by the words that tell them apart. */
const REASONS: [RegExp, string][] = [
  [/sign-in, payments or secrets/, "It touches sign-in, money or secrets."],
  [/database schema/, "It changes how information is stored."],
  [/how the app deploys/, "It changes how the app goes live."],
  [/app signing or release/, "It changes how the app is released."],
  [/check that stops a release/, "It changes a safety check."],
  [/rules agents work by|repository's own rules/, "It changes the rules Arcadia works by."],
  [/changes a Decision/, "It changes something you decided."],
  [/changes the strategy/, "It changes your strategy."],
  [/what you asked for that isn't built/, "It changes the list of what isn't built yet."],
  [/is labelled/, "Someone marked it as yours to decide."],
  [/couldn't read which files/, "Arcadia couldn't see what it changes."],
  [/no registered Project owns/i, "It belongs to no project here."],
  [/\bis large\b/, "It's a big change."]
];

export function launchReason(pr: Pick<FlowPr, "why">, projects: Portfolio["projects"]): string {
  const because = /needs your merge because (.+?)\.?$/s.exec(pr.why)?.[1];
  if (!because) return "It's finished and tested.";
  // These two quote a plan, and the quote can hold any of the words below, so they come first.
  if (/^the plan says not to merge/i.test(because)) return "Its plan says to wait with this one.";
  if (/^it (?:leaves|may leave) out|^the plan leaves out/i.test(because)) {
    return inPlainWords(`${because[0].toUpperCase()}${because.slice(1)}`, projects, "It may leave out part of what you asked for.").title;
  }
  return REASONS.find(([words]) => words.test(because))?.[1] ?? "Arcadia wants you to decide this one.";
}
