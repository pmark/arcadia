import { expect, it } from "vitest";
import type { RankedWork, WorkPriority } from "../contract/operator.ts";
import { sharedView } from "./sharedNext.ts";

const work = (id: string, project: string) => ({ id, project, title: id, target: { kind: "step", id }, impact: 0 }) as unknown as RankedWork;

it("leads a project with the step the opening list puts first there, and says why as that list does", () => {
  const ranked = [work("a", "ppn"), work("x", "arcade"), work("b", "ppn"), work("c", "ppn")];
  const next = { order: [{ id: "x", project: "arcade", why: "No." }, { id: "c", project: "ppn", why: "Work waits for it." }, { id: "a", project: "ppn", why: "It is quick." }] };
  const priority = { revision: "1", ranked, statuses: [], rotationAvailable: true, next } as unknown as WorkPriority;
  const view = sharedView(priority, "ppn");
  expect([view.top, ...view.batch].map((item) => item?.id)).toEqual(["c", "a", "b"]);
  expect(view.why).toBe("Work waits for it.");
  // The record behind the order compared c with what follows it there, never with a.
  expect(view.passed).toBeUndefined();
  expect(sharedView(priority, null).top?.id).toBe("a");
  expect(sharedView({ ...priority, next: undefined } as WorkPriority, "ppn")).toMatchObject({ top: { id: "a" }, why: null, passed: { id: "b" } });
});
