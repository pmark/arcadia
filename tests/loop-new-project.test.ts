import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withDatabase } from "../src/db/connection.js";
import { listProjects, listWorkItems, upsertProject } from "../src/db/repositories.js";
import { parseDoc } from "../src/docs/parse.js";
import { LoopApi } from "../src/loop/api.js";
import { githubOf, slugFrom, themeFile, titleFromFolder } from "../src/loop/newProject.js";
import { ensureWorkspaceProject } from "../src/projects/registerProject.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

/** A loop whose projects root and workspace are fresh folders, so nothing outside them is touched or read. */
function setup() {
  const state = temp("loop-new-state-");
  const root = temp("loop-new-root-");
  // An empty workspace, so the Way report never falls back to this machine's configured one.
  const loop = new LoopApi(state, { ARCADIA_PROJECTS_ROOT: root, ARCADIA_WORKSPACE: temp("loop-new-ws-") });
  return { loop, root, state };
}

const base = { title: "Kite Club", slug: "kite-club", accent: "#2f8f8a", mark: "🪁", goal: "A site for the kite club.", startGit: true };

describe("new project: browsing folders", () => {
  it("lists folders inside the root only, hidden ones left out, with git and project marks", async () => {
    const { loop, root } = setup();
    mkdirSync(path.join(root, "Sites", "kite-club", ".git"), { recursive: true });
    mkdirSync(path.join(root, "Sites", "garden"), { recursive: true });
    mkdirSync(path.join(root, ".secret"));
    writeFileSync(path.join(root, "notes.txt"), "not a folder");
    const top = await loop.browseFolders();
    expect(top.folder.path).toBe(root);
    expect(top.parent).toBeNull();
    expect(top.folders.map((f) => f.name)).toEqual(["Sites"]);
    const sites = await loop.browseFolders(path.join(root, "Sites"));
    expect(sites.parent).toBe(root);
    expect(sites.folders).toEqual([
      { name: "garden", path: path.join(root, "Sites", "garden"), git: false, project: null },
      { name: "kite-club", path: path.join(root, "Sites", "kite-club"), git: true, project: null }
    ]);
  });

  it("refuses a path outside the root, also through a link", async () => {
    const { loop, root } = setup();
    const outside = temp("loop-new-outside-");
    symlinkSync(outside, path.join(root, "escape"));
    await expect(loop.browseFolders(outside)).rejects.toThrow(/inside/);
    await expect(loop.browseFolders(path.join(root, "escape"))).rejects.toThrow(/inside/);
    await expect(loop.browseFolders(path.join(root, "..", "..", "etc"))).rejects.toThrow();
    // A link out of the root isn't listed either.
    expect((await loop.browseFolders()).folders).toEqual([]);
  });

  it("reads a folder's git origin and suggests a name", async () => {
    const { loop, root } = setup();
    const repo = path.join(root, "martian-rover.com");
    mkdirSync(repo);
    execFileSync("git", ["-C", repo, "init", "-q"]);
    execFileSync("git", ["-C", repo, "remote", "add", "origin", "git@github.com:octocat/rover-site.git"]);
    const facts = (await loop.browseFolders(repo)).folder;
    expect(facts.git).toEqual({ repo: true, github: "octocat/rover-site", remote: null });
    expect(facts.suggestion).toEqual({ title: "Martian Rover.com", slug: "martian-rover-com" });
    expect(facts.project).toBeNull();
  });
});

