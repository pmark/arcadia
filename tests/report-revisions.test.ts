/**
 * Draft reports kept as verified revisions in the workspace
 * (src/assets/reportRevisions.ts): delivered from a worktree, opened after it
 * is gone, from the store and from a fresh checkout's project context.
 */
import { afterEach, describe, expect, it } from "vitest";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Command } from "commander";
import {
  ReportError,
  deliverReport,
  listReports,
  openReport,
  readLocalReport,
  reportHistory,
  reportState
} from "../src/assets/reportRevisions.js";
import { registerDraftReportCommands } from "../src/commands/draftReport.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = (prefix = "report-rev-") => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temporary.push(dir);
  return dir;
};

/** A checkout of a Project: PROJECT.md with its slug, a .git marker and the repository's context policy. */
function checkout(slug: string): string {
  const repo = temp("report-checkout-");
  writeFileSync(path.join(repo, "PROJECT.md"), `---\narcadia: v1\nslug: ${slug}\n---\n# ${slug}\n`);
  mkdirSync(path.join(repo, ".git"));
  mkdirSync(path.join(repo, ".arcadia"));
  writeFileSync(path.join(repo, ".arcadia", "context-policy.json"), JSON.stringify({ denied_context_paths: ["tmp/", "*.log", ".env", ".env.*"] }));
  return repo;
}

const REPORT = "# Number Trek design\n\nA synthetic draft: café ☕, a BOM-free UTF-8 report.\n";

function refusal(fn: () => unknown): ReportError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ReportError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

/** Runs `arcadia report <args>` in-process from dir, as a fresh checkout would; returns stdout bytes, stderr and exit code. */
async function cli(dir: string, args: string[]): Promise<{ stdout: Buffer; stderr: string; code: number }> {
  const program = new Command();
  program.exitOverride();
  registerDraftReportCommands(program.command("report"));
  const chunks: Buffer[] = [];
  let stderr = "";
  const out = process.stdout.write.bind(process.stdout);
  const err = process.stderr.write.bind(process.stderr);
  const before = process.env.ARCADIA_INVOKED_FROM;
  const code = process.exitCode;
  process.exitCode = 0;
  process.env.ARCADIA_INVOKED_FROM = dir;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(Buffer.from(chunk));
    return true;
  });
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += chunk.toString();
    return true;
  });
  try {
    await program.parseAsync(["node", "arcadia", "report", ...args]);
    return { stdout: Buffer.concat(chunks), stderr, code: Number(process.exitCode ?? 0) };
  } finally {
    process.stdout.write = out;
    process.stderr.write = err;
    process.exitCode = code;
    if (before === undefined) delete process.env.ARCADIA_INVOKED_FROM;
    else process.env.ARCADIA_INVOKED_FROM = before;
  }
}

