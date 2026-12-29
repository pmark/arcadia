/**
 * A Project's shared draft (src/loop/drafts.ts): one Design that becomes a
 * linked draft Plan, with immutable revisions, retry-safe request ids and
 * typed receipts, through LoopApi, the CLI and the Operator API. Fixtures
 * only: two throwaway Projects in a temp folder, no live state.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { DraftRefusal, ProjectDrafts, mainCheckoutOf, type DraftChange, type DraftOp, type DraftReceipt, type DraftSubmitInput } from "../src/loop/drafts.js";
import { LoopStore } from "../src/loop/store.js";
import { registerLoopCommands } from "../src/commands/loop.js";
import { operatorAppHandler } from "../apps/web/server/host.ts";
import { createFixtureSource } from "../apps/web/src/fixtures/source.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-drafts-"));
  temporary.push(dir);
  return dir;
}

const AT = new Date("2026-12-14T18:00:00Z");

/** Two Projects, each a git checkout; Number Trek also has a worktree (a .git file, as git writes it). */
function setUp() {
  const root = tempDir();
  const stateDir = path.join(root, "state");
  const trek = path.join(root, "number-trek");
  const other = path.join(root, "other");
  for (const repo of [trek, other]) mkdirSync(path.join(repo, ".git"), { recursive: true });
  const gitdir = path.join(trek, ".git", "worktrees", "wt1");
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(path.join(gitdir, "commondir"), "../..\n");
  const worktree = path.join(root, "runs", "wt1");
  mkdirSync(path.join(worktree, "src"), { recursive: true });
  writeFileSync(path.join(worktree, ".git"), `gitdir: ${gitdir}\n`);
  const api = new LoopApi(stateDir, {}, () => AT);
  api.registerProject({ slug: "number-trek", title: "Number Trek", repoPath: trek });
  api.registerProject({ slug: "other", title: "Other", repoPath: other });
  return { root, stateDir, trek, other, worktree, api };
}

function refusal(fn: () => unknown): DraftRefusal {
  try {
    fn();
  } catch (error) {
    if (error instanceof DraftRefusal) return error;
    throw error;
  }
  throw new Error("expected a DraftRefusal");
}

const draftFile = (stateDir: string, slug: string) => path.join(stateDir, "drafts", `${slug}.json`);
const claude = { surface: "claude" as const, name: "Ellis" };
const operator = { surface: "operator" as const };

function consented() {
  const env = setUp();
  env.api.drafts.setConsent("number-trek", "agents", "on", "cli");
  env.api.drafts.setConsent("number-trek", "operator", "on", "operator-app");
  return env;
}

