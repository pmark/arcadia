import type { NextStep } from "../../../../src/loop/nextStep.ts";

/**
 * The steps to do in one sitting: best first, as many as fit the minutes. A
 * step nobody timed is never said to fit, and on a phone neither is one that
 * needs the Mac.
 */
export function timeBox(order: readonly NextStep[], minutes: number, phone: boolean): { steps: NextStep[]; minutes: number; untimed: number } {
  const steps: NextStep[] = [];
  let used = 0;
  for (const step of order) {
    // A plain yes or no still takes a moment.
    const cost = step.minutes === null ? Infinity : Math.max(1, step.minutes);
    if ((phone && step.desk) || used + cost > minutes) continue;
    steps.push(step);
    used += cost;
  }
  return { steps, minutes: used, untimed: order.filter((step) => step.minutes === null).length };
}
