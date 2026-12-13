import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { findCheckouts, originRepo, searchCheckouts, setUpBoardProject } from "../src/loop/setUpBoard.js";
import { notesHookPath } from "../src/loop/notes.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-setup-"));
  temporary.push(dir);
  return dir;
}

/** A folder that looks like a checkout of repo (only .git/config is read). */
function checkout(at: string, repo: string, url = `git@github.com:${repo}.git`): string {
  mkdirSync(path.join(at, ".git"), { recursive: true });
  writeFileSync(path.join(at, ".git", "config"), `[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/other/x.git\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  return at;
}

class Launcher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    return { id: `w${this.started.length}`, sessionId: null };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return null;
  }
}

const board = (repo?: string) => ({
  title: "Focus Board",
  projects: [{ slug: "trek", title: "Number Trek", goal: "Grow", ...(repo ? { repo } : {}) }],
  steps: [{ code: "NT-1", project: "trek", kind: "agent", persona: "ellis", title: "Fix the score", detail: "It resets.", acceptance: ["Score keeps"] }]
});

describe("finding a board project's checkout", () => {
  it("reads origin from .git/config and finds only real checkouts of that repo", () => {
    const root = tempDir();
    const main = checkout(path.join(root, "Dev", "math-game"), "pmark/math-game");
    expect(originRepo(main)).toBe("pmark/math-game");
    checkout(path.join(root, "Dev", "other"), "pmark/other");
    // Inside node_modules, a hidden folder, or a worktree (.git is a file): never a candidate.
    checkout(path.join(root, "Dev", "node_modules", "math-game"), "pmark/math-game");
    checkout(path.join(root, ".cache", "math-game"), "pmark/math-game");
    mkdirSync(path.join(root, "Dev", "wt"), { recursive: true });
    writeFileSync(path.join(root, "Dev", "wt", ".git"), "gitdir: /elsewhere\n");
    // A repository is never entered, so one nested inside the checkout doesn't count either.
    checkout(path.join(main, "vendor-copy"), "pmark/math-game");
    expect(findCheckouts("PMark/Math-Game", root).map((c) => c.path)).toEqual([main]);
  });

  it("sets up the only checkout, and offers the choices when there are several or none", () => {
    const root = tempDir();
    const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    api.importBoard(board("pmark/math-game"));
    // Nothing found yet: the import left it for the operator.
    expect(api.board().projects[0].registered).toBe(false);
    const none = api.setUpBoardProject("trek");
    expect(none).toMatchObject({ state: "choose", candidates: [] });
    if (none.state === "choose") expect(none.reason).toMatch(/No copy of pmark\/math-game/);

    const a = checkout(path.join(root, "Dev", "math-game"), "pmark/math-game", "https://github.com/pmark/math-game");
    const b = checkout(path.join(root, "old", "math-game"), "pmark/math-game");
    const two = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    two.importBoard(board("pmark/math-game"));
    const choose = two.setUpBoardProject("trek");
    expect(choose.state).toBe("choose");
    if (choose.state === "choose") expect(choose.candidates.map((c) => c.path).sort()).toEqual([a, b].sort());
    // Picking one registers it there, and nothing inside the checkout is written.
    expect(two.setUpBoardProject("trek", a)).toMatchObject({ state: "registered", path: a, already: false });
    expect(two.getProject("trek").repoPath).toBe(a);
    expect(two.setUpBoardProject("trek")).toMatchObject({ state: "registered", already: true });
  });

  it("refuses a folder of another repository, or one another Project uses", () => {
    const root = tempDir();
    const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    const wrong = checkout(path.join(root, "x"), "pmark/other");
    const used = checkout(path.join(root, "y"), "pmark/math-game");
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: used });
    api.importBoard(board("pmark/math-game"));
    expect(() => api.setUpBoardProject("trek", wrong)).toThrow(/checkout of pmark\/other, not pmark\/math-game/);
    expect(() => api.setUpBoardProject("trek", used)).toThrow(/already the folder of the ppn Project/);
    expect(() => api.setUpBoardProject("trek", tempDir())).toThrow(/Projects live inside/);
  });

  it("sets a project up on import, and on a launch press, when its checkout is the only one", async () => {
    const root = tempDir();
    const where = checkout(path.join(root, "Dev", "trek"), "pmark/trek");
    const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    api.importBoard(board("pmark/trek"));
    expect(api.board().projects[0].registered).toBe(true);
    expect(api.getProject("trek").repoPath).toBe(where);

    // Registered by hand later on: a launch press still sets it up first.
    const later = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: tempDir() }, () => new Date("2026-12-12T12:00:00Z"));
    later.importBoard(board("pmark/trek"));
    expect(later.board().projects[0].registered).toBe(false);
    const launcher = new Launcher();
    await expect(later.launchBoardStep("NT-1", { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) })).rejects.toThrow(/Number Trek isn't set up yet\. No copy of pmark\/trek/);
  });
});

describe("set-up edge cases", () => {
  it("never registers on its own from a search cut short, and refuses a worktree or an origin-less folder", () => {
    const root = tempDir();
    const only = checkout(path.join(root, "a", "trek"), "pmark/trek");
    for (let i = 0; i < 5; i += 1) mkdirSync(path.join(root, `z${i}`), { recursive: true });
    const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    api.importBoard(board("pmark/trek"));
    expect(searchCheckouts("pmark/trek", root, { budget: 3 }).complete).toBe(false);
    expect(searchCheckouts("pmark/trek", root).complete).toBe(true);
    expect(api.getProject("trek").repoPath).toBe(only);

    const wt = path.join(root, "wt");
    mkdirSync(wt);
    writeFileSync(path.join(wt, ".git"), "gitdir: /elsewhere\n");
    const bare = path.join(root, "bare");
    mkdirSync(path.join(bare, ".git"), { recursive: true });
    const other = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    other.importBoard(board("pmark/elsewhere"));
    expect(() => other.setUpBoardProject("trek", wt)).toThrow(/worktree/);
    // No GitHub origin (an SSH alias, a mirror, none yet): the operator's pick stands.
    expect(other.setUpBoardProject("trek", bare)).toMatchObject({ state: "registered", path: bare });

    // A search cut short never registers its one find on its own.
    const cut = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-12T12:00:00Z"));
    const short = setUpBoardProject({ slug: "trek", title: "Number Trek", repo: "pmark/trek" }, cut, { env: { ARCADIA_PROJECTS_ROOT: root }, budget: 3 });
    expect(short.state).toBe("choose");
    if (short.state === "choose") expect(short.reason).toMatch(/stopped before it looked everywhere/);
    expect(setUpBoardProject({ slug: "trek", title: "Number Trek", repo: "pmark/trek" }, cut, { env: { ARCADIA_PROJECTS_ROOT: root } })).toMatchObject({ state: "registered", path: only });
  });
});

describe("tool log", () => {
  it("blanks secrets a command carries inline", async () => {
    const { redact } = (await import(pathToFileURL(notesHookPath() ?? "").href)) as { redact: (text: string) => string };
    const out = redact("GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123 curl -H 'Authorization: Bearer abc.def' https://me:hunter2@example.com --password s3cret --api-key=k123 && echo NODE_ENV=test sk-ant-abcdefghijklmnopqrstuvwx");
    for (const secret of ["ghp_abc", "abc.def", "hunter2", "s3cret", "k123", "sk-ant-abc"]) expect(out).not.toContain(secret);
    expect(out).toContain("NODE_ENV=test");
    expect(out).toContain("curl");
    // JSON keys, '@' inside a URL password, and names that only look like secrets.
    const json = redact('{"api_key":"k-9z","nested":{"client_secret":"s\\"q"},"name":"ok"}');
    expect(json).not.toMatch(/k-9z|s\\"q/);
    expect(json).toContain('"name":"ok"');
    expect(redact("git clone https://me:p@ss@host/x")).toBe("git clone https://me:[redacted]@host/x");
    expect(redact("GIT_AUTHOR_NAME=Claudia PWD=/w git commit --no-auth --verbose")).toBe("GIT_AUTHOR_NAME=Claudia PWD=/w git commit --no-auth --verbose");
    expect(redact("npm login --auth-token abc")).not.toContain("abc");
    // Linear on hostile input: a long run of hyphens finishes at once.
    const start = Date.now();
    redact(`-${"-a".repeat(20_000)} x`);
    expect(Date.now() - start).toBeLessThan(500);
  });

  it("blanks numeric JSON secrets and JSON held inside an argument on the generic fallback path", async () => {
    const { redact, toolLogLine } = (await import(pathToFileURL(notesHookPath() ?? "").href)) as { redact: (text: string) => string; toolLogLine: (input: unknown) => string };
    const curl = redact(`curl -d '{"api_key":"zz1","name":"ok","token": 12345}'`);
    for (const secret of ["zz1", "12345"]) expect(curl).not.toContain(secret);
    expect(curl).toContain(`"name":"ok"`);
    const line = toolLogLine({ tool_name: "SomeTool", tool_input: { api_key: "zz2", body: '{"password":"zz3"}', note: "fine" } });
    for (const secret of ["zz2", "zz3"]) expect(line).not.toContain(secret);
    expect(JSON.parse(line).what).toContain("fine");
    const started = Date.now();
    redact(`"${"a".repeat(200_000)}`);
    redact(`//${"a".repeat(200_000)}:`);
    redact(`${"A_".repeat(100_000)}=x`);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("search cache", () => {
  it("remembers an empty answer for automatic reads, and a press looks again", () => {
    const root = tempDir();
    expect(searchCheckouts("pmark/later", root, { cached: true }).found).toEqual([]);
    const made = checkout(path.join(root, "later"), "pmark/later");
    expect(searchCheckouts("pmark/later", root, { cached: true }).found).toEqual([]);
    expect(searchCheckouts("pmark/later", root).found.map((c) => c.path)).toEqual([made]);
    expect(searchCheckouts("pmark/later", root, { cached: true }).found.map((c) => c.path)).toEqual([made]);
  });
});
