/**
 * Draft reports in Docs, end to end: a report delivered into the workspace
 * store (src/assets/reportRevisions.ts) is listed and opened through the
 * app's own docs and doc routes, from the store alone, after its worktree is
 * gone: the same bytes and revision the CLI gives.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { deliverReport, openReport } from "../../../src/assets/reportRevisions.ts";
import { createLoopSource } from "./loopSource.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import type { DocBody, DocsIndex, OperatorSource } from "../src/contract/operator.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-web-reports-"));
  temporary.push(dir);
  return dir;
};

async function get(source: OperatorSource, path: string, query = ""): Promise<unknown> {
  const hit = matchRoute("GET", path);
  if (!hit) throw new Error(`No route for ${path}`);
  return ROUTES[hit.name].call(source, hit.params, new URLSearchParams(query), null);
}

function checkout(slug: string): string {
  const repo = tempDir();
  writeFileSync(join(repo, "PROJECT.md"), `---\narcadia: v1\nslug: ${slug}\n---\n# ${slug}\n`);
  mkdirSync(join(repo, ".git"));
  return repo;
}

describe("draft reports in the Docs view", () => {
  it("lists and opens a delivered report from the store after its worktree is gone", async () => {
    const workspace = tempDir();
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-15T01:00:00Z"));
    const home = checkout("arcadia");
    mkdirSync(join(home, "docs"));
    writeFileSync(join(home, "docs", "INDEX.md"), "# Memory\n\n## Start here\n\n- [Ops](operating-model.md): how it works\n");
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: home });
    api.registerProject({ slug: "other", title: "Other", repoPath: checkout("other") });

    const worktree = checkout("arcadia");
    const markdown = "# Number Trek design\n\nDraft one, ☕.\n";
    writeFileSync(join(worktree, "number-trek.md"), markdown);
    deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: worktree, file: "number-trek.md" });
    rmSync(worktree, { recursive: true, force: true });

    const source = createLoopSource(api, { conversationsDir: tempDir(), assetsDir: join(workspace, "assets") });
    const index = (await get(source, "/projects/arcadia/docs")) as DocsIndex;
    expect(index.entries.map((e) => e.path)).toEqual(["docs/operating-model.md", "report:number-trek"]);
    const stored = openReport(workspace, "arcadia", "number-trek");
    expect(index.entries[1]).toMatchObject({ title: "Number Trek design", section: "Draft reports", report: { state: "available", revision: { number: 1, sha256: stored.revision.sha256 }, revisions: 1 } });

    const doc = (await get(source, "/projects/arcadia/doc", "path=report:number-trek")) as DocBody;
    expect(Buffer.from(doc.markdown, "utf8").equals(stored.bytes)).toBe(true);
    expect(doc.revision).toEqual({ number: 1, sha256: stored.revision.sha256, superseded: false });

    // Another Project sees none of it; a bad name or a path is not a report.
    expect(((await get(source, "/projects/other/docs")) as DocsIndex).entries).toEqual([]);
    await expect(get(source, "/projects/other/doc", "path=report:number-trek")).rejects.toMatchObject({ code: "not_found" });
    await expect(get(source, "/projects/arcadia/doc", "path=report:../number-trek")).rejects.toMatchObject({ code: "not_found" });
  });

  it("shows a cut-off delivery as pending with no revision, and refuses to open it", async () => {
    const workspace = tempDir();
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-15T01:00:00Z"));
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: checkout("arcadia") });
    const worktree = checkout("arcadia");
    writeFileSync(join(worktree, "plan.md"), "# Plan\n");
    expect(() => deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: worktree, file: "plan.md", beforeWrite: () => { throw new Error("cut off"); } })).toThrow(/cut off/);
    const source = createLoopSource(api, { conversationsDir: tempDir(), assetsDir: join(workspace, "assets") });
    const index = (await get(source, "/projects/arcadia/docs")) as DocsIndex;
    expect(index.entries).toEqual([expect.objectContaining({ path: "report:plan", report: expect.objectContaining({ state: "pending", revision: null }) })]);
    await expect(get(source, "/projects/arcadia/doc", "path=report:plan")).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/pending/) });
  });

  it("without a workspace asset store, Docs lists no reports and says why it can't open one", async () => {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-15T01:00:00Z"));
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: checkout("arcadia") });
    const source = createLoopSource(api, { conversationsDir: tempDir() });
    expect(((await get(source, "/projects/arcadia/docs")) as DocsIndex).entries).toEqual([]);
    await expect(get(source, "/projects/arcadia/doc", "path=report:x")).rejects.toMatchObject({ code: "unavailable" });
  });
});
