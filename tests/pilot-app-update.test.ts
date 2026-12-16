import { spawn, spawnSync, execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/pilot/arcadia-app.sh, run from a throwaway checkout on a beta branch
// with a fake `mise`, so no real app, build or service is involved.
let dir: string;
let remote: string;
let repo: string;
const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "pilot-app-")));
  remote = path.join(dir, "remote");
  repo = path.join(dir, "repo");
  mkdirSync(path.join(dir, "bin"));
  git(dir, "init", "--bare", "-b", "beta", remote);
  git(dir, "clone", remote, repo);
  for (const [key, value] of [["user.email", "t@example.com"], ["user.name", "T"]]) git(repo, "config", key, value);
  git(repo, "checkout", "-B", "beta");
  mkdirSync(path.join(repo, "scripts", "pilot"), { recursive: true });
  mkdirSync(path.join(repo, "apps", "web", "dist"), { recursive: true });
  cpSync(path.resolve(import.meta.dirname, "..", "scripts", "pilot", "arcadia-app.sh"), path.join(repo, "scripts", "pilot", "arcadia-app.sh"));
  writeFileSync(path.join(repo, ".gitignore"), "dist\n");
  writeFileSync(path.join(repo, "apps", "web", "dist", "index.html"), "built");
  writeFileSync(path.join(repo, "version"), "1\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-m", "one");
  git(repo, "push", "-u", "origin", "beta");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function mise(serveBody: string): void {
  const file = path.join(dir, "bin", "mise");
  writeFileSync(file, `#!/bin/bash
case "$*" in
  *"loop serve"*) echo "serve version=$(cat version) channel=\${ARCADIA_APP_CHANNEL:-none}\${ARCADIA_APP_SELF_RESTART:+ self}" >>"${dir}/calls.log"
${serveBody} ;;
  *) echo "$*" >>"${dir}/calls.log" ;;
esac
`);
  chmodSync(file, 0o755);
}
const env = (extra: Record<string, string> = {}) => ({ PATH: `${path.join(dir, "bin")}:/usr/bin:/bin`, HOME: dir, ARCADIA_APP_MIN_RUN: "0", ...extra });
const serves = () => (existsSync(path.join(dir, "calls.log")) ? readFileSync(path.join(dir, "calls.log"), "utf8").split("\n").filter((line) => line.startsWith("serve ")) : []);
const script = () => path.join(repo, "scripts", "pilot", "arcadia-app.sh");
/** Promotes version 2 to beta from another clone. */
const promote = `git clone -q "$REMOTE" "$TMP/other" && (cd "$TMP/other" && echo 2 >version && git -c user.email=t@example.com -c user.name=T commit -qam two && git push -q)`;

describe("arcadia-app serve", () => {
  it("updates and starts again when the app asks for the version just promoted, then stops when the app does", () => {
    mise(`if [ "$(cat version)" = 1 ]; then ${promote}; exit 75; fi; exit 0`);
    const result = spawnSync("/bin/bash", [script(), "serve"], { encoding: "utf8", env: env({ REMOTE: remote, TMP: dir, ARCADIA_APP_SELF_RESTART: "1" }), timeout: 60_000 });
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    expect(serves()).toEqual(["serve version=1 channel=beta", "serve version=2 channel=beta"]);
  }, 60_000);

  it("leaves the app off its channel when updates are turned off, and passes on any other exit code", () => {
    mise("exit 3");
    const result = spawnSync("/bin/bash", [script(), "serve"], { encoding: "utf8", env: env({ ARCADIA_AUTO_UPDATE: "0" }), timeout: 60_000 });
    expect(result.status).toBe(3);
    expect(serves()).toEqual(["serve version=1 channel=none"]);
  }, 60_000);

  it("passes a stop on to the app and waits for it", async () => {
    mise(`trap 'echo stopped >>"${dir}/stopped"; exit 0' TERM; while :; do sleep 0.1; done`);
    const child = spawn("/bin/bash", [script(), "serve"], { env: env(), stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
    for (let i = 0; i < 200 && !serves().length; i += 1) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 200));
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(existsSync(path.join(dir, "stopped"))).toBe(true);
  }, 60_000);
});
