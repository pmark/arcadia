import { expect, it, vi } from "vitest";
import { createHttpSource } from "../client/http.ts";
import type { LoopPlan, WorkPriority } from "../contract/operator.ts";
import { editOf, revisionOf } from "./revise.ts";
import { generatedCode, withoutCode, withoutCodes } from "./titles.ts";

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

it("reads the shared work order without generated codes, keeping its ids and targets (issue 3990)", () => {
  const order = {
    revision: "r", rotationAvailable: true,
    ranked: [{ id: "t1", project: "arcadia", title: "DEPLOY-0FCC9645C8: Deploy 4 merged changes", target: { kind: "task", id: "task_0fcc9645c8" }, explanation: "", impact: null, consequenceAt: null, actionableAt: null, effortMinutes: null, effort: null, waitsOn: [], changes: null }],
    statuses: [{ project: "arcadia", title: "Arcadia", cause: "moving", text: "“DEPLOY-0FCC9645C8: Deploy 4 merged changes” is running.", paused: false, milestone: null,
      next: { kind: "open-task", taskId: "task_0fcc9645c8", label: "Open DEPLOY-0FCC9645C8: Deploy 4 merged changes", consequence: "" },
      moving: [{ taskId: "task_0fcc9645c8", title: "DEPLOY-0FCC9645C8: Deploy 4 merged changes" }] }],
    focusChoice: { id: "t1", title: "DEPLOY-0FCC9645C8: Deploy 4 merged changes" }
  } as unknown as WorkPriority;
  const plain = withoutCodes(order);
  expect(JSON.stringify(plain)).not.toMatch(/DEPLOY-0FCC9645C8:/);
  expect(plain.ranked[0]).toMatchObject({ id: "t1", title: "Deploy 4 merged changes", target: { kind: "task", id: "task_0fcc9645c8" } });
  expect(plain.statuses?.[0].moving[0]).toEqual({ taskId: "task_0fcc9645c8", title: "Deploy 4 merged changes" });
  expect(plain.focusChoice).toEqual({ id: "t1", title: "Deploy 4 merged changes" });
  // The host's own record is left as it was.
  expect(order.ranked[0].title).toBe("DEPLOY-0FCC9645C8: Deploy 4 merged changes");
  expect(withoutCodes(null)).toBeNull();
});

it("knows a generated deploy code from a hand-written one", () => {
  expect(generatedCode("DEPLOY-0FCC9645C8")).toBe(true);
  expect(generatedCode("PPN-2")).toBe(false);
});
