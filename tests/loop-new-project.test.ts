import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { githubOf, slugFrom, themeFile, titleFromFolder } from "../src/loop/newProject.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

/** A loop whose projects root is a fresh folder, so nothing outside it is touched. */
function setup() {
  const state = temp("loop-new-state-");
  const root = temp("loop-new-root-");
  const loop = new LoopApi(state, { ARCADIA_PROJECTS_ROOT: root });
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
      "Put it on the Focus Board."
    ]);
    expect(existsSync(path.join(folder, ".git"))).toBe(true);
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
