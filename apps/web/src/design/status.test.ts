import { describe, expect, it } from "vitest";
import { isBlocked, planStatus, rollUp, taskStatus } from "./status.ts";
import type { TaskStatus } from "../contract/operator.ts";

describe("status vocabulary", () => {
  it("maps every task state, and only needs-you to attention", () => {
    const all: TaskStatus[] = ["ready", "running", "needs-you", "done", "failed", "skipped"];
    expect(all.map(taskStatus)).toEqual(["waiting", "working", "attention", "done", "failed", "idle"]);
    expect(taskStatus("weird" as TaskStatus)).toBe("unknown");
  });

  it("rolls up with what needs the operator first", () => {
    expect(rollUp(["done", "working", "attention"])).toBe("attention");
    expect(rollUp(["done", "failed", "working"])).toBe("failed");
    expect(rollUp(["done", "done"])).toBe("done");
    expect(rollUp(["done", "waiting"])).toBe("waiting");
    expect(rollUp([])).toBe("idle");
  });

  it("never shows a draft or paused plan as working", () => {
    const running = [{ status: "running" as const }];
    expect(planStatus("draft", running)).toBe("waiting");
    expect(planStatus("paused", running)).toBe("idle");
    expect(planStatus("approved", running)).toBe("working");
  });

  it("marks a ready task blocked until its dependencies are done", () => {
    const byId = new Map<string, { status: TaskStatus }>([["a", { status: "running" }]]);
    expect(isBlocked({ status: "ready", dependsOn: ["a"] }, byId)).toBe(true);
    byId.set("a", { status: "done" });
    expect(isBlocked({ status: "ready", dependsOn: ["a"] }, byId)).toBe(false);
  });
});