describe("draft reports in the workspace", () => {
  it("keeps an untracked report after its worktree is gone; a fresh checkout opens the same bytes and revision", async () => {
    const workspace = temp("report-ws-");
    const worktree = checkout("arcadia");
    mkdirSync(path.join(worktree, "docs", "drafts"), { recursive: true });
    writeFileSync(path.join(worktree, "docs", "drafts", "number-trek-design.md"), REPORT);

    expect(reportState(workspace, "arcadia", "number-trek-design", readLocalReport(worktree, "docs/drafts/number-trek-design.md")).state).toBe("local");
    const first = deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: worktree, file: "docs/drafts/number-trek-design.md", now: new Date("2026-12-15T10:00:00Z") });
    expect(first).toMatchObject({ created: true, name: "number-trek-design", revision: { number: 1, supersedes: null, source: "docs/drafts/number-trek-design.md" } });
    // Retrying the same bytes is one entry.
    const again = deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: worktree, file: "docs/drafts/number-trek-design.md" });
    expect(again.created).toBe(false);
    expect(again.revision).toEqual(first.revision);
    expect(reportHistory(workspace, "arcadia", "number-trek-design")).toHaveLength(1);
    expect(reportState(workspace, "arcadia", "number-trek-design", readLocalReport(worktree, "docs/drafts/number-trek-design.md")).state).toBe("available");

    // The source and its worktree go away.
    rmSync(worktree, { recursive: true, force: true });
    const opened = openReport(workspace, "arcadia", "number-trek-design");
    expect(opened.bytes.equals(Buffer.from(REPORT))).toBe(true);
    expect(opened.revision.sha256).toBe(first.revision.sha256);

    // A fresh checkout of the same Project, through its project context.
    const fresh = checkout("arcadia");
    const printed = await cli(fresh, ["open", "number-trek-design", "--workspace", workspace]);
    expect(printed.code).toBe(0);
    expect(printed.stdout.equals(Buffer.from(REPORT))).toBe(true);
    expect(printed.stderr).toContain(`revision 1 (sha256:${first.revision.sha256.slice(0, 12)})`);
    const json = JSON.parse((await cli(fresh, ["open", "number-trek-design", "--workspace", workspace, "--json"])).stdout.toString()) as { revision: { number: number; sha256: string }; markdown: string };
    expect(json.revision).toMatchObject({ number: 1, sha256: first.revision.sha256 });
    expect(json.markdown).toBe(REPORT);
    const listed = JSON.parse((await cli(fresh, ["list", "--workspace", workspace, "--json"])).stdout.toString()) as { name: string; state: string; title: string }[];
    expect(listed).toEqual([expect.objectContaining({ name: "number-trek-design", state: "available", title: "Number Trek design" })]);
  });

  it("delivers from the CLI once on retry, and a correction supersedes the old revision with history kept", async () => {
    const workspace = temp("report-ws-");
    const worktree = checkout("arcadia");
    writeFileSync(path.join(worktree, "draft-plan.md"), "# Draft plan\n\nOne.\n");
    const d1 = await cli(worktree, ["deliver", "draft-plan.md", "--workspace", workspace]);
    expect(d1.stdout.toString()).toMatch(/Delivered draft-plan revision 1/);
    const d2 = await cli(worktree, ["deliver", "draft-plan.md", "--workspace", workspace]);
    expect(d2.stdout.toString()).toMatch(/already has these bytes; nothing new|already has these bytes/);
    expect(reportHistory(workspace, "arcadia", "draft-plan")).toHaveLength(1);

    writeFileSync(path.join(worktree, "draft-plan.md"), "# Draft plan\n\nOne, corrected.\n");
    expect(JSON.parse((await cli(worktree, ["check", "draft-plan.md", "--workspace", workspace, "--json"])).stdout.toString())).toMatchObject({ state: "stale" });
    const d3 = await cli(worktree, ["deliver", "draft-plan.md", "--workspace", workspace]);
    expect(d3.stdout.toString()).toMatch(/revision 2 .*superseding revision 1/);
    const history = reportHistory(workspace, "arcadia", "draft-plan");
    expect(history.map((r) => [r.number, r.supersedes])).toEqual([[1, null], [2, 1]]);
    expect(openReport(workspace, "arcadia", "draft-plan").markdown).toContain("corrected");
    const old = openReport(workspace, "arcadia", "draft-plan", 1);
    expect(old).toMatchObject({ superseded: true, markdown: "# Draft plan\n\nOne.\n" });
    const oldCli = await cli(worktree, ["open", "draft-plan", "--revision", "1", "--workspace", workspace]);
    expect(oldCli.stdout.toString()).toBe("# Draft plan\n\nOne.\n");
    expect(oldCli.stderr).toContain("superseded by a later revision");
    // Nothing was written into the checkout: the drafts live only in the workspace.
    expect(readdirSync(worktree).sort()).toEqual([".arcadia", ".git", "PROJECT.md", "draft-plan.md"]);
  });

  it("refuses excluded files, traversal and symlink escapes", () => {
    const workspace = temp("report-ws-");
    const repo = checkout("arcadia");
    const deliver = (file: string) => deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: repo, file });
    // Excluded by the repository's context policy, or never delivered.
    mkdirSync(path.join(repo, "tmp"));
    writeFileSync(path.join(repo, "tmp", "scratch.md"), "# scratch\n");
    expect(refusal(() => deliver("tmp/scratch.md")).message).toMatch(/excluded by the repository's context policy \(tmp\/\)/);
    mkdirSync(path.join(repo, "node_modules", "pkg"), { recursive: true });
    writeFileSync(path.join(repo, "node_modules", "pkg", "README.md"), "# pkg\n");
    expect(refusal(() => deliver("node_modules/pkg/README.md")).message).toMatch(/excluded/);
    writeFileSync(path.join(repo, ".git", "notes.md"), "# git\n");
    expect(refusal(() => deliver(".git/notes.md")).message).toMatch(/excluded/);
    writeFileSync(path.join(repo, "notes.txt"), "not markdown");
    expect(refusal(() => deliver("notes.txt")).message).toMatch(/not a Markdown/);
    writeFileSync(path.join(repo, "binary.md"), Buffer.from([0xff, 0xfe, 0x00]));
    expect(refusal(() => deliver("binary.md")).message).toMatch(/not UTF-8/);
    // Traversal out of the checkout.
    const outside = temp("report-outside-");
    writeFileSync(path.join(outside, "secret.md"), "# secret\n");
    expect(refusal(() => deliver(`../${path.basename(outside)}/secret.md`)).message).toMatch(/outside the checkout/);
    expect(refusal(() => deliver(path.join(outside, "secret.md"))).message).toMatch(/outside the checkout/);
    // A link to a file outside, and a linked folder leading out.
    symlinkSync(path.join(outside, "secret.md"), path.join(repo, "link.md"));
    expect(refusal(() => deliver("link.md")).message).toMatch(/is a link/);
    symlinkSync(outside, path.join(repo, "linked"));
    expect(refusal(() => deliver("linked/secret.md")).message).toMatch(/leads out of the checkout/);
    // Nothing reached the store.
    expect(existsSync(path.join(workspace, "assets", "arcadia", "drafts"))).toBe(false);
    expect(listReports(workspace, "arcadia")).toEqual([]);
  });

  it("refuses the wrong project both ways", async () => {
    const workspace = temp("report-ws-");
    const alpha = checkout("alpha");
    writeFileSync(path.join(alpha, "design.md"), "# Alpha design\n");
    expect(refusal(() => deliverReport({ workspacePath: workspace, project: "beta", repoRoot: alpha, file: "design.md" })).message).toMatch(/belongs to alpha, not beta/);
    deliverReport({ workspacePath: workspace, project: "alpha", repoRoot: alpha, file: "design.md" });
    // Another Project's checkout can't see alpha's report.
    const beta = checkout("beta");
    const fromBeta = await cli(beta, ["open", "design", "--workspace", workspace]);
    expect(fromBeta.code).toBe(1);
    expect(fromBeta.stdout.length).toBe(0);
    expect(fromBeta.stderr).toMatch(/No report design in beta/);
    expect(listReports(workspace, "beta")).toEqual([]);
    expect(refusal(() => openReport(workspace, "../alpha", "design")).message).toMatch(/Not a Project slug/);
    expect(refusal(() => openReport(workspace, "alpha", "../design")).message).toMatch(/Not a report name/);
  });

  it("says missing when the stored bytes are gone or changed, and never opens them", () => {
    const workspace = temp("report-ws-");
    const repo = checkout("arcadia");
    writeFileSync(path.join(repo, "design.md"), REPORT);
    const done = deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: repo, file: "design.md" });
    const blob = path.join(workspace, "assets", "arcadia", "drafts", "design", `${done.revision.sha256}.md`);
    writeFileSync(blob, "# tampered\n");
    expect(refusal(() => openReport(workspace, "arcadia", "design"))).toMatchObject({ code: "missing", message: expect.stringMatching(/don't match its hash/) });
    unlinkSync(blob);
    expect(refusal(() => openReport(workspace, "arcadia", "design"))).toMatchObject({ code: "missing", message: expect.stringMatching(/bytes are missing/) });
    expect(listReports(workspace, "arcadia")).toEqual([expect.objectContaining({ name: "design", state: "missing" })]);
    // Delivering the same bytes again restores them under the same revision: still one entry.
    const restored = deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: repo, file: "design.md" });
    expect(restored).toMatchObject({ created: false, revision: { number: 1 } });
    expect(openReport(workspace, "arcadia", "design").bytes.equals(Buffer.from(REPORT))).toBe(true);
    expect(reportHistory(workspace, "arcadia", "design")).toHaveLength(1);
  });

  it("an interrupted upload stays pending, can't be opened, and a retry completes it as one entry", async () => {
    const workspace = temp("report-ws-");
    const repo = checkout("arcadia");
    writeFileSync(path.join(repo, "design.md"), REPORT);
    expect(() =>
      deliverReport({
        workspacePath: workspace,
        project: "arcadia",
        repoRoot: repo,
        file: "design.md",
        beforeWrite: () => {
          throw new Error("connection lost");
        }
      })
    ).toThrow(/connection lost/);
    expect(listReports(workspace, "arcadia")).toEqual([expect.objectContaining({ name: "design", state: "pending", latest: null })]);
    expect(refusal(() => openReport(workspace, "arcadia", "design"))).toMatchObject({ code: "pending" });
    const fresh = checkout("arcadia");
    const tried = await cli(fresh, ["open", "design", "--workspace", workspace]);
    expect(tried).toMatchObject({ code: 3 });
    expect(tried.stdout.length).toBe(0);
    expect(tried.stderr).toMatch(/pending/);
    // A torn ledger line from a crash mid-append is skipped, not fatal.
    appendFileSync(path.join(workspace, "assets", "arcadia", "drafts", "design", "ledger.jsonl"), '{"event":"avail');
    const done = deliverReport({ workspacePath: workspace, project: "arcadia", repoRoot: repo, file: "design.md" });
    expect(done).toMatchObject({ created: true, revision: { number: 1 } });
    expect(reportHistory(workspace, "arcadia", "design")).toHaveLength(1);
    expect(reportState(workspace, "arcadia", "design").state).toBe("available");
    const ledger = readFileSync(path.join(workspace, "assets", "arcadia", "drafts", "design", "ledger.jsonl"), "utf8").split("\n").filter(Boolean);
    expect(ledger.filter((line) => line.includes('"event":"available"'))).toHaveLength(1);
    expect(readdirSync(path.join(workspace, "assets", "arcadia", "drafts", "design")).filter((f) => f.endsWith(".part"))).toEqual([]);
  });
});
