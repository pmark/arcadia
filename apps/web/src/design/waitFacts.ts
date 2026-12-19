import type { WaitTiming } from "../../../../src/loop/waitClock.ts";
import { duration } from "./velocity.ts";

export function waitFacts(wait?: Pick<WaitTiming, "elapsedMs" | "eligibleMs">): { term: string; value: string }[] {
  const elapsed = wait?.elapsedMs;
  const eligible = wait?.eligibleMs;
  return [
    { term: "Time waiting", value: elapsed == null ? "Unknown" : duration(elapsed) },
    ...(eligible === elapsed && elapsed != null ? [] : [
      { term: "Time eligible for help", value: eligible == null ? "Unknown" : duration(eligible) }
    ])
  ];
}
