import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import type { DecisionCard, RankedWork, WorkPriority } from "../contract/operator.ts";
import { needsYouNow } from "../design/attention.ts";

export function useWorkPriority() {
  return useRead("work-priority", (source) => source.workPriority?.() ?? Promise.resolve(null));
}

export function priorityHref({ target, project }: RankedWork): string {
  if (target.kind === "step") return href({ name: "board", step: target.id });
  if (target.kind === "card") return href({ name: "board", step: null, focus: { kind: "card", id: target.id } });
  return href({ name: "project", slug: project, tab: "map", sheet: { kind: "task", id: target.id } });
}

export function projectPriority(priority: WorkPriority, slug: string) {
  const here = priority.ranked.find((item) => item.project === slug);
  const elsewhere = priority.ranked.find((item) => item.project !== slug && (item.impact ?? 0) > (here?.impact ?? 0));
  return { here, elsewhere };
}

export function priorityRequests(cards: readonly DecisionCard[], priority: WorkPriority | null | undefined) {
  const open = cards.filter(needsYouNow);
  if (!priority) return { eligible: open, held: [] };
  const byId = new Map(open.map((card) => [card.id, card]));
  const eligible = priority.ranked.flatMap(({ target }) => {
    const card = target.kind === "card" ? byId.get(target.id) : undefined;
    if (!card) return [];
    byId.delete(card.id);
    return [card];
  });
  return { eligible, held: [...byId.values()] };
}

export function heldRequestsLine(count: number): string {
  if (count === 0) return "";
  return count === 1 ? "One open request is waiting for prerequisites or verification." : `${count} open requests are waiting for prerequisites or verification.`;
}

export const ROTATION_UNAVAILABLE = "Project rotation is unavailable.";
export const PRIORITY_UNAVAILABLE = "Shared priority is unavailable. Open requests are still here.";
export const PRIORITY_STALE = "Shared priority couldn't refresh. Open requests are still here.";
