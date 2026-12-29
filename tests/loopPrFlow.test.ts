import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { foldChecks, githubBranchFiles } from "../src/loop/github.js";
import { AUTO_MERGE_LABEL, OPERATOR_MERGE_LABEL, archiveCase, classifyPr, operatorMergeReason, escalate, fixSourceId, placePrs, prepareFixTask, readLedger, rungFor, writeLedger, type FlowLedger, type FlowReview, type OpenPr } from "../src/loop/prFlow.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-12-11T12:00:00Z");
const minutesBefore = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

function pr(over: Partial<OpenPr> = {}): OpenPr {
  return {
    repo: "acme/storefront",
    number: 12,
    url: "https://github.com/acme/storefront/pull/12",
    title: "Add PDF export",
    author: "claudia-atlas",
    draft: false,
    headSha: "abc1234",
    headRef: "pdf-export",
    headRepo: "acme/storefront",
    baseRef: "main",
    createdAt: minutesBefore(600),
    updatedAt: minutesBefore(30),
    checks: "passing",
    mergeableState: "clean",
    ...over
  };
}
const pass: FlowReview = { state: "pass", at: minutesBefore(20), summary: "passed" };
const empty = (): FlowLedger => ({ prs: {}, escalation: { rung: 0, at: null, keys: [] }, sweptAt: null });

