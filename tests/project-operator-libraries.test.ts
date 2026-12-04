import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertProjectLibraryEntry, OperatorScriptContractError, pinnedAskSettlementLauncher, planAmendmentLauncher, validateOperatorScriptContract, type OperatorScriptDescriptor } from "../src/operatorActions/libraryContract.js";
import { discoverProjectOperatorLibraries, parseOperatorScriptKey } from "../src/operatorActions/projectLibraries.js";

const root = path.resolve(import.meta.dirname, "..");
const roots: string[] = [];
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const temp = (prefix: string) => { const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix))); roots.push(dir); return dir; };

function pinned(): OperatorScriptDescriptor {
  return {
    schema: "arcadia-operator-script-v1", id: "settle-demo-ask", script: "settle-demo-ask.sh", title: "Accept demo Ask", problem: "It waits.",
    desired_effect: "Settle it.", project: "demo", repeatable: false,
    agentAsk: { proposal: "demo-ask", intent: "decision", targetRef: null },
    agentAskSettlement: { schema: "arcadia-agent-ask-settlement-v1", project: "demo", proposalFingerprint: "a".repeat(64), requestId: "settle-demo-ask", disposition: "accepted", placement: null },
    authority: { does: ["Settle exactly demo-ask"], never_does: ["Merge"] }, success: { effect: "Settled", next: "Answer the Decision" }, failure: { effect: "Refused", next: "Read the receipt" }
  };
}
const reason = (run: () => unknown) => { try { run(); return null; } catch (error) { return error instanceof OperatorScriptContractError ? error.reason : String(error); } };

describe("library keys", () => {
  it("parses a bare Arcadia id and a <project>--<id> key, and nothing else", () => {
    expect(parseOperatorScriptKey("own-action")).toEqual({ project: null, id: "own-action" });
    expect(parseOperatorScriptKey("private-practice-now--settle-x-2026-10-19")).toEqual({ project: "private-practice-now", id: "settle-x-2026-10-19" });
    for (const bad of ["", "a---b", "--b", "a--", "a--b--c", "../x", "A--b", "a/b"]) expect(parseOperatorScriptKey(bad)).toBeNull();
  });
});

describe("the pinned Agent Ask settlement contract", () => {
  const launcher = pinnedAskSettlementLauncher("settle-demo-ask");
  it("accepts the exact shared launcher with a complete pin", () => {
    expect(reason(() => validateOperatorScriptContract(pinned(), "settle-demo-ask", launcher))).toBeNull();
  });
  it("refuses a bespoke script, a repeatable pin, a missing agentAsk, a Project mismatch and a placed rejection", () => {
    expect(reason(() => validateOperatorScriptContract(pinned(), "settle-demo-ask", launcher + "echo extra\n"))).toBe("AGENT_ASK_SETTLEMENT_RUNNER_REQUIRED");
    expect(reason(() => validateOperatorScriptContract({ ...pinned(), repeatable: true }, "settle-demo-ask", launcher))).toBe("INVALID_AGENT_ASK_SETTLEMENT");
    const noAsk = pinned(); delete noAsk.agentAsk;
    expect(reason(() => validateOperatorScriptContract(noAsk, "settle-demo-ask", launcher))).toBe("INVALID_AGENT_ASK_SETTLEMENT");
    expect(reason(() => validateOperatorScriptContract({ ...pinned(), project: "other" }, "settle-demo-ask", launcher))).toBe("INVALID_AGENT_ASK_SETTLEMENT");
    const placedRejection = pinned(); placedRejection.agentAskSettlement = { ...placedRejection.agentAskSettlement!, disposition: "rejected", placement: "top" };
    expect(reason(() => validateOperatorScriptContract(placedRejection, "settle-demo-ask", launcher))).toBe("INVALID_AGENT_ASK_SETTLEMENT");
    const short = pinned(); short.agentAskSettlement = { ...short.agentAskSettlement!, proposalFingerprint: "abc" };
    expect(reason(() => validateOperatorScriptContract(short, "settle-demo-ask", launcher))).toBe("INVALID_AGENT_ASK_SETTLEMENT");
  });
  it("refuses the shared launcher without a pin, an existing-Plan amendment pin and a complete-intent pin", () => {
    const unpinned = pinned(); delete unpinned.agentAskSettlement;
    expect(reason(() => validateOperatorScriptContract(unpinned, "settle-demo-ask", launcher))).toBe("AGENT_ASK_SETTLEMENT_RUNNER_REQUIRED");
    const amendment = pinned(); amendment.agentAsk = { proposal: "demo-ask", intent: "plan", targetRef: "plan/demo" };
    expect(reason(() => validateOperatorScriptContract(amendment, "settle-demo-ask", launcher))).toBe("PLAN_AMENDMENT_RUNNER_REQUIRED");
    const complete = pinned(); complete.agentAsk = { proposal: "demo-ask", intent: "complete", targetRef: "action/first" };
    expect(reason(() => validateOperatorScriptContract(complete, "settle-demo-ask", launcher))).toBe("INVALID_AGENT_ASK_SETTLEMENT");
  });
});

