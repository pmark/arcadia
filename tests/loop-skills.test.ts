import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCloseout, parseWorkReport, skillLines } from "../src/loop/closeout.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { frontmatterDescription, listProjectSkills, skillsBrief } from "../src/loop/skills.js";
import type { LoopPlan, LoopProject, LoopTask } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repoWithSkills(skills: Record<string, string>): string {
  const repo = mkdtempSync(path.join(tmpdir(), "arcadia-skills-"));
  temporary.push(repo);
  for (const [name, text] of Object.entries(skills)) {
    mkdirSync(path.join(repo, ".agents/skills", name), { recursive: true });
    writeFileSync(path.join(repo, ".agents/skills", name, "SKILL.md"), text);
  }
  return repo;
}

const task = (over: Partial<LoopTask> = {}): LoopTask => ({
  id: "t1", planId: "p1", title: "Deploy the worker", acceptance: ["It deploys"], persona: "ellis", status: "done",
  dependsOn: [], order: 1, attempts: [], openCardId: null, createdAt: "x", updatedAt: "x", ...over
});
const plan: LoopPlan = { id: "p1", moduleId: null, title: "Ship", outcome: "Shipped", status: "approved", proposalId: null, priority: 1, approvedAt: null, createdAt: "x", updatedAt: "x" };

