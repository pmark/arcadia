import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addAssets, assetFile, assetStorePath, fetchAssets, listAssets, readAssetManifest } from "../src/loop/assets.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

/** A repo with one committed picture, and an empty workspace state folder. */
function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "assets-"));
  temporary.push(root);
  const repo = path.join(root, "repo");
  const state = path.join(root, "state");
  execFileSync("git", ["init", "-q", "-b", "main", repo], { env });
  mkdirSync(path.join(repo, "docs/design"), { recursive: true });
  writeFileSync(path.join(repo, "docs/design/mock.png"), Buffer.from("fake png bytes"));
  writeFileSync(path.join(repo, "README.md"), "![mock](docs/design/mock.png)\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "one");
  return { repo, state };
}

describe("workspace assets", () => {
  it("moves a committed file into the store, records it, and removes the working copy", () => {
    const { repo, state } = setup();
    const [added] = addAssets(state, repo, [path.join(repo, "docs/design/mock.png")]);
    expect(added.path).toBe("docs/design/mock.png");
    expect(existsSync(path.join(repo, "docs/design/mock.png"))).toBe(false);
    expect(readFileSync(assetStorePath(state, added.sha256), "utf8")).toBe("fake png bytes");
    const entry = readAssetManifest(repo).assets["docs/design/mock.png"];
    expect(entry).toMatchObject({ sha256: added.sha256, bytes: 14, type: "image/png" });
    expect(entry.blob).toMatch(/^[0-9a-f]{40}$/);
    expect(listAssets(state, repo).map((item) => item.state)).toEqual(["stored"]);
  });

  it("puts it back from the store, hidden from git", () => {
    const { repo, state } = setup();
    addAssets(state, repo, ["docs/design/mock.png"].map((p) => path.join(repo, p)));
    git(repo, "commit", "-qm", "move to workspace");
    expect(fetchAssets(state, repo)).toEqual({ restored: ["docs/design/mock.png"], stored: [], missing: [] });
    expect(readFileSync(path.join(repo, "docs/design/mock.png"), "utf8")).toBe("fake png bytes");
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(listAssets(state, repo)[0].state).toBe("present");
    // A second run changes nothing and doesn't repeat the exclude line.
    expect(fetchAssets(state, repo).restored).toEqual([]);
    expect(readFileSync(path.join(repo, ".git/info/exclude"), "utf8").match(/mock\.png/g)).toHaveLength(1);
  });

  it("recovers from git history when this workspace never had it", () => {
    const { repo, state } = setup();
    addAssets(state, repo, [path.join(repo, "docs/design/mock.png")]);
    git(repo, "commit", "-qm", "move to workspace");
    rmSync(state, { recursive: true });
    expect(listAssets(state, repo)[0].state).toBe("history");
    expect(fetchAssets(state, repo, [], { checkout: false })).toEqual({ restored: [], stored: ["docs/design/mock.png"], missing: [] });
    expect(existsSync(path.join(repo, "docs/design/mock.png"))).toBe(false);
    expect(assetFile(state, repo, "docs/design/mock.png")).toMatchObject({ type: "image/png", bytes: 14 });
  });

  it("says what is missing instead of writing a wrong file", () => {
    const { repo, state } = setup();
    writeFileSync(path.join(repo, "new.png"), "never committed");
    addAssets(state, repo, [path.join(repo, "new.png")]);
    writeFileSync(assetStorePath(state, readAssetManifest(repo).assets["new.png"].sha256), "tampered");
    expect(fetchAssets(state, repo, [path.join(repo, "new.png")])).toEqual({ restored: [], stored: [], missing: ["new.png"] });
    expect(existsSync(path.join(repo, "new.png"))).toBe(false);
  });

  it("serves only paths the manifest names, and refuses files outside the repo or through links", () => {
    const { repo, state } = setup();
    addAssets(state, repo, [path.join(repo, "docs/design/mock.png")], { keep: true });
    expect(existsSync(path.join(repo, "docs/design/mock.png"))).toBe(true);
    expect(git(repo, "status", "--porcelain")).toBe("A  .arcadia/assets.json\nD  docs/design/mock.png");
    expect(assetFile(state, repo, "README.md")).toBeNull();
    expect(assetFile(state, repo, "../state/x")).toBeNull();
    expect(assetFile(state, repo, "__proto__")).toBeNull();
    expect(() => addAssets(state, repo, [path.join(repo, "..", "elsewhere.png")])).toThrow(/not inside/);
    symlinkSync(path.join(repo, "README.md"), path.join(repo, "link.png"));
    expect(() => addAssets(state, repo, [path.join(repo, "link.png")])).toThrow(/plain file/);
  });
});