describe("new project: making it", () => {
  it("won't write the Way through a linked AGENTS.md", async () => {
    const { loop, root } = setup();
    const outside = temp("loop-new-outside-");
    writeFileSync(path.join(outside, "elsewhere.md"), "not yours\n");
    const folder = path.join(root, "kite-club");
    mkdirSync(folder);
    symlinkSync(path.join(outside, "elsewhere.md"), path.join(folder, "AGENTS.md"));
    const report = await loop.createProjectFromFolder({ ...base, path: folder, startGit: false });
    expect(report.did).toContain("Couldn't set it up with the Arcadia Way: AGENTS.md in that folder is a link, so Arcadia won't write through it.");
    expect(readFileSync(path.join(outside, "elsewhere.md"), "utf8")).toBe("not yours\n");
    expect(existsSync(path.join(folder, "CONSTITUTION.md"))).toBe(false);
  });

  it("leaves a folder's own Constitution alone and says how to update it", async () => {
    const { loop, root } = setup();
    const folder = path.join(root, "kite-club");
    mkdirSync(folder);
    writeFileSync(path.join(folder, "CONSTITUTION.md"), "# Our own rules\n");
    const report = await loop.createProjectFromFolder({ ...base, path: folder, startGit: false });
    expect(report.did).toContain("Left its own CONSTITUTION.md alone. If `arcadia way` shows it stale, `arcadia way propagate` brings it current in a pull request (once the folder is a git repository with a GitHub origin).");
    expect(readFileSync(path.join(folder, "CONSTITUTION.md"), "utf8")).toBe("# Our own rules\n");
    expect(existsSync(path.join(folder, "AGENTS.md"))).toBe(false);
    expect(loop.wayStatus().projects[0]).toMatchObject({ projectId: "kite-club", status: "stale" });
  });

  it("starts git, saves the theme, registers it, starts its memory and puts it on a new board", async () => {
    const { loop, root } = setup();
    const folder = path.join(root, "kite-club");
    mkdirSync(folder);
    const report = await loop.createProjectFromFolder({ ...base, path: folder, github: "octocat/kite-club" });
    expect(report).toMatchObject({ slug: "kite-club", title: "Kite Club", path: folder });
    expect(report.did).toEqual([
      "Started a git repository.",
      "Connected it to github.com/octocat/kite-club.",
      "Saved its colour and mark in docs/design/theme.json.",
      "Registered Kite Club with Arcadia.",
      "Started its memory index, docs/INDEX.md.",
      "Set it up with the Arcadia Way (AGENTS.md, CLAUDE.md, CONSTITUTION.md, PROJECT.md and the agent guidance in docs/).",
      "Put it on the Focus Board."
    ]);
    expect(existsSync(path.join(folder, ".git"))).toBe(true);
    // The Way files are in, and the one Way check (CLI and app alike) calls it current.
    for (const file of ["AGENTS.md", "CLAUDE.md", "CONSTITUTION.md", "docs/agent-guidance/index.json", "PROJECT.md", ".arcadia/repo-context.md", "docs/notes-to-self.md"]) expect(existsSync(path.join(folder, file))).toBe(true);
    const way = loop.wayStatus();
    expect(way.projects).toEqual([expect.objectContaining({ projectId: "kite-club", projectName: "Kite Club", repoPath: folder, status: "current", arcadiaSource: false })]);
    expect(way.totals).toEqual({ projects: 1, current: 1, stale: 0, unknown: 0 });
    expect(execFileSync("git", ["-C", folder, "remote", "get-url", "origin"], { encoding: "utf8" }).trim()).toBe("https://github.com/octocat/kite-club.git");
    const theme = JSON.parse(readFileSync(path.join(folder, "docs/design/theme.json"), "utf8"));
    expect(theme.color.brand.accent.$value.hex).toBe("#2f8f8a");
    expect(theme.color.brand.tint.$value.alpha).toBeLessThanOrEqual(0.08);
    expect(theme.$extensions["com.arcadia.brand"]).toMatchObject({ mark: "🪁", name: "Kite Club" });
    expect(readFileSync(path.join(folder, "docs/INDEX.md"), "utf8")).toMatch(/^# Kite Club: project memory/);
    expect(loop.getProject("kite-club")).toMatchObject({ repoPath: folder, title: "Kite Club", plans: [], tasks: [] });
    const board = loop.board();
    expect(board.projects).toEqual([{ slug: "kite-club", title: "Kite Club", repo: "octocat/kite-club", goal: "A site for the kite club.", stand: [], registered: true }]);
    expect(board.steps).toEqual([]);
  });

  it("adds it to the workspace database when there is one, once, with no work queued", async () => {
    const { root } = setup();
    const workspace = temp("loop-new-ws-db-");
    initWorkspace(workspace);
    const loop = new LoopApi(path.join(workspace, "loop"), { ARCADIA_PROJECTS_ROOT: root, ARCADIA_WORKSPACE: workspace });
    const folder = path.join(root, "kite-club");
    mkdirSync(folder);
    const report = await loop.createProjectFromFolder({ ...base, path: folder });
    expect(report.did).toContain("Added it to the Arcadia workspace.");
    withDatabase(workspace, (db) => {
      const row = listProjects(db).find((project) => project.slug === "kite-club");
      expect(row).toMatchObject({ name: "Kite Club", status: "active", goal: "A site for the kite club." });
      expect(listWorkItems(db).filter((item) => item.project_id === row!.id)).toEqual([]);
      expect(ensureWorkspaceProject(db, { slug: "other", name: "Other", repoPath: folder })).toEqual({ status: "present", slug: "kite-club" });
      expect(ensureWorkspaceProject(db, { slug: "kite-club", name: "Another", repoPath: root })).toMatchObject({ status: "conflict" });
    });
    // Another Project holds the name: the new one is made, but its PROJECT.md never claims it.
    withDatabase(workspace, (db) => upsertProject(db, { name: "Garden", mission: "Grow.", status: "paused" }));
    const garden = path.join(root, "garden");
    mkdirSync(garden);
    const second = await loop.createProjectFromFolder({ ...base, title: "Garden", slug: "garden", path: garden });
    expect(second.did.join("\n")).toMatch(/Didn't add it to the Arcadia workspace: .*Garden \(garden\)/);
    expect(existsSync(path.join(garden, "PROJECT.md"))).toBe(false);
    const doc = parseDoc("PROJECT.md", path.join(folder, "PROJECT.md"), readFileSync(path.join(folder, "PROJECT.md"), "utf8"));
    expect(doc.errors).toEqual([]);
    expect(doc.doc).toMatchObject({ type: "project", slug: "kite-club", name: "Kite Club", activePlan: null });
  });

  it("never adds to a workspace from a loop state that isn't its own, as in a test or an experiment", async () => {
    const { root, state } = setup();
    const workspace = temp("loop-new-ws-db-");
    initWorkspace(workspace);
    const folder = path.join(root, "kite-club");
    mkdirSync(folder);
    await new LoopApi(state, { ARCADIA_PROJECTS_ROOT: root, ARCADIA_WORKSPACE: workspace }).createProjectFromFolder({ ...base, path: folder });
    expect(withDatabase(workspace, (db) => listProjects(db))).toEqual([]);
  });

  it("makes a new folder when asked, and leaves git alone when told to", async () => {
    const { loop, root } = setup();
    const report = await loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: false });
    expect(report.path).toBe(path.join(root, "kites"));
    expect(report.did[0]).toMatch(/^Made the folder .*kites\.$/);
    expect(existsSync(path.join(root, "kites", ".git"))).toBe(false);
    expect(existsSync(path.join(root, "kites", "docs", "INDEX.md"))).toBe(true);
  });

  it("keeps an existing memory index and joins an existing board without touching its steps", async () => {
    const { loop, root } = setup();
    loop.importBoard({ title: "Focus Board", projects: [{ slug: "other", title: "Other", goal: "" }], steps: [{ code: "O-1", project: "other", kind: "you", title: "Do a thing" }] });
    const folder = path.join(root, "kite-club");
    mkdirSync(path.join(folder, "docs"), { recursive: true });
    writeFileSync(path.join(folder, "docs", "INDEX.md"), "# Mine\n");
    const report = await loop.createProjectFromFolder({ ...base, path: folder, startGit: false });
    expect(report.did).toContain("Kept its memory index, docs/INDEX.md.");
    expect(readFileSync(path.join(folder, "docs", "INDEX.md"), "utf8")).toBe("# Mine\n");
    const board = loop.board();
    expect(board.projects.map((p) => p.slug)).toEqual(["other", "kite-club"]);
    expect(board.steps.map((s) => s.code)).toEqual(["O-1"]);
  });

  it("refuses, before writing anything, a taken short name, a registered folder, a folder that exists, or a bad colour", async () => {
    const { loop, root } = setup();
    const folder = path.join(root, "kite-club");
    mkdirSync(folder);
    await loop.createProjectFromFolder({ ...base, path: folder, startGit: false });
    const other = path.join(root, "other");
    mkdirSync(other);
    await expect(loop.createProjectFromFolder({ ...base, path: other })).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/already a project called Kite Club/) });
    await expect(loop.createProjectFromFolder({ ...base, slug: "kites-two", path: folder })).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/already the project Kite Club/) });
    await expect(loop.createProjectFromFolder({ ...base, slug: "kites-two", path: root, makeFolder: "other" })).rejects.toMatchObject({ code: "conflict" });
    await expect(loop.createProjectFromFolder({ ...base, slug: "kites-two", path: other, accent: "red" })).rejects.toMatchObject({ code: "invalid" });
    await expect(loop.createProjectFromFolder({ ...base, slug: "kites-two", path: other, mark: "../x" })).rejects.toMatchObject({ code: "invalid" });
    await expect(loop.createProjectFromFolder({ ...base, slug: "Bad Slug", path: other })).rejects.toMatchObject({ code: "invalid" });
    await expect(loop.createProjectFromFolder({ ...base, slug: "kites-two", path: root, makeFolder: "../out" })).rejects.toMatchObject({ code: "invalid" });
    expect(existsSync(path.join(other, ".git"))).toBe(false);
    expect(existsSync(path.join(other, "docs"))).toBe(false);
    expect(loop.listProjects().map((p) => p.slug)).toEqual(["kite-club"]);
  });

  it("refuses a folder outside the projects root", async () => {
    const { loop } = setup();
    const outside = temp("loop-new-outside-");
    await expect(loop.createProjectFromFolder({ ...base, path: outside })).rejects.toMatchObject({ code: "invalid" });
    expect(existsSync(path.join(outside, "docs"))).toBe(false);
  });
});

