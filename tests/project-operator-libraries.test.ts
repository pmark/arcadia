import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertProjectLibraryEntry, OperatorScriptContractError, pinnedAskSettlementLauncher, planAmendmentLauncher, validateOperatorScriptContract, type OperatorScriptDescriptor } from "../src/operatorActions/libraryContract.js";
import { discoverProjectOperatorLibraries, isArcadiaProjectLibrary, parseOperatorScriptKey } from "../src/operatorActions/projectLibraries.js";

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
  it("recognizes Arcadia's primary checkout from a linked worktree without exempting adopter libraries", () => {
    const dir = temp("arcadia-library-worktree-");
    const primary = path.join(dir, "primary");
    const candidate = path.join(dir, "candidate");
    const adopter = path.join(dir, "adopter");
    mkdirSync(primary); mkdirSync(adopter);
    const git = (cwd: string, ...args: string[]) => {
      const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.test" } });
      expect(result.status, result.stderr).toBe(0);
    };
    git(primary, "init", "-q");
    git(primary, "commit", "--allow-empty", "-qm", "fixture");
    git(primary, "worktree", "add", "--detach", candidate);
    git(adopter, "init", "-q");
    const library = (repo: string) => {
      const result = path.join(repo, "artifacts/generated/operator-scripts");
      mkdirSync(result, { recursive: true });
      return result;
    };
    const own = library(primary), linked = library(candidate), other = library(adopter);
    expect(isArcadiaProjectLibrary("arcadia", own, linked)).toBe(true);
    expect(isArcadiaProjectLibrary("adopter", own, linked)).toBe(false);
    expect(isArcadiaProjectLibrary("arcadia", other, linked)).toBe(false);
  });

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
