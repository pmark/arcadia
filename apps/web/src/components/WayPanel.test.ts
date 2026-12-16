import { describe, expect, it } from "vitest";
import type { WayProject } from "../contract/operator.ts";
import { wayDetail, wayHeadline } from "./WayPanel.tsx";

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
});
