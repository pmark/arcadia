import { describe, expect, it } from "vitest";
import type { WayProject } from "../contract/operator.ts";
import { wayAutomatic, wayDetail, wayHeadline, wayUpdateLine } from "./WayPanel.tsx";

const match = { constitution: "match", agentsRegion: "match", continuationProtocol: "match", guidanceResources: "match", instructionBudget: "match", projectFiles: "match" } as const;
const project = (extra: Partial<WayProject>): WayProject => ({ projectId: "p", projectName: "P", repoPath: "/r", status: "current", files: match, upgradePolicy: null, arcadiaSource: false, ...extra });

describe("the Way panel words it as `arcadia way` does", () => {
  it("heads with the same counts", () => {
    expect(wayHeadline({ projects: [], problems: [], totals: { projects: 5, current: 0, stale: 5, unknown: 0 } })).toBe("5 projects (0 current, 5 stale, 0 unknown)");
    expect(wayHeadline({ projects: [], problems: [], totals: { projects: 1, current: 1, stale: 0, unknown: 0 } })).toBe("1 project (1 current, 0 stale, 0 unknown)");
  });

  it("names what drifted in the CLI's order and labels", () => {
    expect(wayDetail(project({ status: "stale", files: { ...match, constitution: "differs", agentsRegion: "differs", guidanceResources: "missing" } }))).toBe(
      "Drifted: CONSTITUTION.md (differs), AGENTS.md region (differs), Indexed agent guidance (missing)"
    );
    expect(wayDetail(project({ repoPath: null, status: "unknown" }))).toBe("Repository path is not configured.");
    expect(wayDetail(project({ arcadiaSource: true }))).toMatch(/Arcadia's own repository/);
  });

  it("says when a stale project's update waits for a merge, or isn't getting through", () => {
    const update = { at: "2026-12-16T17:00:00Z", status: "opened", detail: "d", pullRequestUrl: "https://github.com/o/r/pull/1" };
    expect(wayUpdateLine(project({ status: "stale", update }))).toBe("An update is open, waiting to be merged.");
    expect(wayUpdateLine(project({ status: "stale", update, updateProblem: "P isn't getting Arcadia Way updates: no" }))).toBe("P isn't getting Arcadia Way updates: no");
    expect(wayUpdateLine(project({ update }))).toBeNull();
  });

  it("says whether Arcadia is sending updates by itself", () => {
    const base = { projects: [], problems: [], totals: { projects: 0, current: 0, stale: 0, unknown: 0 } };
    const now = Date.parse("2026-12-16T18:00:00Z");
    expect(wayAutomatic(base, now)).toBeNull();
    expect(wayAutomatic({ ...base, automatic: { checkedAt: null, problem: null } }, now)).toMatch(/hasn't sent updates/);
    expect(wayAutomatic({ ...base, automatic: { checkedAt: "2026-12-16T17:00:00Z", problem: null } }, now)).toMatch(/^Arcadia sends updates by itself/);
    expect(wayAutomatic({ ...base, automatic: { checkedAt: "2026-12-14T17:00:00Z", problem: null } }, now)).toMatch(/^Updates have stopped/);
    expect(wayAutomatic({ ...base, automatic: { checkedAt: "2026-12-16T17:00:00Z", problem: "why" } }, now)).toBe("Updates are held: why");
  });
});
