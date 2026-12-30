import { expect, it, vi } from "vitest";
import { createHttpSource } from "../client/http.ts";
import type { LoopPlan } from "../contract/operator.ts";
import { editOf, revisionOf } from "./revise.ts";
import { withoutCode } from "./titles.ts";

it("drops only a generated deploy code from a title", () => {
  expect(withoutCode("Blocked: DEPLOY-D691B90DE9: Deploy: Build the page")).toBe("Blocked: Deploy: Build the page");
  expect(withoutCode("PPN-2: Turn off Workers Logs")).toBe("PPN-2: Turn off Workers Logs");
  expect(withoutCode("DEPLOY-D691B90DE9: ")).toBe("DEPLOY-D691B90DE9: ");
});

it("leaves titles as recorded in the data, so what is saved back still matches the host", async () => {
  const task = { id: "task_1", planId: "plan_1", order: 0, title: "DEPLOY-D691B90DE9: Deploy: Build the page", acceptance: ["It loads"] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "Arcadia", tasks: [task] }), { status: 200 })));
  try {
    const project = await createHttpSource().project("arcadia");
    expect(project.tasks[0].title).toBe(task.title);
    const saved = revisionOf(editOf({ id: "plan_1", acceptance: [] } as unknown as LoopPlan, project.tasks));
    expect(saved.steps).toEqual([{ id: "task_1", title: task.title, acceptance: ["It loads"] }]);
  } finally {
    vi.unstubAllGlobals();
  }
});
