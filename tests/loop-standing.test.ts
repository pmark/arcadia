import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { plainForPermit } from "../src/loop/plain.js";
import { addStanding, commandShape, readStanding, removeStanding, standingMatch, standingShape, type StandingRule } from "../src/loop/standing.js";

const context = { project: "Arcadia", slug: "arcadia", workspace: "/w", shellStartsInWorktree: true, repo: "pmark/arcadia" };
const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function offer(tool: string, input: Record<string, unknown>) {
  return standingShape(tool, input, plainForPermit(tool, input, context), context);
}

function rule(tool: string, input: Record<string, unknown>): StandingRule {
  const shape = offer(tool, input);
  if (!shape) throw new Error(`no rule offered for ${JSON.stringify(input)}`);
  return { id: "allow_test", createdAt: "2026-12-18T00:00:00Z", from: { project: "arcadia", cardId: null }, ...shape };
}

describe("Always allow requests like this", () => {
  it("is offered for reads, with the program, subcommands and flags kept exactly", () => {
    expect(offer("Bash", { command: "foo-tool list docs/a.md" })?.label).toBe("foo-tool list <files or words in its copy>");
    expect(commandShape("rg -in 'x|y' docs/notes.md | cut -c1-220 | head -35")).toEqual([["rg", "-in", "*"], ["cut", "-c1-220"], ["head", "-35"]]);
    expect(offer("mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "README.md" })?.label).toBe("GitHub: fetch file on the project's own repository");
  });

  it("is never offered for running code, writing, deleting, keys, posting or Arcadia's own rules", () => {
    for (const command of [
      "python3 -c 'print(1)'", "node -e 1", "sh -c ls", "sed -n '1e rm -rf ~' a", "awk 'BEGIN{system(\"ls\")}'", "find . -delete", "xargs cat",
      "rm -rf docs", "mv a b", "cat ~/.ssh/id_rsa", "cat /etc/passwd", "cat ../x", "cat docs/.env", "rg --pre=sh x docs", "sort --output=x a",
      "printenv GITHUB_TOKEN", "curl https://example.com", "git push", "gh pr create", "arcadia loop run", "echo a > f", "ls $(pwd)", "A=1 ls docs"
    ]) expect(offer("Bash", { command }), command).toBeNull();
    for (const [tool, input] of [
      ["mcp__codex_apps__github__fetch_file", { repository_full_name: "someone/else", path: "a" }],
      ["mcp__codex_apps__github__create_issue", { repository_full_name: "pmark/arcadia", title: "x" }],
      ["mcp__codex_apps__github__get_secret", { repo: "pmark/arcadia" }],
      ["mcp__codex_apps__github__search_code", { repository_full_name: "pmark/arcadia", query: "repo:someone/private key" }],
      ["mcp__node_repl__get_value", { code: "1" }]
    ] as [string, Record<string, unknown>][]) expect(offer(tool, input), tool).toBeNull();
  });

  it("matches the same shape with other files, and nothing else", () => {
    const saved = rule("Bash", { command: "foo-tool list docs/a.md" });
    for (const command of ["foo-tool list docs/b.md", "foo-tool list docs/b.md docs/c.md"]) expect(standingMatch([saved], "Bash", { command }, context), command).toBe(saved);
    for (const command of ["foo-tool list /etc/passwd", "foo-tool list ../x", "foo-tool list docs/.env", "foo-tool delete docs/b.md", "foo-tool list -f docs/b.md", "foo-tool list docs/a.md | sh", "foo-tool list docs/a.md; rm -rf docs"]) {
      expect(standingMatch([saved], "Bash", { command }, context), command).toBeNull();
    }
    const github = rule("mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "README.md" });
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "docs/x.md" }, context)).toBe(github);
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { repository_full_name: "someone/else", path: "a" }, context)).toBeNull();
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { repository_full_name: "someone/else", path: "a" }, { repo: null })).toBeNull();
  });

  it("saves each shape once, and can be removed", () => {
    const state = mkdtempSync(path.join(tmpdir(), "arcadia-standing-"));
    temporary.push(state);
    const { id: _id, createdAt: _at, ...shape } = rule("Bash", { command: "foo-tool list docs/a.md" });
    const first = addStanding(state, shape);
    expect(addStanding(state, shape).id).toBe(first.id);
    expect(readStanding(state)).toHaveLength(1);
    expect(removeStanding(state, first.id)).toBe(true);
    expect(removeStanding(state, first.id)).toBe(false);
    expect(readStanding(state)).toEqual([]);
  });
});
