import type { NextSteps } from "../../../../src/loop/nextStep.ts";
import type { WorkPriority } from "../contract/operator.ts";

/** A board code Arcadia generated for a deploy step ("DEPLOY-9CD0DA9035"): never shown in front of, or instead of, a title. */
export const generatedCode = (code: string): boolean => /^DEPLOY-/i.test(code);

/** A title without a generated deploy code nobody can read ("DEPLOY-9CD0DA9035: "). Hand-written codes stay. */
export const withoutCode = (title: string): string => title.replace(/\bDEPLOY-[0-9A-F]{10}:\s*(?=\S)/gi, "");

/**
 * The host's shared work order with every title and status line it says
 * without a generated code (issue 3990): a deploy task's own title starts with
 * its board code, and the order's ranked rows, "Moving", "Next steps" and each
 * project's status sentence repeat it. Read once here (useWorkPriority), so no
 * surface that shows the order has to remember. Ids and targets are unchanged.
 */
export function withoutCodes<T extends WorkPriority | null | undefined>(priority: T): T {
  if (!priority) return priority;
  // An older or partial answer may lack a field: only what is there is read, and nothing else changes.
  const plain = <V,>(value: V): V => (typeof value === "string" ? (withoutCode(value) as V) : value);
  const named = <I extends { title: string }>(item: I): I => ({ ...item, title: plain(item.title) });
  return {
    ...priority,
    ranked: (priority.ranked ?? []).map(named),
    ...(priority.statuses ? {
      statuses: priority.statuses.map((status) => ({
        ...status,
        text: plain(status.text),
        ...(status.next ? { next: { ...status.next, label: plain(status.next.label), consequence: plain(status.next.consequence) } } : {}),
        ...(status.moving ? { moving: status.moving.map(named) } : {})
      }))
    } : {}),
    ...("next" in priority && priority.next ? { next: nextWithoutCodes(priority.next) } : {}),
    ...(priority.focusChoice ? { focusChoice: named(priority.focusChoice) } : {})
  };
}

function nextWithoutCodes(next: NextSteps): NextSteps {
  const named = <I extends { title: string }>(item: I): I => ({ ...item, title: withoutCode(item.title) });
  return { ...next, order: next.order.map(named), hand: next.hand.map(named), ...(next.started ? { started: next.started.map(named) } : {}), prepare: next.prepare.map(named), finished: next.finished.map(named), behind: next.behind.map(named) };
}
