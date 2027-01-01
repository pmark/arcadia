/**
 * One deliberate press that starts an agent's step, told only from evidence
 * (client/launchProgress.ts). Every button that starts a step goes through
 * here, so a lost answer, a held lock or a claimed attempt reads the same
 * wherever it was pressed.
 */
import { OperatorError, type BoardStep, type OperatorSource } from "../contract/operator.ts";
import { hostRefused, launchBaseline, mayRequestLaunch, newRequestKey, pendingLaunch, sameStep, setLaunchRefusal, settlePendingLaunch, setPendingLaunch, type PendingLaunch } from "./launchProgress.ts";

/** saved: the host's answer, still this press's to show. refused: nothing started, with the host's reason. other: claimed, unknown or replaced; the step's own record tells it. */
export type LaunchAnswer = { kind: "saved"; step: BoardStep } | { kind: "refused"; why: string } | { kind: "other" };

/** Sends a press, new or asked again with its own key and reviewed revision. Null when this step already has one on its way. */
export async function sendLaunch(source: OperatorSource, step: BoardStep, entry: PendingLaunch): Promise<LaunchAnswer | null> {
  const current = pendingLaunch(step.code);
  if (current?.phase === "requested" && sameStep(step, current)) return null;
  // Every later write is for this press only, compared by its key.
  const keep = (value: PendingLaunch | null) => settlePendingLaunch(step.code, entry.requestKey, value);
  setLaunchRefusal(step.code, null);
  setPendingLaunch(step.code, { ...entry, phase: "requested" });
  let saved: BoardStep;
  try {
    saved = await source.launchStep(step.code, entry.revision, entry.requestKey);
  } catch (error) {
    const launch = error instanceof OperatorError ? error.launch : undefined;
    if (hostRefused(error)) {
      // The host refused it with its reason, under its lock: nothing started for this key.
      if (!keep(null)) return { kind: "other" };
      setLaunchRefusal(step.code, (error as Error).message);
      return { kind: "refused", why: (error as Error).message };
    }
    if (launch?.outcome === "claimed" && launch.receipt) {
      // The host claimed this press's attempt, then its worker didn't start: that attempt is the receipt, shown from its record.
      keep({ ...entry, phase: "answered", receipt: { taskId: launch.receipt.taskId, attemptId: launch.receipt.attemptId } });
    } else if (keep({ ...entry, phase: "unknown" }) && launch?.outcome === "busy") {
      // Lost, or the launch lock was held (an earlier copy of this press may still be running): unknown, keeping its key.
      setLaunchRefusal(step.code, (error as Error).message);
    }
    return { kind: "other" };
  }
  // The host answered: what the page does with the answer afterwards can't make it unknown again.
  // A late answer to a press since replaced adopts nothing: the newer press keeps the view.
  const receipt = saved.launchReceipt ? { taskId: saved.launchReceipt.taskId, attemptId: saved.launchReceipt.attemptId } : undefined;
  return keep({ ...entry, phase: "answered", ...(receipt ? { receipt } : {}) }) ? { kind: "saved", step: saved } : { kind: "other" };
}

/** A new press on this step as it reads now, or null when one may not be made (another view of it may have sent one already). */
export function newLaunch(step: BoardStep): PendingLaunch | null {
  if (!mayRequestLaunch(step)) return null;
  return { baseline: launchBaseline(step), phase: "requested", requestKey: newRequestKey(), project: step.project, ...(step.selectionRevision ? { revision: step.selectionRevision } : {}) };
}
