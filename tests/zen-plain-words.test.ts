import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askOptions } from "../src/loop/permit.js";
import { plainForEvent, plainForPermit, type PlainAsk } from "../src/loop/plain.js";
import { zenAskView, zenWords } from "../apps/web/src/views/zen.ts";

/**
 * Zen Mode §6: every sentence plain.ts writes is one Zen can show. The corpus
 * is every shell command the plain-language tests ask about (read from that
 * file, so it grows with it), plus each other kind of ask. Zen's guard must
 * pass each sentence and fact; a failure means plain.ts leaks an id, a path,
 * a command or jargon, or the guard is too strict.
 */
const source = fs.readFileSync(path.join(import.meta.dirname, "loop-plain.test.ts"), "utf8");
const commands = [...new Set([...source.matchAll(/\bbash\("((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string))];
const context = { project: "Number Trek", workspace: "/runs/w1/worktree" };

function asks(): { label: string; plain: PlainAsk }[] {
  const out = commands.map((command) => ({ label: command, plain: plainForPermit("Bash", { command }, context, askOptions("Bash", { command })) }));
  const tools: [string, Record<string, unknown>][] = [
    ["Read", { file_path: "/runs/w1/worktree/README.md" }],
    ["Write", { file_path: "/runs/w1/worktree/src/app.ts", content: "x" }],
    ["Edit", { file_path: "/runs/w1/worktree/src/app.ts", old_string: "a", new_string: "b" }],
    ["Write", { file_path: "/Users/op/Documents/notes.md", content: "x" }],
    ["Edit", { file_path: "/runs/w1/worktree/CLAUDE.md" }],
    ["WebFetch", { url: "https://docs.stripe.com/payments", prompt: "How do payments work?" }],
    ["WebSearch", { query: "howler sound library" }],
    ["mcp__other__thing", { x: 1 }]
  ];
  for (const [tool, input] of tools) out.push({ label: `${tool} ${JSON.stringify(input)}`, plain: plainForPermit(tool, input, context, askOptions(tool, input)) });
  for (const event of [
    { kind: "publish", what: "the game", where: "the App Store" },
    { kind: "spend", what: "a sound pack", amount: "$12" },
    { kind: "sign-in", service: "Apple", minutes: 5 },
    { kind: "message", to: "the testers" },
    { kind: "rules" }
  ] as const) {
    out.push({ label: event.kind, plain: plainForEvent(event, context) });
  }
  return out;
}

describe("Zen's guard and plain.ts", () => {
  it("passes every sentence and fact plain.ts writes", () => {
    const all = asks();
    expect(commands.length).toBeGreaterThan(40);
    const leaks: string[] = [];
    for (const { label, plain } of all) {
      for (const words of [plain.sentence, plain.happens, plain.undo, plain.cost, plain.seenBy]) {
        if (zenWords(words) === null) leaks.push(`${label}: "${words}"`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("never puts the exact request in Zen's sentence, and keeps it behind Exact words", () => {
    for (const { label, plain } of asks()) {
      const options = [
        { id: "allow", label: "Allow once", consequence: "" },
        { id: "deny", label: "Don't allow", consequence: "" }
      ];
      const view = zenAskView({ id: "c", project: "nt", taskId: null, kind: "needs-you", questionKey: "permit:w:1", title: "x", body: "", links: [], options, recommended: null, plain, createdAt: "", batchId: null, answer: null }, []);
      if (plain.request && plain.request.length > 6) expect(view.sentence.includes(plain.request), label).toBe(false);
      expect(view.exact, label).toBe(plain.request ?? null);
    }
  });
});
