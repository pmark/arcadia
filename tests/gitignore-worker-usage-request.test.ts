import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Issue #1763: the worker Claude usage diagnostic writes
 * `.arcadia/worker-claude-usage.request` (and earlier versions retained a
 * `.completed-<id>` sidecar) into the checkout. Only a host-local
 * `.git/info/exclude` hid them, so a fresh clone showed untracked files and
 * canonical settlement's clean-checkout assertion refused. The repository's own
 * `.gitignore` must ignore them. A scratch repository holding only this
 * `.gitignore` proves it without the host exclude.
 */
const gitignore = path.resolve(__dirname, "..", ".gitignore");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function scratchRepo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "arcadia-gitignore-"));
  roots.push(root);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const init = spawnSync("git", ["init", "-q", root], { encoding: "utf8", env });
  expect(init.status).toBe(0);
  copyFileSync(gitignore, path.join(root, ".gitignore"));
  mkdirSync(path.join(root, ".arcadia"), { recursive: true });
  return root;
}

function status(root: string): string {
  const result = spawnSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
  });
  expect(result.status).toBe(0);
  return result.stdout;
}

describe(".gitignore worker usage request metadata (Issue #1763)", () => {
  it("ignores the request slot and its completed sidecars, so the checkout stays clean", () => {
    const root = scratchRepo();
    writeFileSync(path.join(root, ".arcadia", "worker-claude-usage.request"), "{}\n");
    writeFileSync(path.join(root, ".arcadia", "worker-claude-usage.request.completed-0138-2d1436fa-7362-433b-a25a-1fe2affa4077"), "{}\n");
    expect(status(root)).toBe("?? .gitignore\n");
  });

  it("does not hide unrelated source under .arcadia", () => {
    const root = scratchRepo();
    for (const name of ["context-policy.json", "worker-claude-usage.md", "worker-claude-usage-grant.json", "worker-claude-usage.request.md"]) {
      writeFileSync(path.join(root, ".arcadia", name), "x\n");
    }
    mkdirSync(path.join(root, "nested", ".arcadia"), { recursive: true });
    writeFileSync(path.join(root, "nested", ".arcadia", "worker-claude-usage.request"), "x\n");
    const lines = status(root).split("\n").filter(Boolean).sort();
    expect(lines).toEqual([
      "?? .arcadia/context-policy.json",
      "?? .arcadia/worker-claude-usage-grant.json",
      "?? .arcadia/worker-claude-usage.md",
      "?? .arcadia/worker-claude-usage.request.md",
      "?? .gitignore",
      "?? nested/.arcadia/worker-claude-usage.request",
    ]);
  });
});
