import { describe, expect, it } from "vitest";

import { isWorkerMergeSafePath, WORKER_MERGE_EXCLUDED_DOCUMENTS } from "../src/production/workerMerge.js";

/**
 * Issues #1987 and #1990: isWorkerMergeSafePath decides what the worker may merge
 * without the operator. tests/worker-merge.test.ts covers the agent-guidance index
 * targets and a sample of carve-outs; this file pins every carve-out of the allowlist
 * as a table, so widening the allowlist (dropping a carve-out) fails a test.
 *
 * Some rows repeat ones in tests/worker-merge.test.ts on purpose: this file is the single
 * complete carve-out table, so it can be read and extended without cross-referencing. What it
 * adds there: relay-driven-operations.md, the other six governance names, nesting depth, the
 * setup* variants, in-set case spellings and the exact excluded-document set.
 */

describe("worker-merge allowlist carve-outs (#1987, #1990)", () => {
  describe("test fixtures and test helpers stay off the allowlist", () => {
    it.each([
      "tests/helpers/rehearsalHarness.ts",
      "tests/helpers/nested/x.ts",
      "tests/fast-rehearsal/helpers/x.ts",
      "tests/setup.ts",
      "tests/setup-env.ts",
      "tests/setupFiles/x.ts",
      "tests/e2e/global-setup.ts",
      "tests/e2e/fixtures/workspace.json",
      "tests/fixtures/plan.md",
      "tests/fixtures/nested/x.json",
      "TESTS/Helpers/X.ts"
    ])("refuses %s", (file) => {
      expect(isWorkerMergeSafePath(file)).toBe(false);
    });

    it.each([
      "tests/worker-merge.test.ts",
      "tests/pin-x.test.ts",
      "tests/e2e/spec.test.ts",
      "tests/fast-rehearsal/completion.test.ts",
      "tests/fixture-notes.test.ts"
    ])("still allows the ordinary test file %s", (file) => {
      expect(isWorkerMergeSafePath(file)).toBe(true);
    });
  });

  describe("governed documents under docs stay off the allowlist", () => {
    it.each([
      "docs/decisions/0001-x.md",
      "docs/agent-guidance/x.md",
      "docs/agent-guidance/nested/x.md",
      "docs/plans/x.md",
      "docs/scout/x.md",
      "docs/agents-context.md",
      "docs/managed-production-readiness.md",
      "docs/Decisions/0200-x.md"
    ])("refuses %s", (file) => {
      expect(isWorkerMergeSafePath(file)).toBe(false);
    });

    it.each(["docs/guide.md", "docs/reports/note.md", "docs/strategy/current.md"])("still allows the ordinary document %s", (file) => {
      expect(isWorkerMergeSafePath(file)).toBe(true);
    });

    it("allows only Markdown under docs", () => {
      expect(isWorkerMergeSafePath("docs/guide.txt")).toBe(false);
      expect(isWorkerMergeSafePath("docs/diagram.svg")).toBe(false);
    });
  });

  describe("every excluded procedure document is refused, in any letter case", () => {
    it("pins the exact excluded set, so adding or removing an entry is a deliberate change", () => {
      expect([...WORKER_MERGE_EXCLUDED_DOCUMENTS].sort()).toEqual([
        "docs/assets.md",
        "docs/avrea.md",
        "docs/managed-documents.md",
        "docs/notes-to-self.md",
        "docs/planning-process.md",
        "docs/project-backups.md",
        "docs/relay-driven-operations.md",
        "docs/working-copy-safety.md",
        "install_with_a_coding_agent.md",
        "start_here.md"
      ]);
    });

    it.each([...WORKER_MERGE_EXCLUDED_DOCUMENTS])("refuses %s and its upper and mixed case spellings", (document) => {
      expect(isWorkerMergeSafePath(document)).toBe(false);
      expect(isWorkerMergeSafePath(document.toUpperCase())).toBe(false);
      expect(isWorkerMergeSafePath(document.replace(/(^|\/|_)([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase()))).toBe(false);
    });
  });

  describe("governance file names are refused at any depth, in any letter case", () => {
    const names = ["AGENTS.md", "CLAUDE.md", "PROJECT.md", "CONSTITUTION.md", "NORTH_STAR.md", "OPERATOR_CONTEXT.md", "MISSION_LOG.md", "CODEOWNERS"];

    it.each(names)("refuses %s at the root, under docs and under tests", (name) => {
      for (const prefix of ["", "docs/", "docs/reports/", "tests/", "tests/e2e/", "src/feature/"]) {
        expect(isWorkerMergeSafePath(`${prefix}${name}`)).toBe(false);
        expect(isWorkerMergeSafePath(`${prefix}${name.toLowerCase()}`)).toBe(false);
      }
    });

    it("allows a Markdown document whose name merely resembles a governance file", () => {
      expect(isWorkerMergeSafePath("project-notes.md")).toBe(true);
      expect(isWorkerMergeSafePath("docs/reports/agents-overview.md")).toBe(true);
    });
  });

  describe("paths that fail closed", () => {
    it.each([
      ".github/workflows/ci.yml",
      "tests/.hidden/x.test.ts",
      "docs/.hidden/x.md",
      ".env.md",
      "tests//double.test.ts",
      "tests/trailing/",
      "tests\\win.test.ts",
      "tests/ spaced.test.ts",
      "tests/non-ascii-é.test.ts",
      "package.json",
      "apps/dashboard/components/Feature.tsx",
      "scripts/x.ts",
      "feature.txt"
    ])("refuses %j", (file) => {
      expect(isWorkerMergeSafePath(file)).toBe(false);
    });
  });

  describe("source is allowed only when unclassified", () => {
    it.each(["src/cli.ts", "src/production/workerMerge.ts", "SRC/Production/x.ts", "src/.hidden/x.ts", "apps/dashboard/lib/x.ts"])(
      "refuses %s",
      (file) => {
        expect(isWorkerMergeSafePath(file)).toBe(false);
      }
    );

    it("allows an unclassified src path", () => {
      expect(isWorkerMergeSafePath("src/digests/report.ts")).toBe(true);
    });
  });
});