describe("the passing idea back burner", () => {
  it("asks once without keeping the words or request, then finds the exact words after reopening state", () => {
    const { api, stateDir } = setUp();
    const words = "  Keep the rover's café checklist — and its  spacing.  ";
    const input: DraftSubmitInput = {
      by: operator, requestId: "passing-idea-001", baseRevision: 0,
      ops: [{ op: "add", kind: "idea", text: words }],
    };
    const project = "number-trek";
    const before = new LoopStore(stateDir).readProject(project);
    expect(refusal(() => api.drafts.submit(project, input)).code).toBe("no-consent");
    const asked = readFileSync(draftFile(stateDir, project), "utf8");
    expect(asked).not.toContain(words);
    expect(asked).not.toContain(input.requestId);
    expect(refusal(() => api.drafts.submit(project, input)).code).toBe("no-consent");
    expect(readFileSync(draftFile(stateDir, project), "utf8")).toBe(asked);

    api.drafts.setConsent(project, "operator", "on", "operator-app", true);
    expect(api.drafts.setConsent(project, "operator", "off", "operator-app", true).consent.operator).toBe("on");
    api.drafts.setConsent("other", "operator", "off", "cli");
    expect(refusal(() => api.drafts.submit("other", input)).code).toBe("excluded");
    expect(readFileSync(draftFile(stateDir, "other"), "utf8")).not.toContain(words);
    const receipt = api.drafts.submit(project, input);
    expect(receipt.writes).toEqual({ draft: true, plans: false, tasks: false, cards: false, governedDocuments: false });

    const reopened = new ProjectDrafts(new LoopStore(stateDir));
    expect(reopened.submit(project, input).replayed).toBe(true);
    expect(reopened.context(project)).toMatchObject({ plan: null, design: { items: [{ id: receipt.itemIds[0], kind: "idea", text: words }] } });
    expect(new LoopStore(stateDir).readProject(project)).toEqual(before);
    expect(refusal(() => reopened.submit(project, { ...input, by: claude })).code).toBe("invalid");
  });

  it("keeps an idea beside a step by a checked ref, words verbatim, and refuses any other field", () => {
    const { api } = consented();
    const words = " Next: pin the clock and rerun the check. ";
    const pr = "https://github.com/example/number-trek/pull/21";
    const receipt = api.drafts.submit("number-trek", { by: operator, requestId: "beside-1", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: words, ref: pr }] });
    expect(api.drafts.context("number-trek").design.items).toMatchObject([{ id: receipt.itemIds[0], kind: "idea", text: words, ref: pr }]);
    expect(refusal(() => api.drafts.submit("number-trek", { by: operator, requestId: "beside-2", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "x", ref: "/etc/passwd" }] })).code).toBe("invalid");
    expect(refusal(() => api.drafts.submit("number-trek", { by: operator, requestId: "beside-3", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "x", ref: "task_0123456789" }] })).code).toBe("invalid");
    expect(refusal(() => api.drafts.submit("number-trek", { by: operator, requestId: "beside-4", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "x", source: "msg:1" }] })).code).toBe("invalid");
  });

  it("keeps an idea beside a board step that has no task or pull request, and only this Project's", () => {
    const { api } = consented();
    api.importBoard({ title: "Focus Board", projects: [{ slug: "number-trek", title: "Number Trek" }], steps: [
      { code: "NT-9", project: "number-trek", kind: "you", title: "Pick icons" }
    ] });
    const keep = (requestId: string, ref: string) => api.drafts.submit("number-trek", { by: operator, requestId, baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "Next: compare both icons", ref }] });
    keep("beside-step-1", "step:NT-9");
    expect(api.drafts.context("number-trek").design.items).toMatchObject([{ text: "Next: compare both icons", ref: "step:NT-9" }]);
    expect(refusal(() => keep("beside-step-2", "step:NT-10")).code).toBe("invalid");
    // A retry whose first answer was lost is still answered after the step leaves the board.
    writeFileSync(path.join(api.store.stateDir, "board.json"), "{");
    expect(keep("beside-step-1", "step:NT-9").replayed).toBe(true);
  });

  it("records related ideas as host links that survive a restart, a drop and a bring-back", () => {
    const { api, stateDir } = consented();
    const slug = "number-trek";
    const keep = (requestId: string, text: string) => api.drafts.submit(slug, { by: operator, requestId, baseRevision: 0, ops: [{ op: "add", kind: "idea", text }] }).itemIds[0]!;
    const shed = keep("related-shed", "Paint the shed green this spring.");
    const rover = keep("related-rover", "Give the rover checklist a café stop.");
    const cafe = keep("related-cafe", "Keep the rover checklist beside the café.");
    const map = (drafts: ProjectDrafts = api.drafts) => Object.fromEntries(drafts.context(slug).design.items.map((item) => [item.id, item.related ?? []]));
    const linked = { [shed]: [], [rover]: [cafe], [cafe]: [rover] };
    expect(map()).toEqual(linked);
    // The link is in the stored record, not recomputed by a reader.
    const stored = JSON.parse(readFileSync(draftFile(stateDir, slug), "utf8")) as { changes: DraftChange[] };
    expect(stored.changes.at(-1)!.ops).toEqual([{ op: "add", kind: "idea", text: "Keep the rover checklist beside the café.", related: [rover] }]);
    expect(map(new ProjectDrafts(new LoopStore(stateDir)))).toEqual(linked);
    // A client can't set links itself.
    expect(refusal(() => api.drafts.submit(slug, { by: operator, requestId: "related-forged", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "x", related: [shed] }] })).code).toBe("invalid");

    let head = api.drafts.context(slug).revision;
    api.drafts.submit(slug, { by: operator, requestId: "related-drop", baseRevision: head, ops: [{ op: "remove", id: cafe }] });
    const afterDrop = api.drafts.context(slug);
    expect(map()).toEqual({ [shed]: [], [rover]: [] });
    expect(afterDrop.design.droppedIdeas).toEqual([{ id: cafe, text: "Keep the rover checklist beside the café." }]);
    // A new idea doesn't link to one that is gone.
    const later = keep("related-later", "The café rover checklist again.");
    expect(map()[later]).toEqual([rover]);

    expect(refusal(() => api.drafts.submit(slug, { by: claude, requestId: "related-agent", baseRevision: api.drafts.context(slug).revision, ops: [{ op: "restore", id: cafe }] })).code).toBe("invalid");
    expect(refusal(() => api.drafts.submit(slug, { by: operator, requestId: "related-stale", baseRevision: head, ops: [{ op: "restore", id: cafe }] })).code).toBe("stale");
    head = api.drafts.context(slug).revision;
    api.drafts.submit(slug, { by: operator, requestId: "related-back", baseRevision: head, ops: [{ op: "restore", id: cafe }] });
    const restored = { [shed]: [], [rover]: [cafe, later], [cafe]: [rover], [later]: [rover] };
    expect(map()).toEqual(restored);
    expect(api.drafts.context(slug).design.droppedIdeas).toBeUndefined();
    expect(map(new ProjectDrafts(new LoopStore(stateDir)))).toEqual(restored);
  });

  it("links ideas kept before links were recorded, by the same rule on replay", () => {
    const { api, stateDir } = consented();
    const slug = "number-trek";
    const rover = api.drafts.submit(slug, { by: operator, requestId: "legacy-rover", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "Give the rover checklist a café stop." }] }).itemIds[0]!;
    const cafe = api.drafts.submit(slug, { by: operator, requestId: "legacy-cafe", baseRevision: 0, ops: [{ op: "add", kind: "idea", text: "Keep the rover checklist beside the café." }] }).itemIds[0]!;
    // Strip the recorded links, as a journal written before this change has none.
    const file = draftFile(stateDir, slug);
    const stored = JSON.parse(readFileSync(file, "utf8")) as { changes: Array<{ ops: Array<Record<string, unknown>> }> };
    for (const change of stored.changes) for (const op of change.ops) delete op.related;
    writeFileSync(file, JSON.stringify(stored));
    const items = new ProjectDrafts(new LoopStore(stateDir)).context(slug).design.items;
    expect(Object.fromEntries(items.map((item) => [item.id, item.related]))).toEqual({ [rover]: [cafe], [cafe]: [rover] });
  });
});

