import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAskCommand, statusAnswerSummary } from "../src/commands/ask.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

// #2343: a status Ask answered "Status shown." and nothing else; every surface
// (Workspace, Discord, the dashboard route) prints only result.summary.
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("status Ask answer", () => {
  it("carries the compact status and when it was read, not only 'Status shown.'", () => {
    const workspace = mkdtempSync(path.join(tmpdir(), "arcadia-ask-status-summary-"));
    roots.push(workspace);
    initWorkspace(workspace);
    const response = runAskCommand({ workspace, request: "show status" });
    const { summary } = response.data.result;
    expect(response.data.status).not.toBeNull();
    expect(summary).not.toBe("Status shown.");
    expect(summary).toMatch(/^Arcadia status as of [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M P[SD]T: 0 active projects, 0 running Actions, 0 queued Actions, 0 requiring review, \d+ recent artifacts\.$/);
  });

  it("states each count the status holds", () => {
    const status = { activeProjectCount: 3, runningWorkCount: 2, queuedWorkCount: 5, requiresReviewCount: 1, recentArtifactCount: 4 } as Parameters<typeof statusAnswerSummary>[0];
    expect(statusAnswerSummary(status, new Date("2026-12-06T09:10:11.999Z")))
      .toBe("Arcadia status as of Dec 6, 1:10 AM PST: 3 active projects, 2 running Actions, 5 queued Actions, 1 requiring review, 4 recent artifacts.");
  });

  it("shows Pacific time, with daylight time in summer, never UTC", () => {
    const status = { activeProjectCount: 0, runningWorkCount: 0, queuedWorkCount: 0, requiresReviewCount: 0, recentArtifactCount: 0 } as Parameters<typeof statusAnswerSummary>[0];
    expect(statusAnswerSummary(status, new Date("2026-07-06T09:10:11Z"))).toContain("as of Jul 6, 2:10 AM PDT:");
    expect(statusAnswerSummary(status, new Date("2026-12-06T09:10:11Z"))).not.toMatch(/Z:|UTC/);
  });
});
