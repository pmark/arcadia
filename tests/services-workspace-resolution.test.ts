import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Issue #1686: scripts/restart-services-impl.sh (hash-pinned, so untouched) falls back to a built-in default workspace
 * path that does not exist on this host. The services adapter must resolve the workspace the way Arcadia does or
 * refuse, never guess. Everything here runs stubs: `pnpm` stands in for the arcadia CLI, the implementation is a stub,
 * and nothing reaches launchd, the real restart script or a real workspace.
 */
const scripts = path.resolve(__dirname, "..", "scripts");
const lib = path.join(scripts, "lib", "configured-workspace.sh");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function scratch(): string {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "arcadia-ws-resolution-")));
  roots.push(root);
  return root;
}

function stub(file: string, body: string): void {
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

/** A bin directory whose `pnpm` prints `output` (and exits `status`) for any call, recording its arguments. */
function fakeArcadia(root: string, output: string, status = 0) {
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const calls = path.join(root, "pnpm.calls");
  const canned = path.join(root, "pnpm.out");
  writeFileSync(canned, output);
  stub(path.join(bin, "pnpm"), `echo "$*" >> "${calls}"\ncat "${canned}"\nexit ${status}`);
  stub(path.join(bin, "uname"), "echo Darwin");
  return { bin, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : "") };
}

function resolveWith(output: string, status = 0): { stdout: string; status: number | null; calls: string } {
  const root = scratch();
  const fake = fakeArcadia(root, output, status);
  const result = spawnSync("bash", ["-c", `source "${lib}"; configured_workspace "${root}"`], {
    encoding: "utf8",
    env: { PATH: `${fake.bin}:/usr/bin:/bin`, HOME: root }
  });
  return { stdout: result.stdout, status: result.status, calls: fake.calls() };
}

describe("configured_workspace (Issue #1686)", () => {
  it("asks Arcadia's own resolution and prints the workspace it reports", () => {
    const root = scratch();
    const workspace = path.join(root, "configured");
    mkdirSync(workspace);
    const fake = fakeArcadia(root, JSON.stringify({ ok: true, data: { source: "user config", workspacePath: workspace } }, null, 2));
    const result = spawnSync("bash", ["-c", `source "${lib}"; configured_workspace "${root}"`], {
      encoding: "utf8",
      env: { PATH: `${fake.bin}:/usr/bin:/bin`, HOME: root }
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${workspace}\n`);
    expect(fake.calls()).toBe("-s arcadia workspace resolve --json\n");
  });

  it("prints nothing for a missing directory, no resolved path, a null path or a failing CLI, and still exits 0", () => {
    for (const [output, status] of [
      [JSON.stringify({ data: { workspacePath: "/nonexistent/arcadia-workspace-1686" } }), 0],
      [JSON.stringify({ data: { workspacePath: null } }), 0],
      ["not json", 0],
      ["", 1]
    ] as const) {
      const result = resolveWith(output, status);
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("");
    }
  });
});

describe("services.sh without ARCADIA_WORKSPACE (Issue #1686)", () => {
  function run(action: "restart" | "status", env: Record<string, string>, workspaceJson: string) {
    const root = scratch();
    const fake = fakeArcadia(root, workspaceJson);
    const calls = path.join(root, "impl.calls");
    const impl = path.join(root, "impl.sh");
    // The default the real implementation declares is a path that does not exist; a stub that reports it must not steer status.
    stub(impl, `echo "$1" >> "${calls}"\nif [[ "$1" == "status" ]]; then echo "worker: stopped"; fi\nexit 0`);
    const clean: NodeJS.ProcessEnv = { PATH: `${fake.bin}:/usr/bin:/bin`, HOME: root, ARCADIA_RESTART_SCRIPT: impl, ARCADIA_ALLOW_NONMAIN_CHECKOUT: "test", ARCADIA_DASHBOARD_WARM: "0", ...env };
    const result = spawnSync("bash", [path.join(scripts, "services.sh"), action], { encoding: "utf8", env: clean });
    return { result, implCalls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [], root };
  }

  it("refuses restart, never reaches the implementation, and hints at the workspace Arcadia resolves", () => {
    const hint = scratch();
    const { result, implCalls } = run("restart", {}, JSON.stringify({ data: { workspacePath: hint } }, null, 2));
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("ARCADIA_WORKSPACE is not set");
    expect(result.stderr).toContain(`ARCADIA_WORKSPACE=${hint} scripts/services.sh restart`);
    expect(implCalls).toEqual([]);
  });

  it("still refuses restart, with a placeholder, when Arcadia resolves nothing", () => {
    const { result, implCalls } = run("restart", {}, "");
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("ARCADIA_WORKSPACE=<live workspace>");
    expect(implCalls).toEqual([]);
  });

  it("reaches the implementation for restart once ARCADIA_WORKSPACE is set", () => {
    const workspace = scratch();
    const { result, implCalls } = run("restart", { ARCADIA_WORKSPACE: workspace }, "");
    expect(result.stderr).not.toContain("ARCADIA_WORKSPACE is not set");
    expect(implCalls[0]).toBe("restart");
  });

  it("reports status without ARCADIA_WORKSPACE and without reading the implementation's default", () => {
    const { result, implCalls } = run("status", {}, "");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("worker: stopped");
    expect(implCalls).toEqual(["status"]);
  });
});