describe("resolving the Project", () => {
  it("names a Project from its checkout, a subfolder or a worktree, and by slug", () => {
    const { api, trek, worktree } = setUp();
    expect(mainCheckoutOf(path.join(worktree, "src"))).toBe(mainCheckoutOf(trek));
    expect(api.drafts.resolve({ cwd: path.join(worktree, "src") })).toMatchObject({ slug: "number-trek", via: "folder" });
    expect(api.drafts.resolve({ cwd: trek })).toMatchObject({ slug: "number-trek" });
    expect(api.drafts.resolve({ project: "other" })).toMatchObject({ slug: "other", via: "slug" });
    expect(api.drafts.resolve({ project: "number-trek", cwd: worktree })).toMatchObject({ slug: "number-trek" });
  });

  it("refuses unknown and ambiguous Projects", () => {
    const { api, root, trek, worktree } = setUp();
    const stranger = path.join(root, "stranger");
    mkdirSync(path.join(stranger, ".git"), { recursive: true });
    expect(refusal(() => api.drafts.resolve({ cwd: stranger })).code).toBe("unknown-project");
    expect(refusal(() => api.drafts.resolve({ project: "nope" })).code).toBe("unknown-project");
    expect(refusal(() => api.drafts.resolve({ project: "other", cwd: worktree })).code).toBe("ambiguous-project");
    api.registerProject({ slug: "trek-twin", title: "Twin", repoPath: trek });
    expect(refusal(() => api.drafts.resolve({ cwd: worktree })).code).toBe("ambiguous-project");
  });
});

describe("consent and privacy", () => {
  it("keeps nothing until the operator turns capture on for that scope", () => {
    const { api, stateDir } = setUp();
    const add: DraftOp[] = [{ op: "add", kind: "choice", text: "One continuous 3D journey" }];
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-noconsent-1", baseRevision: 0, by: claude, ops: add })).code).toBe("no-consent");
    expect(existsSync(draftFile(stateDir, "number-trek"))).toBe(false);

    api.drafts.setConsent("number-trek", "operator", "on", "operator-app");
    // The operator's consent for their own surface doesn't cover the coding agents.
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-noconsent-2", baseRevision: 0, by: claude, ops: add })).code).toBe("no-consent");
    api.drafts.setConsent("number-trek", "agents", "off", "cli");
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-excluded-1", baseRevision: 0, by: claude, ops: add })).code).toBe("excluded");
    expect(readFileSync(draftFile(stateDir, "number-trek"), "utf8")).not.toContain("continuous");
    expect(api.drafts.context("number-trek")).toMatchObject({ revision: 0, consent: { operator: "on", agents: "off" } });
  });

  it("answers a private turn without storing it, and refuses an unknown Project", () => {
    const { api, stateDir } = consented();
    const before = readFileSync(draftFile(stateDir, "number-trek"), "utf8");
    const receipt = api.drafts.submit("number-trek", { requestId: "req-private-1", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "constraint", text: "my private worry" }], private: true });
    expect(receipt).toMatchObject({ outcome: "not-persisted", revision: null, writes: { draft: false } });
    expect(readFileSync(draftFile(stateDir, "number-trek"), "utf8")).toBe(before);
    expect(refusal(() => api.drafts.submit("ghost", { requestId: "req-ghost-01", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "choice", text: "x" }] })).code).toBe("unknown-project");
    expect(existsSync(draftFile(stateDir, "ghost"))).toBe(false);
  });

  it("isolates two Projects: no shared content and no cross-Project refs", () => {
    const { api } = consented();
    api.drafts.setConsent("other", "agents", "on", "cli");
    api.drafts.submit("number-trek", { requestId: "req-trek-0001", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "choice", text: "Trek only" }] });
    expect(api.drafts.context("other").design.items).toEqual([]);
    const otherPlan = api.addProposal("other", { title: "Other idea" });
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-leak-0001", baseRevision: 1, by: claude, ops: [{ op: "add", kind: "artifact", text: "theirs", ref: otherPlan.id }] })).code).toBe("invalid");
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-leak-0002", baseRevision: 1, by: claude, ops: [{ op: "add", kind: "artifact", text: "theirs", ref: "asset:other/report.md" }] })).code).toBe("invalid");
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-leak-0003", baseRevision: 1, by: claude, ops: [{ op: "add", kind: "artifact", text: "abs", ref: "/Users/someone/other/notes.md" }] })).code).toBe("invalid");
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-leak-0004", baseRevision: 1, by: claude, ops: [{ op: "add", kind: "artifact", text: "up", ref: "../other/notes.md" }] })).code).toBe("invalid");
    expect(api.drafts.context("number-trek").revision).toBe(1);
  });

  it("redacts secret values before keeping text", () => {
    const { api } = consented();
    api.drafts.submit("number-trek", { requestId: "req-secret-01", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "constraint", text: "use token ghp_abcdefghijklmnopqrstuvwxyz0123 for CI" }] });
    expect(JSON.stringify(api.drafts.context("number-trek"))).not.toContain("ghp_abcdefghijklmnop");
  });
});