describe("new project: review findings", () => {
  it("treats a folder inside another repository as not yet its own, and never touches the parent's origin", async () => {
    const { loop, root } = setup();
    execFileSync("git", ["-C", root, "init", "-q"]);
    const folder = path.join(root, "site");
    mkdirSync(folder);
    expect((await loop.browseFolders(folder)).folder.git.repo).toBe(false);
    const report = await loop.createProjectFromFolder({ ...base, path: folder, github: "octocat/kite-club" });
    expect(report.did).toContain("Started a git repository.");
    expect(existsSync(path.join(folder, ".git"))).toBe(true);
    expect(() => execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { stdio: "pipe" })).toThrow();
    expect(execFileSync("git", ["-C", folder, "remote", "get-url", "origin"], { encoding: "utf8" }).trim()).toBe("https://github.com/octocat/kite-club.git");
  });

  it("refuses the projects root itself", async () => {
    const { loop, root } = setup();
    await expect(loop.createProjectFromFolder({ ...base, path: root, startGit: false })).rejects.toMatchObject({ code: "invalid" });
    await expect(loop.createProjectFromFolder({ ...base, path: "", startGit: false })).rejects.toMatchObject({ code: "invalid" });
    expect(existsSync(path.join(root, "docs"))).toBe(false);
  });

  it("won't write through a linked docs folder", async () => {
    const { loop, root } = setup();
    const outside = temp("loop-new-outside-");
    const folder = path.join(root, "site");
    mkdirSync(folder);
    symlinkSync(outside, path.join(folder, "docs"));
    await expect(loop.createProjectFromFolder({ ...base, path: folder, startGit: false })).rejects.toMatchObject({ code: "invalid", message: expect.stringMatching(/link/) });
    expect(existsSync(path.join(outside, "design"))).toBe(false);
    expect(loop.listProjects()).toEqual([]);
  });

  it("finishes a project made part way when pressed again, and only then", async () => {
    const { loop, root } = setup();
    const folder = path.join(root, "site");
    mkdirSync(folder);
    // As if the first press stopped after registering: no index, no board entry.
    loop.registerProject({ slug: "kite-club", title: "Kite Club", repoPath: folder });
    const report = await loop.createProjectFromFolder({ ...base, path: folder, startGit: false });
    expect(report.did).toContain("Kite Club was already registered with Arcadia.");
    expect(report.did).toContain("Put it on the Focus Board.");
    expect(existsSync(path.join(folder, "docs", "INDEX.md"))).toBe(true);
    // A new folder made before is resumed too.
    const made = await loop.createProjectFromFolder({ ...base, slug: "kites", path: root, makeFolder: "kites", startGit: false });
    const again = await loop.createProjectFromFolder({ ...base, slug: "kites", path: root, makeFolder: "kites", startGit: false });
    expect(again.path).toBe(made.path);
    await expect(loop.createProjectFromFolder({ ...base, slug: "other", path: root, makeFolder: "kites", startGit: false })).rejects.toMatchObject({ code: "conflict" });
  });

  it("never resumes through a link, and never reads a theme through one", async () => {
    const { loop, root } = setup();
    const outside = temp("loop-new-outside-");
    mkdirSync(path.join(outside, "design"), { recursive: true });
    writeFileSync(path.join(outside, "design", "theme.json"), JSON.stringify({ color: { brand: { accent: { $value: { hex: "#123456" } } } } }));
    const site = path.join(root, "site");
    mkdirSync(site);
    symlinkSync(outside, path.join(site, "docs"));
    expect((await loop.browseFolders(site)).folder.theme).toBeNull();
    // A made folder swapped for a link out of the root is refused, even on a retry.
    await loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: false });
    const moved = path.join(outside, "kites");
    execFileSync("mv", [path.join(root, "kites"), moved]);
    symlinkSync(moved, path.join(root, "kites"));
    await expect(loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: false })).rejects.toMatchObject({ code: "conflict" });
  });

  it("finishes a folder it made before registering, but not someone else's folder of the same name", async () => {
    const { loop, root } = setup();
    // A press that made the folder but failed to register is finished by the next press.
    const register = loop.registerProject.bind(loop);
    loop.registerProject = () => {
      throw new Error("disk full");
    };
    await expect(loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: true })).rejects.toThrow("disk full");
    loop.registerProject = register;
    const report = await loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: true });
    expect(report.slug).toBe("kite-club");
    expect(existsSync(path.join(root, "kites", ".arcadia-making"))).toBe(false);
    // The same shape made by someone else, without the mark, is never taken or overwritten.
    mkdirSync(path.join(root, "kites2", "docs", "design"), { recursive: true });
    writeFileSync(path.join(root, "kites2", "docs", "design", "theme.json"), "{}");
    await expect(loop.createProjectFromFolder({ ...base, slug: "kites2", path: root, makeFolder: "kites2", startGit: false })).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "kites2", "docs", "design", "theme.json"), "utf8")).toBe("{}");
    mkdirSync(path.join(root, "notes"));
    writeFileSync(path.join(root, "notes", "todo.txt"), "mine");
    await expect(loop.createProjectFromFolder({ ...base, slug: "notes", path: root, makeFolder: "notes", startGit: false })).rejects.toMatchObject({ code: "conflict" });
  });

  it("keeps the making mark when a failed git init leaves something behind", async () => {
    const { dropMadeFolder } = await import("../src/loop/newProject.js");
    const { loop, root } = setup();
    const empty = path.join(root, "empty");
    mkdirSync(empty);
    writeFileSync(path.join(empty, ".arcadia-making"), "kite-club\n");
    expect(dropMadeFolder(empty)).toBe(true);
    expect(existsSync(empty)).toBe(false);
    const partial = path.join(root, "kites");
    mkdirSync(path.join(partial, ".git"), { recursive: true });
    writeFileSync(path.join(partial, ".arcadia-making"), "kite-club\n");
    expect(dropMadeFolder(partial)).toBe(false);
    expect(existsSync(path.join(partial, ".arcadia-making"))).toBe(true);
    // The next press finishes it.
    const report = await loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: true });
    expect(report.slug).toBe("kite-club");
  });

  it("refuses a broken link at the new folder's name", async () => {
    const { loop, root } = setup();
    symlinkSync(path.join(root, "nowhere"), path.join(root, "kites"));
    await expect(loop.createProjectFromFolder({ ...base, path: root, makeFolder: "kites", startGit: false })).rejects.toMatchObject({ code: "conflict" });
  });

  it("makes one project when two presses race for the same folder", async () => {
    const { loop, root } = setup();
    const folder = path.join(root, "site");
    mkdirSync(folder);
    const results = await Promise.allSettled([
      loop.createProjectFromFolder({ ...base, slug: "one", path: folder, startGit: true }),
      loop.createProjectFromFolder({ ...base, slug: "two", path: folder, startGit: true })
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(loop.listProjects()).toHaveLength(1);
    expect(loop.board().projects).toHaveLength(1);
  });

  it("takes one emoji of any shape as a mark, and nothing else", async () => {
    const { markProblem } = await import("../src/loop/newProject.js");
    for (const ok of ["🚀", "🛰️", "👨‍💻", "🏳️‍🌈", "1️⃣", ""]) expect(markProblem(ok), ok).toBeNull();
    for (const bad of ["K", "ab", "🚀🚀", "../x", "a.svg"]) expect(markProblem(bad), bad).not.toBeNull();
  });
});