describe("a Project library entry's Ask scope", () => {
  /** A hand-written entry in Project demo's library that names an Ask by request id only. */
  const unpinnedScope = (extra: Partial<OperatorScriptDescriptor>): OperatorScriptDescriptor => {
    const d = { ...pinned(), id: "settle-other", script: "settle-other.sh", ...extra };
    delete d.agentAskSettlement;
    return d;
  };
  it("is only a pinned agentAskSettlement: a plain agentAsk or an agentAskRejections list is refused, whatever Project its Ask is in", () => {
    expect(reason(() => assertProjectLibraryEntry(pinned(), "demo"))).toBeNull();
    const plain = unpinnedScope({ agentAsk: { proposal: "other-project-ask", intent: "decision", targetRef: null } });
    expect(reason(() => validateOperatorScriptContract(plain, "settle-other", "#!/bin/sh\narcadia agent-ask settle --apply\n"))).toBeNull();
    expect(reason(() => assertProjectLibraryEntry(plain, "demo"))).toBe("UNSUPPORTED_PROJECT_ENTRY");
    const rejections = unpinnedScope({ agentAsk: undefined, agentAskRejections: { manifest: "m.json", sha256: "b".repeat(64), proposals: ["agentask_0123abcd"] } });
    expect(reason(() => assertProjectLibraryEntry(rejections, "demo"))).toBe("UNSUPPORTED_PROJECT_ENTRY");
  });
});

