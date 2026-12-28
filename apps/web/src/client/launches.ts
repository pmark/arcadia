/**
 * Merges the operator approved in one press, sent one after another
 * (docs/design/zen/rover-world.md, "Launches"). They live here, outside any
 * component, so closing the list neither stops nor repeats one. A merge counts
 * as launched only when the host lists it as merged; anything else says so.
 */
import { useSyncExternalStore } from "react";
import type { FlowPr, PrActInput, PrActResult, PrFlowView } from "../contract/prFlow.ts";
import { PrActRefused } from "./prFlow.ts";

export interface Launch {
  /** repo#number, as in the rover world. GitHub ignores the case of a name, so this does too. */
  key: string;
  pr: FlowPr;
  /** `waiting`: sent, and the host hasn't said it is merged. `held`: the host said no. */
  state: "queued" | "sending" | "waiting" | "held" | "launched";
  /** The host's own words, for `held` and `waiting`. */
  line: string;
}

export const launchKey = ({ repo, number }: Pick<FlowPr, "repo" | "number">) => `${repo.toLowerCase()}#${number}`;
/** Approved, and neither merged nor refused yet. */
export const underWay = ({ state }: Launch) => state === "queued" || state === "sending";

let launches: readonly Launch[] = [];
let running = false;
const listeners = new Set<() => void>();
const set = (next: readonly Launch[]) => {
  launches = next;
  listeners.forEach((hear) => hear());
};
const mark = (key: string, change: Partial<Launch>) => set(launches.map((one) => (one.key === key ? { ...one, ...change } : one)));

const isLanded = (view: Pick<PrFlowView, "landed">, key: string) => !!view.landed?.some((one) => launchKey(one) === key);

/** Approves these. One already under way isn't sent twice. */
export async function startLaunches(prs: readonly FlowPr[], act: (input: PrActInput) => Promise<PrActResult>, onSent: () => void): Promise<void> {
  const going = new Set(launches.filter(underWay).map(({ key }) => key));
  const fresh = prs.filter((pr) => !going.has(launchKey(pr))).map((pr): Launch => ({ key: launchKey(pr), pr, state: "queued", line: "" }));
  const again = new Set(fresh.map(({ key }) => key));
  set([...launches.filter(({ key, state }) => !again.has(key) && state !== "launched"), ...fresh]);
  if (running) return;
  running = true;
  try {
    for (let next = launches.find(({ state }) => state === "queued"); next; next = launches.find(({ state }) => state === "queued")) {
      const { key, pr } = next;
      mark(key, { state: "sending" });
      try {
        const { ok, line, view } = await act({ move: "merge", repo: pr.repo, number: pr.number, headSha: pr.headSha });
        mark(key, { state: isLanded(view, key) ? "launched" : ok ? "waiting" : "held", line });
      } catch (error) {
        // No answer isn't a no: the next read tells.
        mark(key, error instanceof PrActRefused ? { state: "held", line: error.message } : { state: "waiting", line: "" });
      }
      onSent();
    }
  } finally {
    running = false;
  }
}

/** A later read may bring the confirmation that was missing. */
export function hearLanded(view: Pick<PrFlowView, "landed">): void {
  if (launches.some(({ key, state }) => state !== "launched" && !underWay({ state } as Launch) && isLanded(view, key))) set(launches.map((one) => (isLanded(view, one.key) ? { ...one, state: "launched" } : one)));
}

/** The operator has read what didn't launch. */
export const forgetLaunches = () => set(launches.filter(underWay));

export const useLaunches = () => useSyncExternalStore((hear) => {
  listeners.add(hear);
  return () => void listeners.delete(hear);
}, () => launches, () => launches);