describe("project skills", () => {
  it("lists a project's skills with their one-line descriptions", () => {
    const repo = repoWithSkills({
      "deploy-workers": "---\nname: deploy-workers\ndescription: \"How to deploy this project's Cloudflare Workers\"\n---\nBody",
      "no-front-matter": "Just text"
    });
    mkdirSync(path.join(repo, ".agents/skills/empty-folder"));
    expect(listProjectSkills(repo)).toEqual([
      { name: "deploy-workers", description: "How to deploy this project's Cloudflare Workers" },
      { name: "no-front-matter", description: "" }
    ]);
    expect(listProjectSkills(path.join(repo, "missing"))).toEqual([]);
    expect(frontmatterDescription("---\ndescription: x\n---")).toBe("x");
    expect(frontmatterDescription("---\nname: a\ndescription: >-\n  How to deploy\n  the workers\nlicense: MIT\n---")).toBe("How to deploy the workers");
    expect(frontmatterDescription("---\ndescription: Starts here\n  and wraps\n---")).toBe("Starts here and wraps");
  });

  it("tells a worker that may change the repo when and how to keep a skill, and a read-only one only what exists", () => {
    const skills = [{ name: "deploy-workers", description: "How to deploy" }];
    const writer = skillsBrief(skills, true).join("\n");
    expect(writer).toContain("- deploy-workers: How to deploy");
    expect(writer).toContain("patch the skill you used");
    expect(writer).toContain(".claude/skills/<name> -> ../../.agents/skills/<name>");
    expect(writer).toContain("Never write up failed attempts");
    const reader = skillsBrief([], false).join("\n");
    expect(reader).toContain("no skills yet");
    expect(listProjectSkills(undefined as unknown as string)).toEqual([]);
    expect(listProjectSkills(repoWithSkills({ ".draft": "---\ndescription: hidden\n---\n", real: "---\ndescription: Real.\n---\n" })).map((skill) => skill.name)).toEqual(["real"]);
    expect(reader).not.toContain("Keep a skill");

    const project = { slug: "ppn", title: "PPN", repoPath: "/nowhere", memoryIndex: "docs/INDEX.md", modules: [], proposals: [], plans: [plan], tasks: [] } as unknown as LoopProject;
    const brief = buildPersonaBrief({ project, plan, task: task(), attemptId: "a1", memoryIndex: null, skills });
    expect(brief).toContain("## Project skills");
    expect(brief).toContain("In report, skills: each project skill you created or updated");
    const reviewer = buildPersonaBrief({ project, plan, task: task({ persona: "sage" }), attemptId: "a1", memoryIndex: null, skills });
    expect(reviewer).not.toContain("In report, skills");
    expect(reviewer).not.toContain('"skills":[]');
  });

  it("reads skill changes from a report, keeping only well-formed ones", () => {
    const report = parseWorkReport({ skills: [
      { name: "deploy-workers", action: "updated", summary: "Use wrangler 4" },
      { name: "Bad Name", action: "created" },
      { name: "../escape", action: "created" },
      { name: "x", action: "deleted" }
    ] });
    expect(report?.skills).toEqual([{ name: "deploy-workers", action: "updated", summary: "Use wrangler 4" }]);
    expect(skillLines(report)).toEqual(["Skill updated: deploy-workers (Use wrangler 4)"]);
  });

  it("lists the plan's skills in its close-out, one line per skill", () => {
    const at = new Date("2026-12-13T12:00:00Z");
    const project = {
      plans: [plan],
      tasks: [
        task({ attempts: [{ id: "a1", persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "", links: [], report: { skills: [{ name: "deploy-workers", action: "created", summary: "first" }] } }] }),
        task({ id: "t2", order: 2, attempts: [{ id: "a2", persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "", links: [], report: { skills: [{ name: "deploy-workers", action: "updated", summary: "second" }] } }] })
      ]
    } as unknown as LoopProject;
    const closeout = buildCloseout(project, plan, at);
    expect(closeout.skills).toEqual([{ name: "deploy-workers", action: "created", summary: "second" }]);
    expect(closeout.headline).toBe("2 of 2 steps done; no concerns; 1 skill learned.");
  });

  it("keeps a skill from an earlier attempt when a resumed step reports none, latest finish winning", () => {
    const done = (id: string, endedAt: string, skills?: { name: string; action: "created" | "updated"; summary: string }[]) => ({ id, persona: "ellis", workerId: "w", startedAt: "x", endedAt, outcome: "done", summary: "", links: [], report: skills ? { skills } : {} });
    const project = {
      plans: [plan],
      tasks: [
        task({ attempts: [done("a1", "2026-12-13T10:00:00Z", [{ name: "deploy", action: "created", summary: "first" }]), done("a3", "2026-12-13T12:00:00Z", [{ name: "deploy", action: "updated", summary: "newest" }])] }),
        task({ id: "t2", order: 2, attempts: [done("a2", "2026-12-13T11:00:00Z", [{ name: "deploy", action: "updated", summary: "middle" }]), done("a4", "2026-12-13T13:00:00Z")] })
      ]
    } as unknown as LoopProject;
    expect(buildCloseout(project, plan, new Date("2026-12-13T14:00:00Z")).skills).toEqual([{ name: "deploy", action: "created", summary: "newest" }]);
    // An attempt with no end time stays after the one before it instead of sorting first.
    const undated = { plans: [plan], tasks: [task({ attempts: [done("a1", "2026-12-13T10:00:00Z", [{ name: "deploy", action: "created", summary: "first" }]), { ...done("a2", "", [{ name: "deploy", action: "updated", summary: "second" }]), endedAt: null }] })] } as unknown as LoopProject;
    expect(buildCloseout(undated, plan, new Date("2026-12-13T14:00:00Z")).skills).toEqual([{ name: "deploy", action: "created", summary: "second" }]);
  });

  it("marks a reported skill whose file is not in the Project's checkout yet", () => {
    const repoPath = repoWithSkills({ "deploy-workers": "---\nname: deploy-workers\ndescription: Deploy.\n---\n" });
    const report = { skills: [{ name: "deploy-workers", action: "created" as const, summary: "real" }, { name: "never-written", action: "created" as const, summary: "claimed" }] };
    const project = { repoPath, plans: [plan], tasks: [task({ attempts: [{ id: "a1", persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "", links: [], report }] })] } as unknown as LoopProject;
    expect(buildCloseout(project, plan, new Date("2026-12-13T12:00:00Z")).skills?.map((skill) => skill.summary)).toEqual(["real", "claimed; not in the checkout yet"]);
  });
});
