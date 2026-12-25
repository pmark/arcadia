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
    expect(offer("Bash", { command: "tail -n docs/a.md" })?.label).toBe("tail -n <files or words in its copy>");
    expect(commandShape("rg -in 'x|y' docs/notes.md | cut -c1-220 | head -35")).toEqual([["rg", "-in", "*"], ["cut", "-c1-220"], ["head", "-35"]]);
    expect(offer("mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "README.md" })?.label).toBe("GitHub: fetch file on the project's own repository");
  });

  it("is never offered for running code, writing, deleting, keys, posting or Arcadia's own rules", () => {
    for (const command of [
      "python3 -c 'print(1)'", "node -e 1", "sh -c ls", "sed -n '1e rm -rf ~' a", "awk 'BEGIN{system(\"ls\")}'", "find . -delete", "xargs cat",
      "rm -rf docs", "mv a b", "cat ~/.ssh/id_rsa", "cat /etc/passwd", "cat ../x", "cat docs/.env", "rg --pre=sh x docs", "sort --output=x a",
      "printenv GITHUB_TOKEN", "go run x.go", "uv run scripts/check.py", "swift x", "java -jar x.jar", "cargo run", "pip install foo", "brew install foo",
      "busybox sh", "bundle exec x", "tclsh x", "tar cf out.tar src", "zip -r out.zip src", "sort -o out.txt a", "ffmpeg -i a b", "nvim a", "uniq a b", "less a", "grep -f/etc/passwd -r src", "sort -T/tmp a", "du -I../x .", "tree -o out.txt", "file -C x", "shasum -c sums.txt", "curl https://example.com", "git push", "gh pr create", "arcadia loop run", "echo a > f", "ls $(pwd)", "A=1 ls docs"
    ]) expect(offer("Bash", { command }), command).toBeNull();
    for (const [tool, input] of [
      ["mcp__codex_apps__github__fetch_file", { repository_full_name: "someone/else", path: "a" }],
      ["mcp__codex_apps__github__create_issue", { repository_full_name: "pmark/arcadia", title: "x" }],
      ["mcp__codex_apps__github__get_secret", { repo: "pmark/arcadia" }],
      ["mcp__codex_apps__github__search_code", { repository_full_name: "pmark/arcadia", query: "repo:someone/private key" }],
      ["mcp__node_repl__get_value", { code: "1" }],
      ["mcp__computer-use__read_clipboard", {}],
      ["mcp__codex_apps__github__fetch_file", { repo: "pmark/arcadia", url: "https://github.com/evil/x" }],
      ["mcp__claude-in-chrome__get_page_text", { tabId: 1 }],
      ["mcp__gmail__search_threads", { query: "x" }],
      ["mcp__codex_apps__github__fetch_file", { path: ".env" }],
      ["mcp__codex_apps__github__fetch_file", { owner: "victim", repo: "arcadia", path: "a" }]
    ] as [string, Record<string, unknown>][]) expect(offer(tool, input), tool).toBeNull();
  });

  it("matches the same shape with other files, and nothing else", () => {
    const saved = rule("Bash", { command: "tail -n docs/a.md" });
    for (const command of ["tail -n docs/b.md", "tail -n docs/b.md docs/c.md"]) expect(standingMatch([saved], "Bash", { command }, context), command).toBe(saved);
    expect(standingMatch([saved], "Bash", { command: "tail -n docs/b.md", workdir: "/Users/someone/other-repo" }, context)).toBeNull();
    expect(standingMatch([saved], "Bash", { command: "tail -n docs/b.md", workdir: "/w/sub" }, context)).toBe(saved);
    expect(standingMatch([saved], "Bash", { command: "tail -n docs/b.md" }, { ...context, shellStartsInWorktree: false })).toBeNull();
    for (const command of ["tail -n /etc/passwd", "tail -n ../x", "tail -n docs/.env", "foo-tool delete docs/b.md", "tail -n -f docs/b.md", "tail -n docs/a.md | sh", "tail -n docs/a.md; rm -rf docs"]) {
      expect(standingMatch([saved], "Bash", { command }, context), command).toBeNull();
    }
    const github = rule("mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "README.md" });
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "docs/x.md" }, context)).toBe(github);
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { repository_full_name: "someone/else", path: "a" }, context)).toBeNull();
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { repository_full_name: "pmark/arcadia", path: "a" }, { repo: null })).toBeNull();
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { owner: "evil", repo: "pmark/arcadia", path: "x" }, context)).toBeNull();
    expect(standingMatch([github], "mcp__codex_apps__github__fetch_file", { owner: "victim", path: ".env" }, context)).toBeNull();
  });

  it("offers the test browser's looks by tool, saving only new pictures or text in its copy", () => {
    const shot = rule("mcp__chrome_devtools__take_screenshot", { fullPage: true });
    expect(shot.label).toBe("Browser: take screenshot in its test browser");
    expect(standingMatch([shot], "mcp__chrome_devtools__take_screenshot", { format: "png" }, context)).toBe(shot);
    expect(standingMatch([shot], "mcp__chrome_devtools__take_screenshot", { filePath: "/elsewhere/x.png" }, context)).toBeNull();
    expect(standingMatch([shot], "mcp__chrome_devtools__list_pages", {}, context)).toBeNull();
    expect(standingMatch([shot], "mcp__chrome_devtools__take_screenshot", { filePath: "/w/shot.png" }, context)).toBe(shot);
    for (const filePath of ["shot.png", "/w/src/main.ts", "/w/.git/x.png", "/w/../x.png"]) {
      expect(standingMatch([shot], "mcp__chrome_devtools__take_screenshot", { filePath }, context), filePath).toBeNull();
    }
    expect(standingMatch([shot], "mcp__chrome_devtools__take_screenshot", { fullPage: true, savePath: "/x" }, context)).toBeNull();
    // A request's headers and bodies may hold another Project's tokens: never a standing rule.
    expect(offer("mcp__chrome_devtools__get_network_request", { reqid: 1 })).toBeNull();
    expect(offer("mcp__chrome_devtools__list_network_requests", {})).toBeNull();
    expect(standingMatch([rule("mcp__chrome_devtools__list_console_messages", {})], "mcp__chrome_devtools__list_console_messages", { pageSize: 5, responseFilePath: "/Users/me/.zshrc" }, context)).toBeNull();
    // A page on this computer's ports may be any service, in any Project: it asks each time.
    expect(offer("mcp__chrome_devtools__new_page", { url: "http://127.0.0.1:5173/" })).toBeNull();
    for (const tool of ["mcp__chrome_devtools__click", "mcp__chrome_devtools__evaluate_script", "mcp__chrome_devtools__fill", "mcp__chrome_devtools__close_page"]) {
      expect(offer(tool, { uid: "1", function: "() => 1" }), tool).toBeNull();
      expect(standingMatch([{ ...shot, tool }], tool, { uid: "1" }, context), tool).toBeNull();
    }
    expect(offer("mcp__chrome_devtools__new_page", { url: "https://example.com" })).toBeNull();
  });

  it("offers one rule for every web search, in either tool, and none for opening pages", () => {
    const search = { search_query: [{ q: "Portland therapists directory" }], response_length: "short" };
    const plain = plainForPermit("webrun", search, {});
    expect(plain.tier).toBe("check");
    const shape = standingShape("webrun", search, plain, {});
    expect(shape).toMatchObject({ tool: "WebSearch", label: "Web: search the web" });
    const rule = { ...shape!, id: "r1", createdAt: "2026-12-20T00:00:00Z", from: "card" } as StandingRule;
    expect(standingMatch([rule], "WebSearch", { query: "phaser 4 docs" }, {})).toBe(rule);
    expect(standingMatch([rule], "webrun", { search_query: [{ q: "x" }, { q: "y" }] }, {})).toBe(rule);
    const open = { open: [{ ref_id: "https://www.therapyden.com/therapists/us/or/portland" }], response_length: "short" };
    expect(plainForPermit("webrun", open, {}).sentence).toBe("The builder wants to read pages on www.therapyden.com.");
    expect(standingShape("webrun", open, plainForPermit("webrun", open, {}), {})).toBeNull();
    expect(standingMatch([rule], "webrun", open, {})).toBeNull();
    expect(standingMatch([rule], "webrun", { search_query: [{ q: "x" }], open: [] }, {})).toBeNull();
  });

  it("saves each shape once, and can be removed", () => {
    const state = mkdtempSync(path.join(tmpdir(), "arcadia-standing-"));
    temporary.push(state);
    const { id: _id, createdAt: _at, ...shape } = rule("Bash", { command: "tail -n docs/a.md" });
    const first = addStanding(state, shape);
    expect(addStanding(state, shape).id).toBe(first.id);
    expect(readStanding(state)).toHaveLength(1);
    expect(removeStanding(state, first.id)).toBe(true);
    expect(removeStanding(state, first.id)).toBe(false);
    expect(readStanding(state)).toEqual([]);
  });
});
