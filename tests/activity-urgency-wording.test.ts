import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildActivityReport } from "../src/activity/report.js";
import { withDatabase } from "../src/db/connection.js";
import { createOrientationEntry } from "../src/orientation/repository.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const HOUR_MS = 60 * 60 * 1000;

const ENTRIES: Array<{ title: string; priority: "high" | "normal"; hours: number }> = [
  { title: "Overdue 7h", priority: "high", hours: -7 },
  { title: "Due in 6h", priority: "high", hours: 6 },
  { title: "Overdue 30h", priority: "high", hours: -30 },
  { title: "Due in 30h", priority: "normal", hours: 30 },
  { title: "Overdue 3d", priority: "high", hours: -72 },
  { title: "Overdue 2d", priority: "high", hours: -48 },
  { title: "Due in 2d", priority: "high", hours: 48 },
  { title: "Due in 3d", priority: "high", hours: 72 }
];

function reportReasons(): Map<string, string> {
  const workspace = mkdtempSync(join(tmpdir(), "arcadia-activity-urgency-"));
  try {
    initWorkspace(workspace);
    return withDatabase(workspace, (db) => {
      const now = new Date();
      for (const entry of ENTRIES) {
        createOrientationEntry(db, {
          entryType: "time_bound",
          title: entry.title,
          priority: entry.priority,
          dueAt: new Date(now.getTime() + entry.hours * HOUR_MS).toISOString(),
          source: "cli"
        });
      }
      const d = now.toISOString().slice(0, 10);
      const report = buildActivityReport(db, { kind: "daily", startLocalDate: d, endLocalDate: d, now });
      return new Map([...report.urgent, ...report.becomingUrgent].map((item) => [item.title, item.why]));
    });
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

describe("activity report urgency wording", () => {
  it("says due today within half a day and uses the singular for one day", () => {
    const reasons = reportReasons();

    expect(reasons.get("Overdue 7h")).toBe("due today");
    expect(reasons.get("Due in 6h")).toBe("due today");
    expect(reasons.get("Overdue 30h")).toBe("1 day overdue");
    expect(reasons.get("Due in 30h")).toBe("due in 1 day");
  });

  it("keeps the plural wording for two or more days", () => {
    const reasons = reportReasons();

    expect(reasons.get("Overdue 3d")).toBe("3 days overdue");
    expect(reasons.get("Overdue 2d")).toBe("2 days overdue");
    expect(reasons.get("Due in 2d")).toBe("due in 2 days");
    expect(reasons.get("Due in 3d")).toBe("due in 3 days");
    for (const why of reasons.values()) {
      expect(why).not.toMatch(/0 days|1 days/);
    }
  });
});