describe("one evolving Design and its draft Plan", () => {
  it("keeps attributed kinds distinct and links a draft Plan once steps appear", () => {
    const { api, stateDir } = consented();
    const projectBefore = readFileSync(path.join(stateDir, "projects", "number-trek.json"), "utf8");
    const first = api.drafts.submit("number-trek", {
      requestId: "req-design-01", baseRevision: 0, by: operator, ops: [
        { op: "title", text: "Number Trek journey" },
        { op: "add", kind: "choice", text: "One continuous 3D journey" },
        { op: "add", kind: "constraint", text: "No grade estimates" },
        { op: "add", kind: "artifact", text: "UX worker report", ref: "docs/Number-Trek-UX-worker-report-v2.md", refRevision: "sha256:9f2c" }
      ]
    });
    const second = api.drafts.submit("number-trek", { requestId: "req-design-02", baseRevision: 1, by: claude, ops: [{ op: "add", kind: "suggestion", text: "Unique traveling companions" }] });
    let view = api.drafts.context("number-trek");
    expect(view.plan).toBeNull();
    expect(view.design.items.map((i) => [i.kind, i.by.surface])).toEqual([["choice", "operator"], ["constraint", "operator"], ["artifact", "operator"], ["suggestion", "claude"]]);
    expect(view.design.items[2]).toMatchObject({ ref: "docs/Number-Trek-UX-worker-report-v2.md", refRevision: "sha256:9f2c" });

    api.drafts.submit("number-trek", { requestId: "req-steps-001", baseRevision: 2, by: claude, ops: [
      { op: "add", kind: "step", text: "Build the continuous path" },
      { op: "add", kind: "step", text: "Disable a sticker on collision" }
    ] });
    view = api.drafts.context("number-trek");
    expect(view.design.id).toMatch(/^dsg_/);
    expect(view.plan).toMatchObject({ designId: view.design.id, status: "draft" });
    expect(view.plan?.steps.map((s) => s.text)).toEqual(["Build the continuous path", "Disable a sticker on collision"]);
    // The same Design evolves: its id is stable across revisions.
    expect(api.drafts.context("number-trek").design.id).toBe(view.design.id);
    expect(first.itemIds).toHaveLength(4);
    expect(second.outcome).toBe("applied");

    // Never writes a Plan, task, card or governed document.
    expect(readFileSync(path.join(stateDir, "projects", "number-trek.json"), "utf8")).toBe(projectBefore);
    expect(existsSync(path.join(stateDir, "cards.json"))).toBe(false);
    expect(view.authority).toEqual({ approves: false, starts: false, writesPlans: false, writesGovernedDocuments: false });
  });

  it("coalesces turn-by-turn edits into the same item, with no new revision for a no-op", () => {
    const { api, stateDir } = consented();
    const added = api.drafts.submit("number-trek", { requestId: "req-coal-0001", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "choice", text: "1 continuous" }] });
    const id = added.itemIds[0] as string;
    api.drafts.submit("number-trek", { requestId: "req-coal-0002", baseRevision: 1, by: claude, ops: [{ op: "edit", id, text: "One continuous journey" }] });
    api.drafts.submit("number-trek", { requestId: "req-coal-0003", baseRevision: 2, by: operator, ops: [{ op: "edit", id, text: "One continuous 3D journey" }] });
    const same = api.drafts.submit("number-trek", { requestId: "req-coal-0004", baseRevision: 3, by: claude, ops: [{ op: "edit", id, text: "One continuous 3D journey" }] });
    expect(same).toMatchObject({ outcome: "unchanged", revision: null, headRevision: 3, writes: { draft: false } });
    const view = api.drafts.context("number-trek");
    expect(view.design.items).toHaveLength(1);
    expect(view.design.items[0]).toMatchObject({ id, text: "One continuous 3D journey", by: claude, lastBy: operator });
    expect(view.revision).toBe(3);
    expect(existsSync(path.join(stateDir, "cards.json"))).toBe(false);
  });
});

describe("revisions, request ids and merging", () => {
  it("replays the same receipt and refuses a changed request under a used id", () => {
    const { api } = consented();
    const input = { requestId: "req-replay-01", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "choice", text: "Stickers" }] as DraftOp[] };
    const first = api.drafts.submit("number-trek", input);
    const again = api.drafts.submit("number-trek", structuredClone(input));
    expect(again).toEqual({ ...first, replayed: true });
    expect(api.drafts.context("number-trek").design.items).toHaveLength(1);
    const reused = refusal(() => api.drafts.submit("number-trek", { ...input, ops: [{ op: "add", kind: "choice", text: "Stickers!" }] }));
    expect(reused.code).toBe("request-reused");
    expect(api.drafts.context("number-trek").revision).toBe(1);
  });

  it("merges independent edits, preserves conflicting values and refuses stale removals", () => {
    const { api } = consented();
    const made = api.drafts.submit("number-trek", { requestId: "req-merge-001", baseRevision: 0, by: operator, ops: [
      { op: "add", kind: "choice", text: "Companions" },
      { op: "add", kind: "artifact", text: "Report", ref: "docs/report.md", refRevision: "r1" },
      { op: "add", kind: "suggestion", text: "Sound effects" }
    ] });
    const [companions, report, sound] = made.itemIds as string[];
    // Both authors read revision 1.
    const a = api.drafts.submit("number-trek", { requestId: "req-merge-002", baseRevision: 1, by: claude, ops: [{ op: "edit", id: report, refRevision: "r2" }, { op: "edit", id: companions, text: "Unique traveling companions" }] });
    const b = api.drafts.submit("number-trek", { requestId: "req-merge-003", baseRevision: 1, by: operator, ops: [{ op: "edit", id: report, text: "UX worker report" }, { op: "edit", id: companions, text: "Two companions" }] });
    expect(a.outcome).toBe("applied");
    expect(b).toMatchObject({ outcome: "merged", revision: 3, conflicts: [{ itemId: companions, field: "text", kept: "Unique traveling companions", preserved: "Two companions" }] });
    let items = new Map(api.drafts.context("number-trek").design.items.map((i) => [i.id, i]));
    // Different fields of one item merge.
    expect(items.get(report)).toMatchObject({ text: "UX worker report", refRevision: "r2" });
    expect(items.get(companions)?.conflicts).toEqual([{ field: "text", value: "Two companions", by: operator, revision: 3 }]);

    // A removal based on a revision before someone else's change is stale, and writes nothing.
    const stale = refusal(() => api.drafts.submit("number-trek", { requestId: "req-merge-004", baseRevision: 1, by: claude, ops: [{ op: "remove", id: companions }] }));
    expect(stale.code).toBe("stale");
    expect(api.drafts.context("number-trek").revision).toBe(3);
    // An untouched item can be removed from the same old base.
    expect(api.drafts.submit("number-trek", { requestId: "req-merge-005", baseRevision: 1, by: claude, ops: [{ op: "remove", id: sound }] }).outcome).toBe("merged");

    // An author who has seen the conflict settles it.
    api.drafts.submit("number-trek", { requestId: "req-merge-006", baseRevision: 4, by: operator, ops: [{ op: "edit", id: companions, text: "Two unique traveling companions" }] });
    items = new Map(api.drafts.context("number-trek").design.items.map((i) => [i.id, i]));
    expect(items.get(companions)).toMatchObject({ text: "Two unique traveling companions" });
    expect(items.get(companions)?.conflicts).toBeUndefined();
    expect(items.has(sound)).toBe(false);
    expect(api.drafts.context("number-trek").design.removedCount).toBe(1);
  });

  it("refuses a base revision ahead of the head", () => {
    const { api } = consented();
    expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-ahead-001", baseRevision: 5, by: claude, ops: [{ op: "add", kind: "choice", text: "x" }] })).code).toBe("stale");
  });
});

