import { describe, expect, it } from "vitest";
import {
  artifactNotFound,
  milestoneNotFound,
  projectNotFound,
  workItemNotFound,
  workspaceNotFound
} from "../src/cli/errors.js";

function shape(error: { code: string; message: string; exitCode: number; details: Record<string, unknown> }) {
  return { code: error.code, message: error.message, exitCode: error.exitCode, details: error.details };
}

describe("not-found errors", () => {
  it("pins workspace, project and milestone not-found errors", () => {
    expect(shape(workspaceNotFound("/w"))).toEqual({
      code: "WORKSPACE_NOT_FOUND",
      message: "Workspace not found.",
      exitCode: 3,
      details: { workspace: "/w" }
    });
    expect(shape(projectNotFound("p1"))).toEqual({
      code: "PROJECT_NOT_FOUND",
      message: "Project not found.",
      exitCode: 3,
      details: { projectId: "p1" }
    });
    expect(shape(milestoneNotFound("m1"))).toEqual({
      code: "MILESTONE_NOT_FOUND",
      message: "Milestone not found.",
      exitCode: 3,
      details: { milestoneId: "m1" }
    });
  });

  it("pins Action and artifact not-found errors", () => {
    expect(shape(workItemNotFound("w1"))).toEqual({
      code: "WORK_ITEM_NOT_FOUND",
      message: "Action not found.",
      exitCode: 3,
      details: { workItemId: "w1" }
    });
    expect(shape(artifactNotFound("a1"))).toEqual({
      code: "ARTIFACT_NOT_FOUND",
      message: "Artifact not found.",
      exitCode: 3,
      details: { artifactId: "a1" }
    });
  });
});