describe("new project helpers", () => {
  it("names things from folder names", () => {
    expect(titleFromFolder("martianrover-com3")).toBe("Martianrover Com3");
    expect(titleFromFolder("kite_club")).toBe("Kite Club");
    expect(slugFrom("Martian Rover .com!")).toBe("martian-rover-com");
  });

  it("reads GitHub remotes in every form", () => {
    expect(githubOf("https://github.com/octocat/hello.git")).toBe("octocat/hello");
    expect(githubOf("https://token@github.com/octocat/hello")).toBe("octocat/hello");
    expect(githubOf("git@github.com:octocat/hello.git")).toBe("octocat/hello");
    expect(githubOf("ssh://git@github.com/octocat/hello.git")).toBe("octocat/hello");
    expect(githubOf("https://gitlab.com/octocat/hello.git")).toBeNull();
  });

  it("writes a theme only with the keys DESIGN.md §4 allows", () => {
    const theme = JSON.parse(themeFile({ accent: "#2F8F8A", mark: "", name: "Kite Club" }));
    expect(Object.keys(theme.color.brand)).toEqual(["accent", "tint"]);
    expect(theme.color.brand.accent.$value).toEqual({ colorSpace: "srgb", components: [0.1843, 0.5608, 0.5412], hex: "#2f8f8a" });
    expect(theme.$extensions["com.arcadia.brand"]).toEqual({ scope: "project", name: "Kite Club" });
  });
});