describe("restart, reconnect and concurrency", () => {
  it("survives a restart exactly and catches up an author that missed updates", () => {
    const { api, stateDir } = consented();
    const r1 = api.drafts.submit("number-trek", { requestId: "req-restart-1", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "artifact", text: "Report", ref: "docs/report.md", refRevision: "abc123" }] });
    api.drafts.submit("number-trek", { requestId: "req-restart-2", baseRevision: 1, by: operator, ops: [{ op: "edit", id: r1.itemIds[0] as string, text: "Corrected report title" }] });
    api.drafts.submit("number-trek", { requestId: "req-restart-3", baseRevision: 2, by: claude, ops: [{ op: "add", kind: "step", text: "Ship it" }] });
    const before = api.drafts.context("number-trek");

    const restarted = new LoopApi(stateDir, {}, () => AT);
    expect(restarted.drafts.context("number-trek")).toEqual(before);
    expect(restarted.drafts.context("number-trek").design.items[0]).toMatchObject({ text: "Corrected report title", refRevision: "abc123" });
    // A replay after the restart answers the same.
    expect(restarted.drafts.submit("number-trek", { requestId: "req-restart-1", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "artifact", text: "Report", ref: "docs/report.md", refRevision: "abc123" }] })).toEqual({ ...r1, replayed: true });

    // An author who last saw revision 1 reconnects and gets exactly what it missed.
    const missed = restarted.drafts.context("number-trek", 1);
    expect(missed.changes?.map((c) => [c.revision, c.requestId, c.by.surface])).toEqual([[2, "req-restart-2", "operator"], [3, "req-restart-3", "claude"]]);
    expect(restarted.drafts.context("number-trek", 3).changes).toEqual([]);
    expect(refusal(() => restarted.drafts.context("number-trek", 9)).code).toBe("invalid");
  });

  it("keeps every concurrent edit from separate processes, each at its own revision", async () => {
    const { stateDir } = consented();
    const moduleUrl = pathToFileURL(path.resolve(import.meta.dirname, "../src/loop/drafts.ts")).href;
    const storeUrl = pathToFileURL(path.resolve(import.meta.dirname, "../src/loop/store.ts")).href;
    const script = `import { ProjectDrafts } from ${JSON.stringify(moduleUrl)};\nimport { LoopStore } from ${JSON.stringify(storeUrl)};\n` +
      `const drafts = new ProjectDrafts(new LoopStore(process.argv[1]));\n` +
      `process.stdout.write("READY\\n");\n` +
      `process.stdin.once("data", () => { const r = drafts.submit("number-trek", { requestId: "req-proc-" + process.argv[2], baseRevision: 0, by: { surface: "codex" }, ops: [{ op: "add", kind: "suggestion", text: "From process " + process.argv[2] }] }); process.stdout.write(JSON.stringify(r) + "\\n"); });`;
    const start = (n: number) => {
      let out = "";
      let ready!: () => void;
      const isReady = new Promise<void>((r) => (ready = r));
      const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, stateDir, String(n)], { cwd: path.resolve(import.meta.dirname, ".."), stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      child.stderr.setEncoding("utf8").on("data", (c: string) => (err += c));
      const done = new Promise<DraftReceipt>((resolve, reject) => {
        child.stdout.setEncoding("utf8").on("data", (c: string) => {
          out += c;
          if (out.includes("READY\n")) ready();
        });
        child.once("close", (code) => (code === 0 ? resolve(JSON.parse(out.split("READY\n").at(-1)?.trim() ?? "") as DraftReceipt) : reject(new Error(`child ${n} exited ${code}: ${err}`))));
      });
      return { child, isReady, done };
    };
    const children = [1, 2, 3, 4].map(start);
    await Promise.all(children.map((c) => c.isReady));
    for (const c of children) c.child.stdin.end("go");
    const receipts = await Promise.all(children.map((c) => c.done));
    expect(receipts.map((r) => r.revision).sort()).toEqual([1, 2, 3, 4]);
    const view = new ProjectDrafts(new LoopStore(stateDir)).context("number-trek");
    expect(view.revision).toBe(4);
    expect(view.design.items.map((i) => i.text).sort()).toEqual(["From process 1", "From process 2", "From process 3", "From process 4"]);
  }, 60_000);
});

