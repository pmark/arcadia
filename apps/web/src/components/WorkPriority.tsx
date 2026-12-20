import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import type { RankedWork, WorkPriority } from "../contract/operator.ts";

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

export const ROTATION_UNAVAILABLE = "Project rotation is unavailable.";
