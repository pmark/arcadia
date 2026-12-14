import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { foundLinks, originOf } from "./places.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const folder = () => {
  const d = mkdtempSync(join(tmpdir(), "arcadia-found-"));
  dirs.push(d);
  return d;
};

describe("links Arcadia finds for a project", () => {
  it("reads origin from a git config", () => {
    expect(originOf('[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/x/y\n[remote "origin"]\n\turl = git@github.com:pmark/math-game.git\n\tfetch = +refs/heads/*\n')).toBe("git@github.com:pmark/math-game.git");
    expect(originOf("[core]\n")).toBeNull();
  });

  it("finds the GitHub repository and a Lab's share address, and nothing in a plain folder", () => {
    const plain = folder();
    expect(foundLinks(plain, "Plain", 60000)).toEqual([]);
    const repo = folder();
    mkdirSync(join(repo, ".git"));
    writeFileSync(join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/pmark/math-game.git\n');
    expect(foundLinks(repo, "Number Trek", 120000)).toEqual([{ kind: "tool", name: "GitHub repository", url: "https://github.com/pmark/math-game", found: true }]);
    writeFileSync(join(repo, "lab.json"), JSON.stringify({ kind: "arcadia-lab", url: "https://lab.example.workers.dev" }));
    expect(foundLinks(repo, "Lab", 180000)[1]).toEqual({ kind: "live", name: "Lab share address", url: "https://lab.example.workers.dev/", found: true });
    writeFileSync(join(repo, "lab.json"), JSON.stringify({ kind: "something-else", url: "https://x.example" }));
    expect(foundLinks(repo, "Lab", 240000)).toHaveLength(1);
    writeFileSync(join(repo, "lab.json"), JSON.stringify({ kind: "arcadia-lab", url: "https://lab.example.workers.dev/app?x=1" }));
    expect(foundLinks(repo, "Lab", 900_000)[1].url).toBe("https://lab.example.workers.dev/app/?x=1");
    writeFileSync(join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://gitlab.com/a/b.git\n');
    expect(foundLinks(repo, "Lab", 1_000_000).map((l) => l.kind)).toEqual(["live"]);
  });

  it("keeps what it found for 30 seconds per folder", () => {
    const repo = folder();
    mkdirSync(join(repo, ".git"));
    writeFileSync(join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/a/b\n');
    expect(foundLinks(repo, "Cached", 1_000)).toHaveLength(1);
    writeFileSync(join(repo, ".git", "config"), "[core]\n");
    expect(foundLinks(repo, "Cached", 20_000)).toHaveLength(1);
    expect(foundLinks(repo, "Cached", 40_000)).toEqual([]);
  });
});