describe("capture holds no authority", () => {
  it("can't approve, start or change a Plan, and leaves an approved Plan as it was", () => {
    const { api, stateDir } = consented();
    const plan = api.addPlan("number-trek", { title: "Approved work", outcome: "Done" });
    api.addTask("number-trek", { planId: plan.id, title: "Do it", acceptance: ["It is done"] });
    api.setPlanStatus("number-trek", plan.id, "approved");
    const before = readFileSync(path.join(stateDir, "projects", "number-trek.json"), "utf8");
    for (const op of [{ op: "approve", id: plan.id }, { op: "start", id: plan.id }, { op: "add", kind: "step", text: "x", status: "approved" }, { op: "add", kind: "plan", text: "x" }]) {
      expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-authority", baseRevision: 0, by: operator, ops: [op as never] })).code).toBe("invalid");
    }
    // Citing the approved Plan as an artifact is fine; it stays exactly as it was.
    api.drafts.submit("number-trek", { requestId: "req-authority-ok", baseRevision: 0, by: operator, ops: [{ op: "add", kind: "artifact", text: "The approved plan", ref: plan.id }, { op: "add", kind: "step", text: "Next step" }] });
    expect(readFileSync(path.join(stateDir, "projects", "number-trek.json"), "utf8")).toBe(before);
    expect(api.drafts.context("number-trek").plan?.status).toBe("draft");
    expect(existsSync(path.join(stateDir, "cards.json"))).toBe(false);
  });

  it("imports nothing that could launch, settle or write governed records", () => {
    const source = readFileSync(path.resolve(import.meta.dirname, "../src/loop/drafts.ts"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(["../sessions/validationEvidence.js", "./store.js", "./types.js", "node:crypto", "node:fs", "node:path"]);
  });
});

describe("the CLI", () => {
  async function cli(args: string[], cwd?: string): Promise<{ out: string; err: string; code: number }> {
    let out = "";
    let err = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
    const ewrite = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((err += String(chunk)), true));
    const cwdSpy = cwd ? vi.spyOn(process, "cwd").mockReturnValue(cwd) : null;
    process.exitCode = 0;
    try {
      const program = new Command().exitOverride();
      registerLoopCommands(program);
      await program.parseAsync(["node", "arcadia", "loop", ...args]);
      return { out, err, code: Number(process.exitCode ?? 0) };
    } finally {
      write.mockRestore();
      ewrite.mockRestore();
      cwdSpy?.mockRestore();
      process.exitCode = 0;
    }
  }

  async function asTerminal<T>(fn: () => Promise<T>, tty = true): Promise<T> {
    const saved = [Object.getOwnPropertyDescriptor(process.stdin, "isTTY"), Object.getOwnPropertyDescriptor(process.stdout, "isTTY")] as const;
    Object.defineProperty(process.stdin, "isTTY", { value: tty, configurable: true });
    Object.defineProperty(process.stdout, "isTTY", { value: tty, configurable: true });
    try {
      return await fn();
    } finally {
      for (const [stream, d] of [[process.stdin, saved[0]], [process.stdout, saved[1]]] as const) {
        if (d) Object.defineProperty(stream, "isTTY", d);
        else delete (stream as { isTTY?: boolean }).isTTY;
      }
    }
  }

  it("resolves the worktree's Project, submits with a typed receipt and shows the draft", async () => {
    const { stateDir, worktree } = setUp();
    // The operator's own terminal: interactive stdin and stdout.
    const consent = await asTerminal(() => cli(["draft", "consent", "number-trek", "agents", "on", "--state", stateDir, "--json"]));
    expect(JSON.parse(consent.out)).toEqual({ operator: null, agents: "on" });
    const ops = JSON.stringify([{ op: "add", kind: "choice", text: "One continuous journey" }]);
    const submitted = await cli(["draft", "submit", "--request-id", "req-cli-0001", "--base", "0", "--by", "claude", "--ops", ops, "--state", stateDir, "--json"], worktree);
    expect(submitted.code).toBe(0);
    expect(JSON.parse(submitted.out)).toMatchObject({ kind: "draft-receipt", project: "number-trek", outcome: "applied", revision: 1 });
    const replay = await cli(["draft", "submit", "--request-id", "req-cli-0001", "--base", "0", "--by", "claude", "--ops", ops, "--state", stateDir, "--json"], worktree);
    expect(JSON.parse(replay.out)).toMatchObject({ replayed: true, revision: 1 });
    const shown = await cli(["draft", "show", "--cwd", worktree, "--since", "0", "--state", stateDir, "--json"]);
    expect(JSON.parse(shown.out)).toMatchObject({ project: "number-trek", revision: 1, changes: [{ revision: 1 }] });
    const text = await cli(["draft", "--project", "number-trek", "--state", stateDir]);
    expect(text.out).toContain("number-trek draft, revision 1");
  });

  it("never lets a coding agent write as the operator or consent for itself", async () => {
    const { stateDir, worktree } = setUp();
    // No interactive terminal, as when a coding agent runs the command.
    const selfConsent = await asTerminal(() => cli(["draft", "consent", "number-trek", "agents", "on", "--state", stateDir, "--json"]), false);
    expect(selfConsent.code).toBe(1);
    expect(selfConsent.err).toContain("can't consent for itself");
    const asOperator = await asTerminal(() => cli(["draft", "consent", "number-trek", "operator", "on", "--state", stateDir, "--json"]), false);
    expect(asOperator.code).toBe(1);
    expect(JSON.parse((await cli(["draft", "show", "--project", "number-trek", "--state", stateDir, "--json"])).out).consent).toEqual({ operator: null, agents: null });

    await asTerminal(() => cli(["draft", "consent", "number-trek", "operator", "on", "--state", stateDir, "--json"]));
    const ops = JSON.stringify([{ op: "add", kind: "choice", text: "Posing as the operator" }]);
    const posing = await cli(["draft", "submit", "--request-id", "req-cli-pose1", "--base", "0", "--by", "operator", "--ops", ops, "--state", stateDir, "--json"], worktree);
    expect(posing.code).toBe(1);
    expect(posing.err).toContain("--by must be one of claude, codex, opencode");

    // Turning capture off needs no terminal: anyone may stop capture.
    const off = await asTerminal(() => cli(["draft", "consent", "number-trek", "operator", "off", "--state", stateDir, "--json"]), false);
    expect(JSON.parse(off.out)).toEqual({ operator: "off", agents: null });
  });

  it("refuses outside a registered Project and keeps existing loop commands", async () => {
    const { stateDir, root } = setUp();
    const out = await cli(["draft", "show", "--cwd", root, "--state", stateDir]);
    expect(out.code).toBe(1);
    expect(out.err).toContain("not in a registered Project");
    const program = new Command();
    registerLoopCommands(program);
    const names = program.commands.find((c) => c.name() === "loop")?.commands.map((c) => c.name());
    for (const name of ["status", "import", "register", "add", "propose", "promote", "plan", "task", "cards", "answer", "tick", "launch", "serve", "draft"]) expect(names).toContain(name);
  });
});

describe("the Operator API", () => {
  async function withServer(stateDir: string, fn: (call: (method: string, p: string, body?: unknown, operatorPress?: boolean) => Promise<{ status: number; json: Record<string, unknown> }>) => Promise<void>) {
    const drafts = new ProjectDrafts(new LoopStore(stateDir));
    const server = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist", drafts, authenticateActivation: (req) => req.headers["x-fixture-operator"] === "yes" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const call = (method: string, p: string, body?: unknown, operatorPress = true) => new Promise<{ status: number; json: Record<string, unknown> }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path: `/api/v1${p}`, headers: body ? { "content-type": "application/json", origin: `http://127.0.0.1:${port}`, ...(operatorPress ? { "x-fixture-operator": "yes" } : {}) } : {} }, (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) as Record<string, unknown> }));
      });
      req.on("error", reject);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
    try {
      await fn(call);
    } finally {
      server.close();
    }
  }

  it("shares the same draft with the CLI's service, writing only as the operator", async () => {
    const { stateDir, api } = setUp();
    await withServer(stateDir, async (call) => {
      const ops = [{ op: "add", kind: "constraint", text: "No grade estimates" }];
      expect(await call("POST", "/drafts/submit", { project: "number-trek", requestId: "req-web-00001", baseRevision: 0, ops })).toMatchObject({ status: 409, json: { refusal: "no-consent" } });
      expect((await call("POST", "/drafts/consent", { project: "number-trek", scope: "operator", state: "on" }, false)).status).toBe(403);
      expect(api.drafts.context("number-trek").consent.operator).toBeNull();
      expect((await call("POST", "/drafts/consent", { project: "number-trek", scope: "operator", state: "on" })).status).toBe(200);
      const made = await call("POST", "/drafts/submit", { project: "number-trek", requestId: "req-web-00001", baseRevision: 0, ops, by: { surface: "claude" } });
      expect(made).toMatchObject({ status: 200, json: { kind: "draft-receipt", outcome: "applied", revision: 1 } });
      // The app can't claim to be a coding agent: the body's "by" is ignored.
      expect(api.drafts.context("number-trek").design.items[0].by).toEqual({ surface: "operator" });
      const view = await call("GET", "/drafts?project=number-trek&since=0");
      expect(view).toMatchObject({ status: 200, json: { revision: 1, changes: [{ requestId: "req-web-00001" }] } });
      expect((await call("GET", "/drafts?project=ghost")).status).toBe(404);
      expect((await call("GET", "/drafts?project=number-trek&since=x")).status).toBe(400);
      expect(await call("POST", "/drafts/submit", { project: "number-trek", requestId: "req-web-00001", baseRevision: 0, ops: [{ op: "add", kind: "constraint", text: "changed" }] })).toMatchObject({ status: 409, json: { refusal: "request-reused" } });
    });
  });

  it("answers that drafts are off when the host didn't mount them", async () => {
    const server = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const status = await new Promise<number>((resolve) => request({ host: "127.0.0.1", port, path: "/api/v1/drafts?project=x" }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).end());
    server.close();
    expect(status).toBe(503);
  });
});

