/**
 * The managed arcadia-agent-ask skill (src/agentSetup/arcadia-agent-ask.SKILL.md)
 * connects Codex, Claude Code and OpenCode to a Project's shared draft. These
 * tests run the skill's own command lines, as written, through the real CLI for
 * each of the three agents against a throwaway Project: no live state, no
 * provider launch, no personal installation.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectAgentSkills, inspectManagedSkillTemplates } from "../scripts/check-agent-skills.js";
import { registerLoopCommands } from "../src/commands/loop.js";
import { LoopApi } from "../src/loop/api.js";

const repo = path.resolve(import.meta.dirname, "..");
const skill = readFileSync(path.join(repo, "src/agentSetup/arcadia-agent-ask.SKILL.md"), "utf8");
const AGENTS = ["claude", "codex", "opencode"] as const;

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temporary.push(dir);
  return dir;
}

/** One registered Project (a git checkout) and a folder that is no Project. */
function setUp() {
  const root = tempDir("arcadia-skill-draft-");
  const stateDir = path.join(root, "state");
  const checkout = path.join(root, "number-trek");
  mkdirSync(path.join(checkout, ".git"), { recursive: true });
  const stranger = path.join(root, "elsewhere");
  mkdirSync(stranger, { recursive: true });
  new LoopApi(stateDir).registerProject({ slug: "number-trek", title: "Number Trek", repoPath: checkout });
  return { stateDir, checkout, stranger };
}

async function cli(args: string[], cwd: string): Promise<{ out: string; err: string; code: number }> {
  let out = "";
  let err = "";
  const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
  const ewrite = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((err += String(chunk)), true));
  const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(cwd);
  process.exitCode = 0;
  try {
    const program = new Command().exitOverride();
    registerLoopCommands(program);
    await program.parseAsync(["node", "arcadia", ...args]);
    return { out, err, code: Number(process.exitCode ?? 0) };
  } finally {
    write.mockRestore();
    ewrite.mockRestore();
    cwdSpy.mockRestore();
    process.exitCode = 0;
  }
}

/** The operator's own terminal, the only CLI place where capture turns on. */
async function asOperatorTerminal<T>(fn: () => Promise<T>): Promise<T> {
  const saved = [Object.getOwnPropertyDescriptor(process.stdin, "isTTY"), Object.getOwnPropertyDescriptor(process.stdout, "isTTY")] as const;
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  try {
    return await fn();
  } finally {
    for (const [stream, d] of [[process.stdin, saved[0]], [process.stdout, saved[1]]] as const) {
      if (d) Object.defineProperty(stream, "isTTY", d);
      else delete (stream as { isTTY?: boolean }).isTTY;
    }
  }
}

