/** The five failed tasks on the operator's Focus Board, 2026-12-20, read by their own words. */
import { describe, expect, it } from "vitest";
import { notYours } from "../src/loop/notYours.js";
import { failedForYou, boardStepStatus } from "../apps/web/src/design/status.ts";

const failed = (summary: string) => ({ outcome: "failed" as const, summary, cause: "blocked" as const });

describe("failures that aren't the operator's", () => {
  it("reads sandbox denials, stand-downs and accepted proofs from the worker's words", () => {
    expect(notYours(failed("Blocked: the registered workspace database is read-only in this sandbox, so the icon couldn't be recorded."))).toBe("sandbox");
    expect(notYours(failed("Git could not create the worktree's index.lock because the filesystem denied the operation."))).toBe("sandbox");
    expect(notYours(failed("sandbox denied creation of /Users/x/apps/game/.git/worktrees/worktree/index.lock"))).toBe("sandbox");
    expect(notYours(failed("Stood down on Rowan's order; the fix landed another way."))).toBe("stood-down");
    expect(notYours(failed("The operator accepted partial proof for now. Two checks still lack evidence."))).toBe("accepted");
  });

  it("leaves real failures, and anything not failed, to the operator", () => {
    expect(notYours(failed("Tests failed twice on the same assertion."))).toBeNull();
    expect(notYours(failed("The Cloudflare token is missing; add CLOUDFLARE_API_TOKEN to the repo secrets."))).toBeNull();
    expect(notYours(failed("launchctl: Operation not permitted (EPERM); grant Full Disk Access to Terminal."))).toBeNull();
    expect(notYours(failed("Standing down: I need the operator's credentials."))).toBeNull();
    expect(notYours(failed("The operator accepted the plan but tests fail."))).toBeNull();
    expect(notYours({ ...failed("sandbox denied creation of index.lock"), cause: "code" })).toBeNull();
    expect(notYours({ outcome: "done", summary: "sandbox" })).toBeNull();
    expect(notYours(null)).toBeNull();
  });

  it("the board shows them quietly and never counts them as waiting on him", () => {
    const step = (why: "sandbox" | "stood-down" | null) => ({ kind: "agent" as const, doneAt: null, task: { status: "failed" as const, notYours: why, pendingMerges: [] } });
    expect(failedForYou(step("sandbox"))).toBe(false);
    expect(failedForYou(step(null))).toBe(true);
    expect(boardStepStatus(step("sandbox") as never)).toEqual({ status: "idle", word: "Arcadia's to fix" });
    expect(boardStepStatus(step("stood-down") as never)).toEqual({ status: "idle", word: "Set aside" });
    expect(boardStepStatus(step(null) as never)).toEqual({ status: "failed", word: "Failed" });
  });
});

describe("old report cards are filed", () => {
  it("files unread reports older than a week and never a question or a fix-it card", async () => {
    const { fileOldReports } = await import("../src/loop/cards.js");
    const card = (id: string, kind: string, createdAt: string, options: unknown[] = []) =>
      ({ id, project: "p", taskId: null, kind, questionKey: id, title: id, body: "", links: [], options, recommended: null, createdAt, batchId: null, answer: null });
    const file = { cards: [
      card("old-done", "done", "2026-12-01T00:00:00Z"),
      card("new-done", "done", "2026-12-19T00:00:00Z"),
      card("old-question", "needs-you", "2026-12-01T00:00:00Z", [{ id: "a" }, { id: "b" }]),
      card("old-fix", "fix-it", "2026-12-01T00:00:00Z")
    ], batches: [] };
    expect(fileOldReports(file as never, new Date("2026-12-20T00:00:00Z"))).toBe(1);
    expect(file.cards.map((c) => (c.answer as { by?: string } | null)?.by ?? null)).toEqual(["arcadia", null, null, null]);
  });
});
