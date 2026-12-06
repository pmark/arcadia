import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bridgeCompletionDependencies } from "../src/sessions/completionValidation.js";

/**
 * Issue #1679: the completion and replay dependency bridge skipped every glob
 * `pnpm-workspace.yaml` member, so a dependency installed only in an
 * `apps/*` member never reached named-test validation.
 */
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

interface Layout {
  workspaceYaml: string;
  /** Members (relative) that have an installed `node_modules/dep`; each also gets a package.json. */
  installed: string[];
  /** Directories that exist in the materialized source (package.json written for each). */
  sourceMembers: string[];
  /** Extra dependency-root directories without an installed tree. */
  bare?: string[];
}

function build(layout: Layout) {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "arcadia-bridge-glob-")));
  roots.push(base);
  const dependencyRoot = path.join(base, "deps");
  const source = path.join(base, "source");
  const scratch = path.join(base, "scratch");
  for (const dir of [dependencyRoot, source, scratch]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dependencyRoot, "pnpm-workspace.yaml"), layout.workspaceYaml);
  const store = path.join(dependencyRoot, "node_modules", ".pnpm", "dep@1.0.0", "node_modules", "dep");
  mkdirSync(store, { recursive: true });
  writeFileSync(path.join(store, "index.js"), "module.exports = 1;\n");
  for (const member of layout.installed) {
    mkdirSync(path.join(dependencyRoot, member, "node_modules"), { recursive: true });
    writeFileSync(path.join(dependencyRoot, member, "package.json"), "{}\n");
    symlinkSync(store, path.join(dependencyRoot, member, "node_modules", "dep"));
  }
  for (const member of layout.bare ?? []) {
    mkdirSync(path.join(dependencyRoot, member), { recursive: true });
    writeFileSync(path.join(dependencyRoot, member, "package.json"), "{}\n");
  }
  for (const member of layout.sourceMembers) mkdirSync(path.join(source, member), { recursive: true });
  const readable = bridgeCompletionDependencies(dependencyRoot, source, scratch, []);
  const bridged = (member: string) => path.join(source, member, "node_modules", "dep");
  return { source, scratch, readable, bridged };
}

describe("completion dependency bridge: glob workspace members (Issue #1679)", () => {
  it("bridges a dependency installed only in an apps/* member", () => {
    const { bridged, source } = build({
      workspaceYaml: "packages:\n  - apps/*\n",
      installed: ["apps/web"],
      sourceMembers: ["apps/web"]
    });
    expect(existsSync(path.join(bridged("apps/web"), "index.js"))).toBe(true);
    expect(lstatSync(path.join(source, "apps/web/node_modules")).isSymbolicLink()).toBe(true);
  });

  it("expands every matching member of a single-segment glob and ignores non-matching directories", () => {
    const { bridged, source } = build({
      workspaceYaml: "packages:\n  - 'apps/*'\n  - \"packages/*\"\n",
      installed: ["apps/web", "apps/admin", "packages/core", "tools/other"],
      sourceMembers: ["apps/web", "apps/admin", "packages/core", "tools/other"]
    });
    for (const member of ["apps/web", "apps/admin", "packages/core"]) expect(existsSync(bridged(member))).toBe(true);
    expect(existsSync(path.join(source, "tools/other/node_modules"))).toBe(false);
  });

  it("honours a negated pattern", () => {
    const { bridged } = build({
      workspaceYaml: "packages:\n  - apps/*\n  - '!apps/legacy'\n",
      installed: ["apps/web", "apps/legacy"],
      sourceMembers: ["apps/web", "apps/legacy"]
    });
    expect(existsSync(bridged("apps/web"))).toBe(true);
    expect(existsSync(bridged("apps/legacy"))).toBe(false);
  });

  it("supports ** for nested members and never expands into node_modules or dot directories", () => {
    const { bridged, source } = build({
      workspaceYaml: "packages:\n  - libs/**\n",
      installed: ["libs/a", "libs/group/b", "libs/node_modules/c", "libs/.hidden/d"],
      sourceMembers: ["libs/a", "libs/group/b", "libs/node_modules/c", "libs/.hidden/d"]
    });
    expect(existsSync(bridged("libs/a"))).toBe(true);
    expect(existsSync(bridged("libs/group/b"))).toBe(true);
    expect(existsSync(path.join(source, "libs/node_modules/c/node_modules"))).toBe(false);
    expect(existsSync(path.join(source, "libs/.hidden/d/node_modules"))).toBe(false);
  });

  it("still bridges a member that has no matching directory in the candidate by skipping it, not failing", () => {
    const { source } = build({
      workspaceYaml: "packages:\n  - apps/*\n",
      installed: ["apps/web"],
      sourceMembers: []
    });
    expect(existsSync(path.join(source, "apps"))).toBe(false);
  });

  it("keeps plain members working and refuses a parent-directory glob", () => {
    const { bridged, source } = build({
      workspaceYaml: "packages:\n  - apps/web\n  - ../*\n",
      installed: ["apps/web"],
      sourceMembers: ["apps/web"]
    });
    expect(existsSync(bridged("apps/web"))).toBe(true);
    expect(readdirSync(path.dirname(source)).sort()).toEqual(["deps", "scratch", "source"]);
  });
});
