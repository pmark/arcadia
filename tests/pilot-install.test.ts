import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// install.sh's functions, loaded with ARCADIA_INSTALL_LIB=1 and run against
// fake gh/tailscale/arcadia commands, so each beta-walkthrough fix is checked
// without downloading anything (docs/pilot/walkthroughs/).
const installer = path.resolve(import.meta.dirname, "..", "install.sh");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pilot-install-"));
  mkdirSync(path.join(dir, "bin"));
  mkdirSync(path.join(dir, "home"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fake(name: string, body: string): void {
  const file = path.join(dir, "bin", name);
  writeFileSync(file, `#!/bin/bash\necho "${name} $*" >>"${dir}/calls.log"\n${body}\n`);
  chmodSync(file, 0o755);
}

function calls(): string[] {
  try { return readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n").filter(Boolean); } catch { return []; }
}

/** Runs `script` after loading install.sh's functions, with no terminal (an unattended install). */
function run(script: string, env: Record<string, string> = {}) {
  const home = path.join(dir, "home");
  const result = spawnSync("bash", ["-c", `
    set -euo pipefail
    ARCADIA_INSTALL_LIB=1 . "$INSTALLER"
    ARCADIA_HOME="$HOME/Arcadia"; WORKSPACE="$ARCADIA_HOME/workspace"; PORT=3031; APP_URL=""; YES="\${ARCADIA_YES:-0}"
    APP_ENV="$HOME/app.env"; REPO="$ARCADIA_HOME/arcadia"
    # No terminal in a test: what an unattended install sees.
    interactive() { return 1; }
    arcadia() { echo "arcadia $*" >>"${dir}/calls.log"; }
    seed_board() { :; }
    set_app_env() { echo "set_app_env $*" >>"${dir}/calls.log"; }
    m() { echo "m $*" >>"${dir}/calls.log"; }
    # Only the fake: never this Mac's real /Applications/Tailscale.app.
    tailscale_bin() { command -v tailscale || true; }
    ${script}
  `], {
    encoding: "utf8",
    env: { PATH: `${path.join(dir, "bin")}:/usr/bin:/bin`, HOME: home, INSTALLER: installer, ...env }
  });
  return { ...result, out: `${result.stdout}${result.stderr}` };
}

describe("install.sh: Tailscale in an unattended install", () => {
  beforeEach(() => {
    fake("tailscale", `case "$1" in status) echo '{"Self":{"DNSName":"mac.tailnet.ts.net."}}' ;; esac`);
    fake("node", `exec /usr/bin/env -i PATH=/usr/bin:/bin ${process.execPath} "$@"`);
  });

  it("leaves phone access off unless ARCADIA_TAILSCALE=1", () => {
    const result = run("node_json() { cat >/dev/null; echo mac.tailnet.ts.net; }; setup_tailscale", { ARCADIA_YES: "1" });
    expect(result.status, result.out).toBe(0);
    expect(result.out).toContain("left off in an unattended install");
    expect(calls().some((line) => line.startsWith("tailscale serve"))).toBe(false);
  });

  it("serves the port when ARCADIA_TAILSCALE=1 says so", () => {
    const result = run("node_json() { cat >/dev/null; echo mac.tailnet.ts.net; }; setup_tailscale", { ARCADIA_YES: "1", ARCADIA_TAILSCALE: "1" });
    expect(result.status, result.out).toBe(0);
    expect(calls(), result.out).toContain("tailscale serve --bg --https=3031 http://127.0.0.1:3031");
    expect(calls()).toContain("set_app_env ARCADIA_ALLOW_HOSTS mac.tailnet.ts.net");
  });
});

describe("install.sh: a practice repository when there is no project", () => {
  function fakeGh(repoExists: boolean): void {
    fake("gh", `
      case "$1 $2" in
        "auth status") exit 0 ;;
        "api user") echo tester ;;
        "repo view") ${repoExists ? "exit 0" : "exit 1"} ;;
        "repo create") exit 0 ;;
        "repo clone") git init -q "$4"; exit 0 ;;
      esac`);
  }

  it("makes, clones and registers one with ARCADIA_PRACTICE_REPO=1", () => {
    fakeGh(false);
    const result = run(`register_projects; echo "PRACTICE=$PRACTICE_DIR"`, { ARCADIA_YES: "1", ARCADIA_PRACTICE_REPO: "1" });
    expect(result.status, result.out).toBe(0);
    const home = path.join(dir, "home");
    expect(calls()).toContain("gh repo create tester/arcadia-practice --private --add-readme --description Practice repository for trying Arcadia");
    expect(calls()).toContain(`gh repo clone tester/arcadia-practice ${home}/Arcadia/practice -- --quiet`);
    expect(result.out).toContain(`PRACTICE=${home}/Arcadia/practice`);
    // register_one resolves the folder and registers it by its folder name.
    expect(calls().some((line) => line.startsWith("arcadia loop register practice ") && line.includes("--title practice")), calls().join("\n")).toBe(true);
  });

  it("reuses the repository already on GitHub instead of creating another", () => {
    fakeGh(true);
    const result = run("register_projects", { ARCADIA_YES: "1", ARCADIA_PRACTICE_REPO: "1" });
    expect(result.status, result.out).toBe(0);
    expect(calls().some((line) => line.startsWith("gh repo create"))).toBe(false);
    expect(calls().some((line) => line.startsWith("gh repo clone tester/arcadia-practice"))).toBe(true);
  });

  it("never touches GitHub in an unattended install without ARCADIA_PRACTICE_REPO=1", () => {
    fakeGh(false);
    const result = run("register_projects", { ARCADIA_YES: "1" });
    expect(result.status, result.out).toBe(0);
    expect(calls().some((line) => line.startsWith("gh "))).toBe(false);
    expect(result.out).toContain("No projects yet");
  });

  it("is not offered when a project folder was given", () => {
    fakeGh(false);
    const project = path.join(dir, "home", "proj");
    mkdirSync(project);
    spawnSync("git", ["init", "-q", project]);
    const result = run("register_projects", { ARCADIA_YES: "1", ARCADIA_PRACTICE_REPO: "1", ARCADIA_PROJECTS: project });
    expect(result.status, result.out).toBe(0);
    expect(calls().some((line) => line.startsWith("gh "))).toBe(false);
    expect(calls().some((line) => line.startsWith("arcadia loop register proj "))).toBe(true);
  });
});

describe("install.sh: the first Focus Board", () => {
  it("has a first step per project, but none for a fork used to contribute upstream", () => {
    const result = run(`
      eval "$(sed -n '/^seed_board() {/,/^}/p' "$INSTALLER")"
      mkdir -p "$REPO" "$WORKSPACE/loop/projects"
      for p in own fork; do
        git init -q "$HOME/$p"
        printf '{"slug":"%s","repoPath":"%s"}' "$p" "$HOME/$p" >"$WORKSPACE/loop/projects/$p.json"
      done
      git -C "$HOME/own" config remote.origin.gh-resolved base
      git -C "$HOME/fork" config remote.upstream.gh-resolved base
      m() { shift 3; "${process.execPath}" "$@"; }
      # "loop status --json" as it prints: it names no folders. "loop board import <file>" keeps the file.
      arcadia() {
        if [ "$2" = status ]; then echo '{"projects":[{"slug":"own","title":"Own"},{"slug":"fork","title":"Fork"}]}'
        else cp "$4" "${dir}/board.json"; fi
      }
      seed_board
    `);
    expect(result.status, result.out).toBe(0);
    const board = JSON.parse(readFileSync(path.join(dir, "board.json"), "utf8")) as { projects: { slug: string }[]; steps: { code: string }[] };
    expect(board.projects.map((p) => p.slug)).toEqual(["own", "fork"]);
    expect(board.steps.map((s) => s.code)).toEqual(["OWN-1"]);
  });
});