describe("Project library discovery and checking", () => {
  it("confines each Project to a library inside its own checkout and never lists Arcadia's twice", () => {
    const dir = temp("arcadia-discovery-");
    const arcadiaRepo = path.join(dir, "arcadia");
    const arcadia = path.join(arcadiaRepo, "artifacts/generated/operator-scripts");
    const alpha = path.join(dir, "alpha/artifacts/generated/operator-scripts");
    mkdirSync(arcadia, { recursive: true }); mkdirSync(alpha, { recursive: true });
    mkdirSync(path.join(dir, "escape/artifacts/generated"), { recursive: true });
    symlinkSync(alpha, path.join(dir, "escape/artifacts/generated/operator-scripts"), "dir");
    const env = { ARCADIA_OPERATOR_SCRIPT_PROJECT_LIBRARIES: JSON.stringify({ arcadia: arcadiaRepo, alpha: path.join(dir, "alpha"), escape: path.join(dir, "escape"), relative: "alpha", "Bad Slug": path.join(dir, "alpha") }) };
    expect(discoverProjectOperatorLibraries(arcadia, env)).toEqual({ libraries: [{ project: "alpha", path: alpha }], unavailable: null });
    expect(discoverProjectOperatorLibraries(arcadia, { ARCADIA_OPERATOR_SCRIPT_PROJECT_LIBRARIES: "off" }).libraries).toEqual([]);
  });

  it("checks only the entries a Project publishes, and fails a published entry that breaks the contract", () => {
    const repo = temp("arcadia-project-check-");
    const library = path.join(repo, "artifacts/generated/operator-scripts");
    mkdirSync(library, { recursive: true });
    const write = (d: OperatorScriptDescriptor, script: string) => { writeFileSync(path.join(library, `${d.id}.json`), JSON.stringify(d)); writeFileSync(path.join(library, d.script), script, { mode: 0o755 }); };
    write(pinned(), pinnedAskSettlementLauncher("settle-demo-ask"));
    write({ ...pinned(), id: "legacy", script: "legacy.sh", project: undefined, agentAskSettlement: undefined, agentAsk: undefined }, "#!/bin/sh\nexit 0\n");
    const check = () => spawnSync(process.execPath, ["--import", "tsx", path.join(root, "scripts/check-operator-scripts.ts"), "--project", "demo", repo], { encoding: "utf8" });
    let result = check();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ project: "demo", checked: 1, unpublished: 1, unpublishedIds: ["legacy"], failures: 0 });
    write({ ...pinned(), id: "broken", script: "broken.sh" }, "#!/bin/sh\narcadia agent-ask settle --apply\n");
    result = check();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split("\n")[0])).toMatchObject({ id: "demo--broken" });
  });

  it("refuses a published Project entry that would run a same-named Project file instead of Arcadia's runner", () => {
    const repo = temp("arcadia-project-runner-");
    const library = path.join(repo, "artifacts/generated/operator-scripts");
    mkdirSync(library, { recursive: true });
    const d = { ...pinned(), id: "amend-here", script: "amend-here.sh", agentAsk: undefined, agentAskSettlement: undefined, planAmendment: {} } as unknown as OperatorScriptDescriptor;
    writeFileSync(path.join(library, "amend-here.json"), JSON.stringify(d));
    writeFileSync(path.join(library, "amend-here.sh"), planAmendmentLauncher("amend-here"), { mode: 0o755 });
    const result = spawnSync(process.execPath, ["--import", "tsx", path.join(root, "scripts/check-operator-scripts.ts"), "--project", "demo", repo], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split("\n")[0])).toMatchObject({ id: "demo--amend-here", reason: "UNSUPPORTED_PROJECT_ENTRY" });
  });

  it("fails a published Project entry that names another Project's Ask by request id, through agentAsk or agentAskRejections", () => {
    const repo = temp("arcadia-project-cross-ask-");
    const library = path.join(repo, "artifacts/generated/operator-scripts");
    mkdirSync(library, { recursive: true });
    const write = (d: OperatorScriptDescriptor) => {
      writeFileSync(path.join(library, `${d.id}.json`), JSON.stringify(d));
      writeFileSync(path.join(library, d.script), "#!/bin/sh\narcadia agent-ask settle --apply\n", { mode: 0o755 });
    };
    write({ ...pinned(), id: "settle-other", script: "settle-other.sh", agentAskSettlement: undefined, agentAsk: { proposal: "other-project-ask", intent: "decision", targetRef: null } });
    write({ ...pinned(), id: "reject-others", script: "reject-others.sh", agentAskSettlement: undefined, agentAsk: undefined,
      agentAskRejections: { manifest: "m.json", sha256: "b".repeat(64), proposals: ["agentask_0123abcd"] } });
    const result = spawnSync(process.execPath, ["--import", "tsx", path.join(root, "scripts/check-operator-scripts.ts"), "--project", "demo", repo], { encoding: "utf8" });
    expect(result.status).toBe(1);
    const failures = result.stderr.trim().split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line) as { id: string; reason: string });
    expect(failures.map(({ id, reason: why }) => [id, why]).sort()).toEqual([
      ["demo--reject-others", "UNSUPPORTED_PROJECT_ENTRY"],
      ["demo--settle-other", "UNSUPPORTED_PROJECT_ENTRY"]
    ]);
  });
});

