import { describe, expect, it } from "vitest";
import { href, parse } from "../client/router.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { duration, nowLine, toolLines } from "./TaskSession.tsx";

describe("task session view", () => {
  it("routes to a task's session and back", () => {
    const place = parse("#/p/ppn/task/intake-v2-t2/session");
    expect(place).toEqual({ name: "project", slug: "ppn", tab: "map", sheet: { kind: "task", id: "intake-v2-t2", session: true } });
    expect(href(place)).toBe("#/p/ppn/task/intake-v2-t2/session");
    expect(href({ name: "project", slug: "ppn", tab: "map", sheet: { kind: "task", id: "t" } })).toBe("#/p/ppn/task/t");
  });

  it("folds tool calls into a few plain lines", () => {
    expect(
      toolLines([
        { tool: "Read", target: "a.ts" },
        { tool: "Read", target: "b.ts" },
        { tool: "Edit", target: "IntakePage.tsx" },
        { tool: "Write", target: "useDraft.ts" },
        { tool: "Bash", target: "Run the tests" },
        { tool: "WebSearch", target: null }
      ])
    ).toEqual(["Read 2 files", "Edited IntakePage.tsx and 1 more", "Ran: Run the tests", "Used WebSearch"]);
  });

  it("says what the worker is doing now in one line", () => {
    const base = { project: "p", taskId: "t", persona: "ellis" as const, attemptId: "a", sessionId: "s", running: true, found: true, truncated: false, resumeRefusal: null };
    expect(nowLine("Ellis", { ...base, entries: [{ kind: "tools", at: null, steps: [{ tool: "Bash", target: "Run the tests" }] }] })).toBe("Ellis is running: Run the tests");
    expect(nowLine("Ellis", { ...base, entries: [] })).toBe("Ellis is working");
    expect([duration(1), duration(45), duration(1459)]).toEqual(["1 minute", "45 minutes", "24 hours"]);
  });

  it("resumes a finished fixture session and takes a note for a running one", async () => {
    const source = createFixtureSource();
    const project = await source.project("ppn");
    const running = project.tasks.find((t) => t.status === "running")!;
    expect((await source.taskSession("ppn", running.id)).resumeRefusal).toMatch(/running/);
    const attempts = running.attempts.length;
    await source.resumeTask("ppn", running.id, "Use pnpm.");
    expect((await source.project("ppn")).tasks.find((t) => t.id === running.id)?.attempts).toHaveLength(attempts);
    expect((await source.taskSession("ppn", running.id)).entries.find((e) => e.kind === "said")).toMatchObject({ text: "Use pnpm." });
    const done = project.tasks.find((t) => t.status === "done")!;
    const before = await source.taskSession("ppn", done.id);
    expect(before.resumeRefusal).toBeNull();
    await source.resumeTask("ppn", done.id, "Add a test for the empty case.");
    const after = await source.taskSession("ppn", done.id);
    expect(after.running).toBe(true);
    expect(after.entries.find((e) => e.kind === "said")).toMatchObject({ text: "Add a test for the empty case." });
  });
});
