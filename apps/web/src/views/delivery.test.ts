/**
 * Who a message goes to and what happened to it (design/delivery.ts): the
 * recipient said before sending for Rowan, a running worker and a stopped
 * session; the outcome read only from the host's answer.
 */
import { describe, expect, it } from "vitest";
import type { TaskAttempt } from "../contract/operator.ts";
import { reachOf, recipientWords, storedOnlyWords, workerOutcome, workerOutcomeWords } from "../design/delivery.ts";

const attempt = (id: string): TaskAttempt => ({ id, persona: "ellis", startedAt: "2026-12-16T10:00:00.000Z", endedAt: null, outcome: null, summary: null, links: [] });

describe("before sending: who it goes to", () => {
  it("Rowan in a Project; Rowan working out the Project; Rowan away only when the host said so", () => {
    expect(recipientWords({ kind: "coordinator", name: "Rowan", project: "Arcadia", reach: "live" })).toBe("To Rowan · Arcadia.");
    expect(recipientWords({ kind: "coordinator", name: "Rowan", project: "Arcadia", reach: "unknown" })).toBe("To Rowan · Arcadia.");
    expect(recipientWords({ kind: "coordinator", name: "Rowan", project: null, reach: "live" })).toBe("To Rowan; it works out the Project.");
    expect(recipientWords({ kind: "coordinator", name: "Rowan", project: "Arcadia", reach: "stored" })).toBe(
      "To Rowan · Arcadia. Rowan isn't running here, so this is saved for later, not answered now."
    );
  });

  it("a running worker directly, a stopped session resumed, and a refusal blocked", () => {
    expect(recipientWords({ kind: "worker", name: "Ellis", coordinator: "Rowan" })).toBe("To Ellis directly, not Rowan: a note Ellis reads after the current step. Nothing new starts.");
    expect(recipientWords({ kind: "resume", name: "Ellis", coordinator: "Rowan" })).toBe("Resumes Ellis's stopped session as a new attempt. Not a message to Rowan.");
    expect(recipientWords({ kind: "blocked", name: "Ellis", why: "The loop is off." })).toBe("Blocked: The loop is off.");
  });

  it("reach comes from the status lookup: live, stored once answered, unknown before", () => {
    expect(reachOf({ live: true, known: true })).toBe("live");
    expect(reachOf({ live: false, known: true })).toBe("stored");
    expect(reachOf({ live: false, known: false })).toBe("unknown");
    // A status without `known` (an older caller) is read as answered.
    expect(reachOf({ live: false })).toBe("stored");
  });
});

describe("after sending: only from the host's answer", () => {
  it("a new attempt on the returned task is started; the same attempts are a queued note", () => {
    const before = { attempts: [attempt("a1")] };
    expect(workerOutcome(before, { attempts: [attempt("a1"), attempt("a2")] })).toEqual({ kind: "started", attemptId: "a2", n: 2 });
    expect(workerOutcome(before, { attempts: [attempt("a1")] })).toEqual({ kind: "queued" });
  });

  it("the page's idea of running never decides it: a worker that stopped meanwhile is reported started", () => {
    // The page drew a note box (it thought the worker ran), but the host resumed the stopped session.
    const page = { attempts: [attempt("a1")] };
    const host = { attempts: [attempt("a1"), attempt("a2")] };
    expect(workerOutcome(page, host).kind).toBe("started");
  });

  it("says each outcome plainly", () => {
    expect(workerOutcomeWords({ kind: "started", attemptId: "a2", n: 2 }, "Ellis")).toBe("Started attempt 2: Ellis picked its session back up with your words.");
    expect(workerOutcomeWords({ kind: "queued" }, "Ellis")).toBe("Queued for Ellis, who reads it after the current step.");
    expect(storedOnlyWords("Rowan", "Arcadia")).toBe("Saved only, in Arcadia. Rowan isn't running here, so nobody has read it yet.");
  });
});