describe("live Operator use: sources, settling conflicts, change stamps", () => {
  it("keeps a pointer to the conversation message an item came from, never another kind of source", () => {
    const { api } = consented();
    const r = api.drafts.submit("number-trek", { requestId: "req-source-01", baseRevision: 0, by: operator, ops: [{ op: "add", kind: "choice", text: "One journey", source: "msg:msg-abc123" }] });
    expect(api.drafts.context("number-trek").design.items[0]).toMatchObject({ id: r.itemIds[0], source: "msg:msg-abc123" });
    for (const source of ["https://example.com", "/etc/passwd", "msg:", "msg:../x"]) {
      expect(refusal(() => api.drafts.submit("number-trek", { requestId: "req-source-02", baseRevision: 1, by: operator, ops: [{ op: "add", kind: "choice", text: "x", source }] })).code).toBe("invalid");
    }
  });

  it("settles a conflict when an author who saw it restates the kept value, and lets unrelated items change meanwhile", () => {
    const { api } = consented();
    const add = api.drafts.submit("number-trek", { requestId: "req-settle-01", baseRevision: 0, by: operator, ops: [{ op: "add", kind: "choice", text: "Levels" }, { op: "add", kind: "step", text: "Map it" }] });
    const [id, other] = add.itemIds as string[];
    api.drafts.submit("number-trek", { requestId: "req-settle-02", baseRevision: 1, by: operator, ops: [{ op: "edit", id, text: "One journey" }] });
    const late = api.drafts.submit("number-trek", { requestId: "req-settle-03", baseRevision: 1, by: claude, ops: [{ op: "edit", id, text: "Two chapters" }] });
    expect(late.conflicts).toHaveLength(1);
    // Unrelated work goes on while the conflict waits.
    expect(api.drafts.submit("number-trek", { requestId: "req-settle-04", baseRevision: 3, by: claude, ops: [{ op: "edit", id: other, text: "Map the journey" }] }).outcome).toBe("applied");
    expect(api.drafts.context("number-trek").design.items.find((i) => i.id === id)?.conflicts).toHaveLength(1);
    // Restating the same value from a base before the conflict changes nothing.
    expect(api.drafts.submit("number-trek", { requestId: "req-settle-05", baseRevision: 2, by: operator, ops: [{ op: "edit", id, text: "One journey" }] }).outcome).toBe("unchanged");
    const settled = api.drafts.submit("number-trek", { requestId: "req-settle-06", baseRevision: 4, by: operator, ops: [{ op: "edit", id, text: "One journey" }] });
    expect(settled.outcome).toBe("applied");
    const item = api.drafts.context("number-trek").design.items.find((i) => i.id === id)!;
    expect(item.text).toBe("One journey");
    expect(item.conflicts).toBeUndefined();
  });

  it("refuses unseen conflict removal atomically without changing legacy revision replay", () => {
    const { api, stateDir } = consented();
    const slug = "number-trek";
    const made = api.drafts.submit(slug, { requestId: "req-race-add", baseRevision: 0, by: operator, ops: [
      { op: "add", kind: "artifact", text: "Report", ref: "docs/report.md", source: "msg:original" }
    ] });
    const id = made.itemIds[0]!;
    api.drafts.submit(slug, { requestId: "req-race-keep", baseRevision: 1, by: operator, ops: [{ op: "edit", id, text: "Kept report" }] });
    api.drafts.submit(slug, { requestId: "req-race-first", baseRevision: 1, by: claude, ops: [{ op: "edit", id, text: "First proposal" }] });
    api.drafts.submit(slug, { requestId: "req-race-next", baseRevision: 1, by: claude, ops: [{ op: "edit", id, text: "Unseen proposal" }] });
    const file = draftFile(stateDir, slug);
    const before = readFileSync(file, "utf8");
    const pick: DraftSubmitInput = { requestId: "req-race-pick", baseRevision: 3, by: operator, ops: [{ op: "edit", id, text: "First proposal" }] };
    expect(refusal(() => api.drafts.submit(slug, { ...pick, ops: [
      { op: "add", kind: "choice", text: "Would otherwise be added" }, ...pick.ops
    ] })).code).toBe("stale");
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(api.drafts.submit(slug, { requestId: "req-race-ref", baseRevision: 3, by: claude, ops: [{ op: "edit", id, ref: "docs/other.md" }] }).outcome).toBe("merged");
    const freshPick = { ...pick, baseRevision: 4 };
    const receipt = api.drafts.submit(slug, freshPick);
    expect(receipt).toMatchObject({ revision: 6, writes: { plans: false, tasks: false, cards: false, governedDocuments: false } });
    const latest = api.drafts.context(slug);
    expect(latest.design.items[0]).toMatchObject({ text: "First proposal", ref: "docs/other.md", source: "msg:original", by: operator, lastBy: operator });
    expect(latest.design.items[0]?.conflicts).toBeUndefined();
    const restarted = new ProjectDrafts(new LoopStore(stateDir));
    expect(restarted.context(slug)).toEqual(latest);
    expect(restarted.submit(slug, freshPick)).toEqual({ ...receipt, replayed: true });

    // An old accepted change that used to drop a proposal must still fold as it did then.
    const legacy = JSON.parse(before) as { changes: DraftChange[] };
    legacy.changes.push({ ...pick, revision: 5, at: AT.toISOString() });
    writeFileSync(file, JSON.stringify(legacy));
    const oldView = restarted.context(slug, 3);
    expect(oldView.changes?.map((change) => change.revision)).toEqual([4, 5]);
    expect(oldView.design.items[0]?.text).toBe("First proposal");
    expect(oldView.design.items[0]?.conflicts).toBeUndefined();
  });

  it("changes its stamp on every write, and says when the head was durably written", () => {
    const { api } = setUp();
    const s0 = api.drafts.stamp("number-trek");
    api.drafts.setConsent("number-trek", "agents", "on", "cli");
    const s1 = api.drafts.stamp("number-trek");
    expect(s1).not.toBe(s0);
    expect(api.drafts.context("number-trek").at).toBeNull();
    api.drafts.submit("number-trek", { requestId: "req-stamp-001", baseRevision: 0, by: claude, ops: [{ op: "add", kind: "step", text: "Go" }] });
    expect(api.drafts.stamp("number-trek")).not.toBe(s1);
    expect(api.drafts.context("number-trek").at).toBe(AT.toISOString());
    expect(() => api.drafts.stamp("../x")).toThrow();
  });
});
