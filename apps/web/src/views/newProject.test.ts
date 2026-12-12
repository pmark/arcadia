import { describe, expect, it } from "vitest";
import { EMPTY_DRAFT, newFolderIssue, nameProblem, pickFolder, plan, previewBrand } from "./NewProject.tsx";
import { parse, href } from "../client/router.ts";
import { parse as parseVoice } from "../voice/grammar.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { FolderFacts } from "../contract/operator.ts";

const folder = (over: Partial<FolderFacts> = {}): FolderFacts => ({
  path: "/Users/you/Sites/kite-club",
  shown: "~/Sites/kite-club",
  name: "kite-club",
  git: { repo: false, github: null, remote: null },
  project: null,
  theme: null,
  hasIndex: false,
  suggestion: { title: "Kite Club", slug: "kite-club" },
  ...over
});

describe("New project flow", () => {
  it("has its own place, reachable by voice", () => {
    expect(parse("#/new")).toEqual({ name: "new" });
    expect(href({ name: "new" })).toBe("#/new");
    for (const said of ["new project", "start a new project", "make a project", "go to new project"]) {
      expect(parseVoice(said, []), said).toEqual({ kind: "go", target: { kind: "new-project" } });
    }
  });

  it("takes the name, short name and theme from the folder picked", () => {
    const d = pickFolder(EMPTY_DRAFT, folder({ theme: { accent: "#3a6fd8", mark: "🪁", name: "The Kite Club" } }), null);
    expect(d).toMatchObject({ title: "The Kite Club", slug: "kite-club", accent: "#3a6fd8", mark: "🪁" });
    const fresh = pickFolder(EMPTY_DRAFT, folder(), "harbor-cafe.com");
    expect(fresh).toMatchObject({ title: "Harbor Cafe.com", slug: "harbor-cafe-com", makeFolder: "harbor-cafe.com" });
    // A folder with no theme doesn't inherit the last folder's look.
    const plain = pickFolder(d, folder({ path: "/Users/you/Sites/plain", name: "plain" }), null);
    expect(plain).toMatchObject({ accent: EMPTY_DRAFT.accent, mark: EMPTY_DRAFT.mark });
  });

  it("keeps the operator's choices when they go back and pick another folder", () => {
    let d = pickFolder(EMPTY_DRAFT, folder(), null);
    d = { ...d, title: "Rover Club", titleEdited: true, slug: "rover-club", accent: "#a43fa0", mark: "🚀", lookEdited: true, github: "octocat/rover" };
    const again = pickFolder(d, folder({ path: "/Users/you/Sites/other", name: "other", theme: { accent: "#3a6fd8", mark: "🪁", name: "Other" } }), null);
    expect(again).toMatchObject({ title: "Rover Club", slug: "rover-club", accent: "#a43fa0", mark: "🚀", github: "octocat/rover" });
    const onGithub = pickFolder(d, folder({ git: { repo: true, github: "octocat/kite", remote: null } }), null);
    expect(onGithub.github).toBe("");
  });

  it("explains what stops the name screen", () => {
    const d = pickFolder(EMPTY_DRAFT, folder(), null);
    expect(nameProblem(d, [])).toBeNull();
    expect(nameProblem({ ...d, title: " " }, [])).toMatch(/name/);
    expect(nameProblem({ ...d, slug: "Kite Club" }, [])).toMatch(/small letters/);
    expect(nameProblem(d, [{ slug: "kite-club", title: "Kites" }])).toMatch(/Kites already uses/);
    expect(newFolderIssue(".hidden", [])).toMatch(/dot/);
    expect(newFolderIssue("a/b", [])).toMatch(/can't have/);
    expect(newFolderIssue("Kite-Club", [{ name: "kite-club", path: "", git: false, project: null }])).toMatch(/already here/);
  });

  it("says what the last press will do, git and GitHub included", () => {
    const d = { ...pickFolder(EMPTY_DRAFT, folder(), null), github: "https://github.com/octocat/kite-club" };
    expect(plan(d)).toEqual([
      "Start a git repository in it.",
      "Connect it to github.com/octocat/kite-club.",
      "Save its colour and mark in docs/design/theme.json.",
      "Register Kite Club with Arcadia.",
      "Start its memory index, docs/INDEX.md.",
      "Put it on the Focus Board.",
      "Open its room, where you talk with Rowan."
    ]);
    const onGithub = pickFolder(EMPTY_DRAFT, folder({ git: { repo: true, github: "octocat/kite-club", remote: null }, hasIndex: true }), null);
    expect(plan({ ...onGithub, github: "someone/else" })).not.toContain("Connect it to github.com/someone/else.");
    expect(plan(onGithub)).toContain("Keep its memory index, docs/INDEX.md.");
    expect(plan({ ...d, startGit: false, github: "" })[0]).toBe("Save its colour and mark in docs/design/theme.json.");
    expect(previewBrand({ ...d, mark: "" }).mark).toEqual({ kind: "emoji", value: "K" });
  });

  it("works end to end on the fixtures", async () => {
    const s = createFixtureSource();
    const home = await s.folders!();
    expect(home.rootShown).toBe("~");
    const sites = await s.folders!("~/Sites");
    expect(sites.folders.map((f) => f.name)).toContain("harbor-cafe");
    const made = await s.createProject!({ path: "~/Sites/garden-journal", title: "Garden Journal", slug: "garden-journal", accent: "#6f8a2a", mark: "🌿", goal: "Notes from the garden.", startGit: true, github: null });
    expect(made.did).toContain("Put it on the Focus Board.");
    expect((await s.portfolio()).projects.some((p) => p.slug === "garden-journal")).toBe(true);
    expect((await s.board()).projects.at(-1)).toMatchObject({ slug: "garden-journal", registered: true });
    expect((await s.conversation("garden-journal"))[0].parts[0]).toMatchObject({ kind: "text", text: expect.stringMatching(/^Garden Journal is new/) });
    const again = await s.createProject!({ path: "~/Sites/garden-journal", title: "Garden Journal", slug: "garden-journal", accent: "#6f8a2a", mark: "🌿", goal: "Notes from the garden.", startGit: true, github: null });
    expect(again.did).toContain("It was already on the Focus Board.");
    expect((await s.board()).projects.filter((p) => p.slug === "garden-journal")).toHaveLength(1);
    expect(await s.conversation("garden-journal")).toHaveLength(1);
    await expect(s.createProject!({ path: "~/Sites/garden-journal", title: "Again", slug: "again", accent: "#6f8a2a", mark: "", goal: "", startGit: false })).rejects.toThrow(/already the project/);
  });
});