describe("archiveCase", () => {
  const file = (over = {}) => ({ filename: "src/a.ts", additions: 3, deletions: 1, status: "modified", sha: "a1", ...over });
  const base = new Map([["src/a.ts", "a1"], ["src/b.ts", "b2"]]);
  it("is safe only when the base already ends up with every file", () => {
    expect(archiveCase([file()], base, "main")).toEqual({ safe: true, why: "Safe to archive: main already has everything in it." });
    expect(archiveCase([], base, "main").safe).toBe(true);
    expect(archiveCase([file(), file({ filename: "src/b.ts", sha: "b1" }), file({ filename: "src/new.ts", sha: "n", status: "added" })], base, "main")).toMatchObject({ safe: false, why: expect.stringContaining("2 of its 3 changed files differ from main") });
  });
  it("follows deletions and renames, and never takes a permissions change on trust", () => {
    expect(archiveCase([file({ filename: "src/gone.ts", status: "removed" })], base, "main").safe).toBe(true);
    expect(archiveCase([file({ status: "removed" })], base, "main").safe).toBe(false);
    expect(archiveCase([file({ status: "renamed", previousFilename: "src/old.ts" })], base, "main").safe).toBe(true);
    expect(archiveCase([file({ status: "renamed", previousFilename: "src/b.ts" })], base, "main").safe).toBe(false);
    expect(archiveCase([file({ additions: 0, deletions: 0 })], base, "main").safe).toBe(false);
    expect(archiveCase([file({ status: "changed" })], base, "main").safe).toBe(false);
  });
  it("is never safe when something couldn't be read", async () => {
    expect(archiveCase(null, base, "main").safe).toBe(false);
    expect(archiveCase([file()], null, "main").safe).toBe(false);
    expect(archiveCase([file({ sha: undefined })], base, "main").safe).toBe(false);
    await expect(githubBranchFiles("acme/storefront", "main", async () => ({ truncated: true, tree: [] }))).rejects.toThrow(/couldn't list all/);
    expect(await githubBranchFiles("acme/storefront", "main", async () => ({ truncated: false, tree: [{ path: "src", type: "tree", sha: "t" }, { path: "src/a.ts", type: "blob", sha: "a1" }] }))).toEqual(new Map([["src/a.ts", "a1"]]));
  });
});

describe("classifyPr", () => {
  it("puts a reviewed, green, clean pull request on the operator to merge", () => {
    expect(classifyPr(pr(), pass, NOW)).toMatchObject({ stage: "ready", owner: "operator", move: "merge" });
  });
  it("sends failing checks, conflicts and a blocking review to Ellis", () => {
    expect(classifyPr(pr({ checks: "failing" }), pass, NOW).stage).toBe("needs-fix");
    expect(classifyPr(pr({ mergeableState: "dirty" }), pass, NOW).move).toBe("fix");
    expect(classifyPr(pr({ mergeableState: "behind" }), pass, NOW).owner).toBe("ellis");
    expect(classifyPr(pr(), { state: "blocking", at: "t", summary: "drops a row" }, NOW).why).toContain("drops a row");
  });
  it("is never ready until CI has finished green, even when GitHub calls it clean", () => {
    expect(classifyPr(pr({ checks: "pending", mergeableState: "clean" }), pass, NOW).stage).toBe("checking");
    expect(classifyPr(pr({ checks: "unknown", mergeableState: "clean" }), pass, NOW).stage).toBe("checking");
    expect(classifyPr(pr({ checks: "failing", mergeableState: "clean" }), pass, NOW).stage).toBe("needs-fix");
  });
  it("asks for a review when there is none, or the last one didn't finish", () => {
    expect(classifyPr(pr(), { state: "none" }, NOW)).toMatchObject({ stage: "needs-review", move: "review" });
    expect(classifyPr(pr(), { state: "failed", at: "t", summary: "timed out" }, NOW).stage).toBe("needs-review");
    expect(classifyPr(pr(), { state: "running", startedAt: "t" }, NOW).stage).toBe("reviewing");
  });
  it("waits on pending checks and leaves drafts with their author", () => {
    expect(classifyPr(pr({ checks: "pending", mergeableState: "unstable" }), pass, NOW).stage).toBe("checking");
    expect(classifyPr(pr({ draft: true }), pass, NOW).owner).toBe("author");
  });
  it("offers a quiet draft with its review, and leaves one that says why it waits alone at any age", () => {
    const day = { draft: true, updatedAt: minutesBefore(25 * 60) };
    expect(classifyPr(pr(day), { state: "none" }, NOW)).toMatchObject({ stage: "draft", owner: "author", move: "ready", why: expect.stringContaining("reviews it first") });
    expect(classifyPr(pr(day), pass, NOW).why).toContain("passed its review. Recommended: get it moving.");
    expect(classifyPr(pr({ ...day, updatedAt: minutesBefore(60) }), pass, NOW).move).toBe("wait");
    // The review's own comment touches it: at the same head it stays offered.
    expect(classifyPr(pr({ ...day, updatedAt: minutesBefore(1) }), pass, NOW, undefined, { left: true }).move).toBe("ready");
    expect(classifyPr(pr(day), pass, NOW, undefined, { working: true }).move).toBe("wait");
    for (const age of [1, 25 * 60, 40 * 24 * 60]) {
      expect(classifyPr(pr({ draft: true, updatedAt: minutesBefore(age), hold: "Draft until Dana has played it." }), pass, NOW, undefined, { left: true })).toMatchObject({ stage: "draft", owner: "author", move: "wait", why: "Held on purpose: “Draft until Dana has played it.”" });
    }
  });
  it("never proposes archiving for age alone: an old one says what would get it moving", () => {
    const old = { updatedAt: minutesBefore(8 * 24 * 60) };
    const none: FlowReview = { state: "none" };
    expect(classifyPr(pr({ ...old, draft: true }), pass, NOW)).toMatchObject({ stage: "stale", move: "ready", owner: "operator", why: expect.stringContaining("Untouched for 8 days. Nobody is working on this draft") });
    expect(classifyPr(pr({ ...old, draft: true, title: "WIP: export" }), pass, NOW)).toMatchObject({ stage: "draft", owner: "author", move: "wait" });
    expect(classifyPr(pr({ ...old, draft: true, headRepo: "someone/fork" }), pass, NOW)).toMatchObject({ stage: "stale", move: "wait" });
    expect(classifyPr(pr({ ...old, mergeableState: "dirty" }), pass, NOW)).toMatchObject({ stage: "stale", move: "fix" });
    expect(classifyPr(pr({ ...old, mergeableState: "dirty", headRepo: "someone/fork" }), pass, NOW)).toMatchObject({ stage: "stale", move: "wait" });
    expect(classifyPr(pr(old), none, NOW)).toMatchObject({ stage: "stale", move: "review" });
    expect(classifyPr(pr(old), { state: "running", startedAt: "t" }, NOW).stage).toBe("reviewing");
  });
  it("hands an old one to Ellis once a fix is running", () => {
    const [placed] = placePrs(empty(), [{ pr: pr({ updatedAt: minutesBefore(8 * 24 * 60), checks: "failing" }), review: pass, fixing: true }], NOW);
    expect(placed).toMatchObject({ stage: "needs-fix", owner: "ellis", move: "wait" });
  });
  it("never calls a pull request ready when GitHub blocks it, and sends no worker at a rule", () => {
    expect(classifyPr(pr({ mergeableState: "blocked" }), pass, NOW)).toMatchObject({ stage: "needs-fix", owner: "author", move: "wait" });
    expect(classifyPr(pr({ mergeableState: "has_hooks" }), pass, NOW).stage).not.toBe("ready");
  });
  it("offers an old pull request that is ready for merge, not archive", () => {
    expect(classifyPr(pr({ updatedAt: minutesBefore(30 * 24 * 60) }), pass, NOW).stage).toBe("ready");
  });
  it("reviews one from a fork only when the operator asks", () => {
    const fork = pr({ headRepo: "someone/storefront", author: "someone" });
    expect(classifyPr(fork, { state: "none" }, NOW)).toMatchObject({ stage: "needs-review", owner: "operator", move: "review", why: "@someone sent it from a fork. Arcadia reviews it only when you ask." });
    expect(classifyPr(pr({ headRepo: null }), { state: "none" }, NOW).owner).toBe("operator");
    expect(classifyPr(fork, pass, NOW)).toMatchObject({ stage: "ready", owner: "operator", move: "merge" });
    expect(classifyPr(pr({ headRepo: "Acme/Storefront" }), { state: "none" }, NOW).owner).toBe("sage");
  });
  it("never sends Ellis to a fork's branch, the base branch or an odd branch name", () => {
    expect(classifyPr(pr({ checks: "failing", headRepo: "someone/fork" }), pass, NOW)).toMatchObject({ owner: "author", move: "wait" });
    expect(classifyPr(pr({ checks: "failing", headRef: "main" }), pass, NOW).move).toBe("wait");
    expect(classifyPr(pr({ checks: "failing", headRef: "x;rm -rf" }), pass, NOW).move).toBe("wait");
    expect(classifyPr(pr({ checks: "failing" }), pass, NOW).move).toBe("fix");
  });
});

describe("placePrs", () => {
  it("keeps the time in stage across sweeps, restarts it on a new head, and forgets closed ones", () => {
    const ledger = empty();
    const first = placePrs(ledger, [{ pr: pr(), review: pass }], new Date(NOW.getTime() - 90 * 60_000));
    expect(first[0].waitingMinutes).toBe(0);
    expect(placePrs(ledger, [{ pr: pr(), review: pass }], NOW)[0].waitingMinutes).toBe(90);
    expect(placePrs(ledger, [{ pr: pr({ headSha: "def5678" }), review: pass }], NOW)[0].waitingMinutes).toBe(0);
    placePrs(ledger, [], NOW, undefined, ["acme/storefront"]);
    expect(Object.keys(ledger.prs)).toEqual(["acme/storefront#12"]);
    placePrs(ledger, [], NOW);
    expect(ledger.prs).toEqual({});
  });
  it("puts what waits on the operator first", () => {
    const placed = placePrs(empty(), [{ pr: pr({ number: 1, checks: "failing" }), review: pass }, { pr: pr({ number: 2 }), review: pass }], NOW);
    expect(placed.map((p) => p.number)).toEqual([2, 1]);
  });
  it("shows a fix in hand as waiting on Ellis, not as a press", () => {
    const [placed] = placePrs(empty(), [{ pr: pr({ checks: "failing" }), review: pass, fixing: true }], NOW);
    expect(placed).toMatchObject({ stage: "needs-fix", move: "wait", fixing: true });
  });
});

describe("escalate", () => {
  const readyFor = (minutes: number, number = 12) => {
    const ledger = empty();
    ledger.prs[`acme/storefront#${number}`] = { stage: "ready", headSha: "abc1234", since: minutesBefore(minutes) };
    return ledger;
  };
  it("climbs a ladder as the oldest wait grows, and pings once per rung", () => {
    expect([0, 14, 15, 59, 60, 240, 720, 1440].map(rungFor)).toEqual([0, 0, 1, 1, 2, 3, 4, 5]);
    const ledger = readyFor(20);
    const placed = placePrs(ledger, [{ pr: pr(), review: pass }], NOW);
    const ping = escalate(ledger, placed, NOW, "http://mac.local:3031/");
    expect(ping).toMatchObject({ rung: 1, kind: "attention", link: "http://mac.local:3031/#/merge", message: "Arcadia: 1 PR ready to merge." });
    expect(escalate(ledger, placed, NOW)).toBeNull();
  });
  it("gets louder and says how long once the wait is long", () => {
    const ledger = readyFor(300);
    const ping = escalate(ledger, placePrs(ledger, [{ pr: pr(), review: pass }], NOW), NOW, null);
    expect(ping?.message).toBe("Arcadia: Waiting on you: 1 PR ready to merge. Oldest waiting 5h.");
    expect(ping?.link).toBe("https://github.com/acme/storefront/pull/12");
  });
  it("pings again when another pull request joins the wait, and resets when none waits", () => {
    const ledger = readyFor(20);
    escalate(ledger, placePrs(ledger, [{ pr: pr(), review: pass }], NOW), NOW);
    const both = placePrs(ledger, [{ pr: pr(), review: pass }, { pr: pr({ number: 13, url: "https://github.com/acme/storefront/pull/13" }), review: pass }], NOW);
    // Within the hour it only waits its turn, however many sweeps pass; then one ping covers everything that joined.
    expect(escalate(ledger, both, NOW)).toBeNull();
    const three = [...both, ...placePrs(ledger, [{ pr: pr({ number: 14, url: "https://github.com/acme/storefront/pull/14" }), review: pass }], NOW)];
    expect(escalate(ledger, three, new Date(NOW.getTime() + 30 * 60_000))).toBeNull();
    const later = new Date(NOW.getTime() + 60 * 60_000);
    expect(escalate(ledger, three, later)?.message).toBe("Arcadia: 3 PRs ready to merge.");
    expect(escalate(ledger, three, new Date(later.getTime() + 60 * 60_000))).toBeNull();
    expect(escalate(ledger, placePrs(ledger, [], NOW), NOW)).toBeNull();
    expect(ledger.escalation.rung).toBe(0);
  });
  it("still pings at once when the wait itself climbs, even just after a ping", () => {
    const ledger = readyFor(55);
    escalate(ledger, placePrs(ledger, [{ pr: pr(), review: pass }], NOW), NOW);
    const soon = new Date(NOW.getTime() + 10 * 60_000);
    expect(escalate(ledger, placePrs(ledger, [{ pr: pr(), review: pass }], soon), soon)?.rung).toBe(2);
  });
  it("is silent for a fresh pull request", () => {
    const ledger = empty();
    expect(escalate(ledger, placePrs(ledger, [{ pr: pr(), review: pass }], NOW), NOW)).toBeNull();
  });
});

describe("fix tasks", () => {
  function api() {
    const dir = mkdtempSync(path.join(tmpdir(), "arcadia-prflow-"));
    temporary.push(dir);
    const loop = new LoopApi(dir, { ARCADIA_LOOP: "" }, () => NOW);
    loop.registerProject({ slug: "storefront", repoPath: dir, title: "Storefront" });
    return loop;
  }
  it("adds one Ellis task per head in a paused PR flow plan, on the pull request's own branch", () => {
    const loop = api();
    const project = loop.getProject("storefront");
    const [flow] = placePrs(empty(), [{ pr: pr({ checks: "failing" }), review: pass }], NOW);
    const id = prepareFixTask(project, flow, NOW);
    const task = project.tasks.find((t) => t.id === id)!;
    expect(task.persona).toBe("ellis");
    expect(task.sourceId).toBe(fixSourceId(flow));
    expect(task.acceptance.join(" ")).toContain("git push origin HEAD:refs/heads/pdf-export, never force");
    // Failing CI: the worker may read runs and logs and re-run failed jobs, and nothing broader.
    expect(task.allowTools).toEqual(["Bash(gh run list:*)", "Bash(gh run view:*)", "Bash(gh run rerun:*)"]);
    expect(() => prepareFixTask(project, { ...flow, headRepo: "someone/fork" }, NOW)).toThrow(/isn't one a worker may push to/);
    const plan = project.plans.find((p) => p.id === task.planId)!;
    expect(plan).toMatchObject({ status: "paused", source: { kind: "pr-flow" } });
    task.status = "running";
    expect(() => prepareFixTask(project, flow, NOW)).toThrow(/already on #12/);
  });
  it("keeps the ledger in the loop's state folder", () => {
    const loop = api();
    const ledger = readLedger(loop.store.stateDir);
    ledger.sweptAt = NOW.toISOString();
    writeLedger(loop.store.stateDir, ledger);
    expect(loop.prFlowLedger().sweptAt).toBe(NOW.toISOString());
  });
});

describe("operatorMergeReason", () => {
  const f = (filename: string, lines = 10) => ({ filename, additions: lines, deletions: 0 });
  it("lets Arcadia merge an ordinary change", () => {
    expect(operatorMergeReason([f("src/receipt.ts"), f("README.md")])).toBeNull();
    expect(operatorMergeReason([f("src/author.ts")])).toBeNull();
  });
  it("asks the operator for consequential paths", () => {
    expect(operatorMergeReason([f(".github/workflows/ci.yml")])).toMatch(/CI/);
    expect(operatorMergeReason([f("CONSTITUTION.md")])).toMatch(/rules agents/);
    expect(operatorMergeReason([f("db/migrations/0042.sql")])).toMatch(/database/);
    expect(operatorMergeReason([f("src/billing/invoice.ts")])).toMatch(/payments/);
    expect(operatorMergeReason([f("app/auth/session.ts")])).toMatch(/sign-in/);
    expect(operatorMergeReason([f("Dockerfile")])).toMatch(/deploys/);
    expect(operatorMergeReason([f("ios/App/App.entitlements")])).toMatch(/signing/);
  });
  it("asks the operator for a large change or unreadable files", () => {
    expect(operatorMergeReason([f("src/a.ts", 900), f("src/b.ts", 700)])).toMatch(/large \(1600 lines/);
    expect(operatorMergeReason(null)).toMatch(/couldn't read/);
  });
  it("follows the labels first", () => {
    expect(operatorMergeReason([f("src/a.ts")], [OPERATOR_MERGE_LABEL])).toMatch(/labelled/);
    expect(operatorMergeReason([f(".github/workflows/ci.yml")], [AUTO_MERGE_LABEL])).toBeNull();
    // The label overrides paths only: size and unreadable files still need the operator.
    expect(operatorMergeReason([f("src/a.ts", 1600)], [AUTO_MERGE_LABEL])).toMatch(/large/);
    expect(operatorMergeReason(null, [AUTO_MERGE_LABEL])).toMatch(/couldn't read/);
  });
  it("holds a rename out of a consequential path for the operator", () => {
    expect(operatorMergeReason([{ filename: "app/session.ts", previousFilename: "app/auth/session.ts", additions: 0, deletions: 0 }])).toContain("app/auth/session.ts");
    expect(operatorMergeReason([{ filename: "app/b.ts", previousFilename: "app/a.ts", additions: 1, deletions: 1 }])).toBeNull();
  });
});

describe("foldChecks", () => {
  it("counts a queued workflow run as pending and any failure as failing", () => {
    expect(foldChecks([{ status: "completed", conclusion: "success" }, { status: "queued" }], [])).toBe("pending");
    expect(foldChecks([{ status: "completed", conclusion: "failure" }, { status: "queued" }], [])).toBe("failing");
    expect(foldChecks([{ status: "completed", conclusion: "success" }], [{ state: "success" }])).toBe("passing");
    expect(foldChecks([], [])).toBe("none");
  });
});