describe("the checking checkout's own repository", () => {
  const author = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test" };
  const git = (cwd: string, ...gitArgs: string[]) => { const r = spawnSync("git", gitArgs, { cwd, encoding: "utf8", env: { ...process.env, ...author } }); expect(r.status, r.stderr).toBe(0); };
  const spent = () => ({ ...pinned(), id: "standing-start", script: "standing-start.sh", project: "arcadia", agentAsk: undefined, agentAskSettlement: undefined, planAmendment: {} }) as unknown as OperatorScriptDescriptor;
  /** A git repository whose library holds a card that is valid in Arcadia's own library but forbidden to a Project's. */
  function repoWithCard(dir: string): string {
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q"); git(dir, "commit", "-q", "--allow-empty", "-m", "init");
    const library = path.join(dir, "artifacts/generated/operator-scripts");
    mkdirSync(library, { recursive: true });
    writeFileSync(path.join(library, "standing-start.json"), JSON.stringify(spent()));
    writeFileSync(path.join(library, "standing-start.sh"), planAmendmentLauncher("standing-start"), { mode: 0o755 });
    return dir;
  }
  /** A worktree of `primary` with its own empty library and a copy of the checker, run as `pnpm check:operator-scripts` runs it. */
  function checkFromWorktree(primary: string, registry: Record<string, string>, extraEnv: NodeJS.ProcessEnv = {}) {
    const worktree = path.join(path.dirname(primary), "wt");
    git(primary, "worktree", "add", "-q", "-b", "wt", worktree);
    mkdirSync(path.join(worktree, "artifacts/generated/operator-scripts"), { recursive: true });
    mkdirSync(path.join(worktree, "scripts"), { recursive: true });
    copyFileSync(path.join(root, "scripts/check-operator-scripts.ts"), path.join(worktree, "scripts/check-operator-scripts.ts"));
    symlinkSync(path.join(root, "src"), path.join(worktree, "src"), "dir");
    const result = spawnSync(process.execPath, ["--import", "tsx", path.join(worktree, "scripts/check-operator-scripts.ts")], { cwd: root, encoding: "utf8", env: { ...process.env, ...extraEnv, ARCADIA_OPERATOR_SCRIPT_PROJECT_LIBRARIES: JSON.stringify(registry) } });
    return { result, summary: JSON.parse(result.stdout) as { failures: number; projects: { project: string; failures: number }[]; ownRepositoryLibraries?: string[] } };
  }

  it("skips a registered Project's library in the same git repository, by git common directory, and reports its slug", () => {
    const primary = repoWithCard(path.join(temp("arcadia-own-repo-"), "primary"));
    const { result, summary } = checkFromWorktree(primary, { arcadia: primary });
    expect(result.status, result.stderr).toBe(0);
    expect(summary).toMatchObject({ failures: 0, projects: [], ownRepositoryLibraries: ["arcadia"] });
  });

  it("still judges the same card in another repository, whatever its slug, including a nested clone", () => {
    const base = temp("arcadia-other-repo-");
    const primary = repoWithCard(path.join(base, "primary"));
    const other = repoWithCard(path.join(base, "other"));
    const nested = repoWithCard(path.join(primary, "nested"));
    const { result, summary } = checkFromWorktree(primary, { arcadia: other, nested, own: primary });
    expect(result.status).toBe(1);
    expect(summary.ownRepositoryLibraries).toEqual(["own"]);
    expect(summary.projects.map(({ project, failures }) => [project, failures])).toEqual([["arcadia", 1], ["nested", 0]]); // the nested clone is judged, not skipped; its card names another Project, so it is merely unpublished
    expect(result.stderr).toContain("UNSUPPORTED_PROJECT_ENTRY");
  });

  it.each(["GIT_DIR", "GIT_COMMON_DIR"])("is not fooled by an inherited %s: an unrelated repository's library is still judged", (variable) => {
    const base = temp("arcadia-git-env-");
    const primary = repoWithCard(path.join(base, "primary"));
    const other = repoWithCard(path.join(base, "other"));
    const { result, summary } = checkFromWorktree(primary, { arcadia: other }, { [variable]: path.join(primary, ".git") });
    expect(result.status, result.stderr).toBe(1);
    expect(summary.ownRepositoryLibraries).toBeUndefined();
    expect(summary.projects).toMatchObject([{ project: "arcadia", failures: 1 }]);
  });

  it("names each skipped slug and its repository on stderr, not only in the JSON", () => {
    const primary = repoWithCard(path.join(temp("arcadia-skip-note-"), "primary"));
    const { result } = checkFromWorktree(primary, { arcadia: primary });
    expect(result.stderr).toContain(`skipped Project library arcadia (same repository: ${primary})`);
  });

  it("keeps the library under full Project rules when git cannot answer", () => {
    const primary = repoWithCard(path.join(temp("arcadia-no-git-"), "primary"));
    const noGit = temp("arcadia-no-git-path-");
    const { result, summary } = checkFromWorktree(primary, { arcadia: primary }, { PATH: noGit });
    expect(result.status).toBe(1);
    expect(summary.ownRepositoryLibraries).toBeUndefined();
    expect(summary.projects).toMatchObject([{ project: "arcadia", failures: 1 }]);
  });
});