/** A command line exactly as the skill writes it, with its placeholders filled. */
function skillCommand(prefix: string, fill: Record<string, string>): string[] {
  const fenced = [...skill.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap((m) => m[1].split("\n").map((l) => l.trim()));
  const inline = [...skill.replace(/```sh\n[\s\S]*?```/g, "").replace(/\n\s*/g, " ").matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const line = [...fenced, ...inline].find((l) => l.startsWith(prefix));
  if (!line) throw new Error(`The skill no longer shows "${prefix}"`);
  let filled = line;
  for (const [placeholder, value] of Object.entries(fill)) {
    if (!filled.includes(placeholder)) throw new Error(`"${line}" has no ${placeholder}`);
    filled = filled.replace(placeholder, value);
  }
  return skillTokens(filled).slice(1);
}

function skillTokens(filled: string): string[] {
  const tokens = filled.match(/'[^']*'|\S+/g) ?? [];
  expect(tokens.join(" ")).not.toMatch(/<[^>]+>/);
  return tokens.map((t) => (t.startsWith("'") ? t.slice(1, -1) : t));
}

const show = (cwd: string, stateDir: string) => cli([...skillCommand("arcadia loop draft show --json", {}), "--state", stateDir], cwd);
const showSince = (cwd: string, stateDir: string, revision: number) =>
  cli([...skillCommand("arcadia loop draft show --since", { "<revision>": String(revision) }), "--state", stateDir], cwd);
const submit = (cwd: string, stateDir: string, input: { id: string; base: number; by: string; ops: unknown[] }) =>
  cli([...skillCommand("arcadia loop draft submit", {
    "<new id>": input.id,
    "<revision you last read>": String(input.base),
    "<claude|codex|opencode>": input.by,
    "<json list>": JSON.stringify(input.ops)
  }), "--state", stateDir, "--json"], cwd);

describe("the managed Agent Ask skill source", () => {
  it("passes the repository skill checker, managed templates included", () => {
    expect(inspectAgentSkills(repo)).toEqual([]);
    expect(inspectManagedSkillTemplates(repo)).toEqual([]);
  });

  it("names all three agents and keeps approval, privacy and local-only honesty in the instructions", () => {
    const frontmatter = /^---\n([\s\S]*?)\n---/.exec(skill)?.[1] ?? "";
    expect(frontmatter).toMatch(/Codex, Claude Code and OpenCode/);
    const flat = skill.replace(/\s+/g, " ");
    for (const rule of [
      "`--by` is the agent you are: `claude` in Claude Code, `codex` in Codex, `opencode` in OpenCode.",
      "Resume with the current state and the deltas only",
      "Batch meaningful changes inside this conversation",
      "don't poll",
      "no extra model call and no timer",
      "explicit choices, overrides and corrections",
      "intentionally saved",
      "never submitted",
      "Never paste the conversation or a transcript",
      "say plainly that it was not kept",
      "Never imply the Operator app, another agent or the operator received it",
      "a coding agent can't consent for itself",
      "never approves, starts or launches anything",
      "Codex, Claude Code and OpenCode run the same line; no agent-specific tool, plugin or MCP server is needed beyond running the command.",
      "Rowan's `draft_plan` uses the same operation.",
      "Only when the user asks to save, queue or park this plan.",
      "leave neither kind out",
      "Never invent or paraphrase them, and never queue on your own judgement.",
      "exact times in Pacific",
      "say plainly that the plan was not saved"
    ]) expect(flat).toContain(rule);
    // The skill names no provider tool for saving: the command is the whole interface.
    const saving = flat.slice(flat.indexOf("## Saving a plan to Operator"), flat.indexOf("## Boundaries"));
    expect(saving).not.toMatch(/\bmcp__|\bTodoWrite\b|\bupdate_plan\b|\bSkill tool\b/);
  });

  it("refuses a managed template without portable frontmatter or the installer's marker", () => {
    const root = tempDir("arcadia-managed-templates-");
    mkdirSync(path.join(root, "src/agentSetup"), { recursive: true });
    writeFileSync(path.join(root, "src/agentSetup/arcadia-example.SKILL.md"), "---\nname: other-name\ndescription: Example\n---\nNo marker.\n");
    writeFileSync(path.join(root, "src/agentSetup/arcadia-bare.SKILL.md"), "No frontmatter.\n<!-- ARCADIA_MANAGED_BARE_SKILL -->\n");
    const problems = inspectManagedSkillTemplates(root).join("\n");
    expect(problems).toContain("src/agentSetup/arcadia-example.SKILL.md: frontmatter name must match");
    expect(problems).toContain("src/agentSetup/arcadia-example.SKILL.md: missing the installer's managed marker");
    expect(problems).toContain("src/agentSetup/arcadia-bare.SKILL.md: missing YAML frontmatter");
  });
});

describe("the skill's commands behave the same for every coding agent", () => {
  it.each(AGENTS)("%s: resume, one batched submit, replay, deltas only, and a refused write said as not kept", async (agent) => {
    const { stateDir, checkout, stranger } = setUp();

    // Before the operator turns capture on, nothing is kept and the CLI says so.
    const early = await submit(checkout, stateDir, { id: `req-${agent}-early`, base: 0, by: agent, ops: [{ op: "add", kind: "choice", text: "One continuous journey" }] });
    expect(early.code).toBe(1);
    expect(early.out).toBe("");
    expect(early.err).toMatch(/not turned on/);
    expect(JSON.parse((await show(checkout, stateDir)).out).revision).toBe(0);

    // Outside any registered Project, nothing is kept either.
    const lost = await show(stranger, stateDir);
    expect(lost.code).toBe(1);
    expect(lost.out).toBe("");

    await asOperatorTerminal(() => cli(["loop", "draft", "consent", "number-trek", "agents", "on", "--state", stateDir], checkout));

    // Resume: the current Design only, no history.
    const start = JSON.parse((await show(checkout, stateDir)).out);
    expect(start.revision).toBe(0);
    expect(start.changes).toBeUndefined();

    // One batched submit carries a choice, a correction-grade constraint and a saved product.
    const ops = [
      { op: "add", kind: "choice", text: "One continuous journey" },
      { op: "add", kind: "constraint", text: "No timers on a turn" },
      { op: "add", kind: "artifact", text: "Level sketch", ref: "docs/levels.md", refRevision: "abc1234" }
    ];
    const kept = await submit(checkout, stateDir, { id: `req-${agent}-batch`, base: start.revision, by: agent, ops });
    expect(kept.code).toBe(0);
    const receipt = JSON.parse(kept.out);
    expect(receipt).toMatchObject({ outcome: "applied", revision: 1, writes: { draft: true, plans: false, tasks: false, cards: false, governedDocuments: false } });
    expect(receipt.nonActions).toContain("Nothing was approved, started or launched.");

    // A retry of the same request replays; it adds no revision.
    const again = JSON.parse((await submit(checkout, stateDir, { id: `req-${agent}-batch`, base: start.revision, by: agent, ops })).out);
    expect(again).toMatchObject({ replayed: true, revision: 1, headRevision: 1 });

    // The user corrects the choice: an edit of that item, not a duplicate.
    const corrected = JSON.parse((await submit(checkout, stateDir, { id: `req-${agent}-fix`, base: 1, by: agent, ops: [{ op: "edit", id: receipt.itemIds[0], text: "One continuous journey, three acts" }] })).out);
    expect(corrected.revision).toBe(2);

    // Resume from revision 1: only the delta after it, and the exact saved revision survives.
    const delta = JSON.parse((await showSince(checkout, stateDir, 1)).out);
    expect(delta.changes).toHaveLength(1);
    expect(delta.changes[0].by.surface).toBe(agent);
    expect(delta.design.items).toHaveLength(3);
    expect(delta.design.items.find((i: { kind: string }) => i.kind === "choice").text).toBe("One continuous journey, three acts");
    expect(delta.design.items.find((i: { kind: string }) => i.kind === "artifact")).toMatchObject({ ref: "docs/levels.md", refRevision: "abc1234" });

    // The agent can't consent for itself, and a draft can't approve or start anything.
    const selfConsent = await cli(["loop", "draft", "consent", "number-trek", "agents", "on", "--state", stateDir], checkout);
    expect(selfConsent.code).toBe(1);
    const start2 = await submit(checkout, stateDir, { id: `req-${agent}-go`, base: 2, by: agent, ops: [{ op: "approve" }] });
    expect(start2.code).toBe(1);
    expect(start2.err).toMatch(/can't approve, start or change a Plan/);
  });

  it.each(AGENTS)("%s: saves a plan with the skill's one command line, mixed steps kept, placed where asked, read back in Pacific", async (agent) => {
    const { stateDir, checkout } = setUp();
    const plan = (title: string) => ({
      title,
      outcome: "Invoices download as PDF.",
      acceptance: ["A PDF opens for every invoice"],
      steps: [
        { title: "Build the PDF export", acceptance: ["PDF opens"], persona: "ellis" },
        { title: "Sign the printer terms", owner: "operator", instructions: ["Sign the vendor terms"] }
      ]
    });
    const save = (title: string, where: string, extra: string[] = []) =>
      cli([...skillCommand("arcadia loop save-plan", { "<project>": "number-trek", "<plan json>": JSON.stringify(plan(title)), "<draft|queued|first|back-burner>": where }), ...extra, "--state", stateDir], checkout);

    const draft = await save(`Export ${agent}`, "draft");
    expect(draft.code).toBe(0);
    expect(draft.out).toContain(`Saved "Export ${agent}" in Number Trek as a draft.`);
    expect(draft.out).toMatch(/Agents' steps \(1\):[\s\S]*Your steps \(1\):/);
    expect(draft.out).toMatch(/Saved at .+ P[SD]T\./);

    const first = await save(`First ${agent}`, "first", ["--words", "put it first"]);
    expect(first.out).toContain("as queued, first in line");

    const parked = await save(`Later ${agent}`, "back-burner", ["--wake", "date:2099-01-05T09:00", "--why", "After the trip"]);
    expect(parked.out).toContain("It comes back at Mon, Jan 5, 2099, 9:00 AM PST, as a draft, and pings once when it does.");

    // Queueing without the user's words saves a draft and says why; a refusal saves nothing.
    expect((await save(`Queued ${agent}`, "queued")).out).toContain("it was saved as a draft");
    const refused = await save(`Nowhere ${agent}`, "back-burner");
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(/Nothing was saved\./);

    const project = new LoopApi(stateDir).getProject("number-trek");
    expect(project.plans.map((p) => [p.title, p.status, Boolean(p.parked)])).toEqual([
      [`Export ${agent}`, "draft", false],
      [`First ${agent}`, "approved", false],
      [`Later ${agent}`, "draft", true],
      [`Queued ${agent}`, "draft", false]
    ]);
    const exportPlan = project.plans[0];
    expect(project.tasks.filter((t) => t.planId === exportPlan.id).map((t) => t.owner ?? "agent")).toEqual(["agent", "operator"]);
  });

  it("routes Claude Project requests from the checkout even without a personal skill install", () => {
    expect(readFileSync(path.join(repo, "CLAUDE.md"), "utf8")).toContain("@AGENTS.md");
    const rules = readFileSync(path.join(repo, "AGENTS.md"), "utf8").replace(/\s+/g, " ");
    expect(rules).toMatch(/Claude Project .*Saving a plan to Operator.*src\/agentSetup\/arcadia-agent-ask\.SKILL\.md/);
    expect(skill.split("## Workflow")[0].replace(/\s+/g, " ")).toContain("preview receipt never proves an Operator save");
    const saving = skill.split("## Saving a plan to Operator")[1].split("## ")[0].replace(/\s+/g, " ");
    expect(saving).toContain("no command syntax or second approval");
    expect(saving).toContain("specific missing capability or the actual error");
    expect(saving).toContain("report the save as unverified");
    expect(saving).toContain("Never fall back to an Ask");
  });

  it("runs the skill's plain-language examples against the named project and returns only real receipts", async () => {
    const { stateDir, stranger } = setUp();
    const api = new LoopApi(stateDir);
    api.registerProject({ slug: "other", title: "Other", repoPath: stranger });
    api.store.writeConfig({ ...api.store.readConfig(), appUrl: "https://operator.example" });
    const status = await cli([...skillCommand("arcadia loop status --json", {}), "--state", stateDir], stranger);
    const projects: { slug: string; title: string }[] = JSON.parse(status.out).projects;
    const steps = [
      { title: "Build", persona: "ellis", acceptance: ["PDF opens"] },
      { title: "Check", owner: "operator", instructions: ["Open the PDF", "Check totals"] }
    ];
    // Exercise the actual placement arguments paired with each utterance in the skill.
    const save = (request: string, title: string, state = stateDir, planSteps = steps) => {
      const row = skill.split("\n").find((line) => line.startsWith(`| ${request} |`))!;
      const placement = skillTokens(row.split("`")[1]);
      const project = projects.find((p) => request.includes(p.title))!;
      const args = skillCommand("arcadia loop save-plan", {
        "<project>": project.slug,
        "<plan json>": JSON.stringify({ title, outcome: "Export", acceptance: ["Opens"], steps: planSteps }),
        "<draft|queued|first|back-burner>": placement[1]
      });
      expect(placement[0]).toBe("--to");
      return cli([...args, ...placement.slice(2), "--state", state], stranger);
    };
    const draft = "Save this plan in Number Trek.";
    const queue = "Save and queue this plan in Number Trek.";
    const first = "Put this plan first in the Number Trek queue.";
    for (const words of [draft, "Save it in Number Trek, maybe queue it later.", "Save it in Number Trek but don't queue it."]) {
      expect((await save(words, "Export")).out).toContain("as a draft.");
    }
    const before = api.getProject("number-trek");
    expect(before.plans).toHaveLength(1);
    expect(before.plans[0].status).toBe("draft");
    const invalid = await save(queue, "Export", stateDir, [steps[0], { ...steps[1], instructions: ["x".repeat(2001)] }]);
    expect(invalid.err).toMatch(/Nothing was saved.*instruction/i);
    expect(api.getProject("number-trek")).toEqual(before);

    const queued = await save(queue, "Export", stateDir, [steps[0], { ...steps[1], instructions: [] }]);
    expect(queued.code).toBe(0);
    expect(queued.out).toContain("“Check” is missing what to do or decide, recommendation, reason, minutes, what it frees, exact link.");
    expect(api.getProject("number-trek").tasks.find((task) => task.owner === "operator")?.instructions).toEqual([{ text: "Check" }]);
    expect(queued.out).toContain('Updated "Export" in Number Trek as queued.');
    expect(queued.out).toContain(`Link: https://operator.example/#/p/number-trek/plan/${before.plans[0].id}`);
    const duplicate = await save(queue, "Export");
    expect(duplicate.code).toBe(1);
    expect(duplicate.err).toMatch(/Nothing was saved.*already here/);
    expect(duplicate.out).toBe("");
    expect((await save(first, "Urgent")).out).toContain("as queued, first in line");
    const project = api.getProject("number-trek");
    expect(project.plans).toHaveLength(2);
    const [top, next] = project.plans.sort((a, b) => a.priority - b.priority);
    expect(top).toMatchObject({ title: "Urgent", status: "approved", operatorWords: { text: first } });
    expect(next).toMatchObject({ title: "Export", status: "approved", operatorWords: { text: queue } });
    expect(project.tasks.filter((t) => t.planId === top.id)).toMatchObject([
      { title: "Build", persona: "ellis" },
      { title: "Check", owner: "operator", instructions: [{ text: "Open the PDF" }, { text: "Check totals" }] }
    ]);
    expect(api.getProject("other").plans).toHaveLength(0);

    const unavailable = path.join(stateDir, "unavailable");
    writeFileSync(unavailable, "not a directory");
    const blocked = await save(queue, "Lost", unavailable);
    expect(blocked.code).toBe(1);
    expect(blocked.err).toMatch(/ENOTDIR|EEXIST|not registered/i);
    expect(blocked.out).toBe("");
    expect(api.getProject("number-trek").plans).toHaveLength(2);
  });

  it("two agents on one draft: the later stale edit is kept beside the newer value, never lost", async () => {
    const { stateDir, checkout } = setUp();
    await asOperatorTerminal(() => cli(["loop", "draft", "consent", "number-trek", "agents", "on", "--state", stateDir], checkout));
    const added = JSON.parse((await submit(checkout, stateDir, { id: "req-codex-a", base: 0, by: "codex", ops: [{ op: "add", kind: "step", text: "Sketch level one" }] })).out);
    const id = added.itemIds[0];
    await submit(checkout, stateDir, { id: "req-claude-b", base: 1, by: "claude", ops: [{ op: "edit", id, text: "Sketch level one on paper" }] });
    const late = JSON.parse((await submit(checkout, stateDir, { id: "req-opencode-c", base: 1, by: "opencode", ops: [{ op: "edit", id, text: "Sketch level one in the app" }] })).out);
    expect(late.outcome).toBe("merged");
    expect(late.conflicts).toEqual([{ itemId: id, field: "text", kept: "Sketch level one on paper", preserved: "Sketch level one in the app" }]);
  });
});
