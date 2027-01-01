/**
 * Replays the incident behind notBuilt.ts, reworded: the operator chose a trail
 * of 48 stops in six regions; the plan cut it to a two-region preview and left
 * the rest to "a later decision"; the worker did the step as written, the card
 * said "Ready to merge (then deploy)", and nothing stopped the release.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard } from "../src/loop/board.js";
import { buildCloseout, parseWorkReport } from "../src/loop/closeout.js";
import { openNotBuilt } from "../src/loop/deployStep.js";
import { addedOpenGaps, cardGaps, draftHold, partialHints, PARTIAL_WORDS, prHints, sentences } from "../src/loop/notBuilt.js";
import { githubPrFiles } from "../src/loop/github.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { operatorMergeReason, prGapHolds } from "../src/loop/prFlow.js";
import type { LoopPlan, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
// @ts-expect-error plain-node script without type declarations
import { PARTIAL_WORDS as SCRIPT_WORDS, sentences as scriptSentences } from "../scripts/check-not-built.mjs";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-not-built-"));
  temporary.push(dir);
  return dir;
};

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  results = new Map<string, WorkerOutcome | null>();
  async start(_request: WorkerStartRequest): Promise<WorkerHandle> {
    const id = `w${this.results.size + 1}`;
    this.results.set(id, null);
    return { id };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.results.get(handle.id) ?? null;
  }
}

const ASKED = "One trail across six regions and 48 stops.";
const GAP = { asked: ASKED, askedSource: "docs/design.md:24", built: "A trail for regions one and two.", missing: "The trail for regions three to six: 36 stops.", share: "12 of 48" };
const SUMMARY = "Built the two-region trail with 12 stops. https://github.com/acme/trail/pull/45\nMerging doesn't deploy this; to ship it: npm run release";
const LATER = "Expansion to six regions needs a later decision.";

function setup(planText: { outcome?: string; leavesOut?: string[] } = {}) {
  const now = new Date("2026-12-15T08:00:00Z");
  const repo = tempDir();
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" }, () => now);
  api.registerProject({ slug: "trail", title: "Trail", repoPath: repo, settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const plan = api.draftPlan("trail", {
    title: "The trail",
    outcome: planText.outcome ?? "Children can walk the trail.",
    acceptance: ["Two regions are playable on a phone"],
    steps: [{ title: "Build the trail", acceptance: ["12 stops in order", "No merge, deployment or publication"] }],
    ...(planText.leavesOut ? { leavesOut: planText.leavesOut } : {})
  });
  const launcher = new FakeLauncher();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async () => "merged" as const });
  const finish = async (report?: WorkerOutcome["report"]) => {
    api.setPlanStatus("trail", plan.id, "approved");
    await tick();
    launcher.results.set("w1", { kind: "done", summary: SUMMARY, links: ["https://github.com/acme/trail/pull/45"], ...(report ? { report } : {}) });
    await tick();
    return api.listCards({}).find((card) => card.kind === "done")!;
  };
  return { api, repo, plan, finish };
}

describe("before Start", () => {
  it("says what the plan leaves out, when the planner names it", () => {
    const { api, plan } = setup({ leavesOut: [GAP.missing] });
    api.askToStartPlan("trail", plan.id);
    const card = api.listCards({ open: true })[0];
    expect(card.body).toContain("This plan leaves out part of what you asked for:");
    expect(card.body).toContain(GAP.missing);
    const project = api.getProject("trail");
    expect(buildPersonaBrief({ project, plan: project.plans[0], task: project.tasks[0], attemptId: "a", memoryIndex: null })).toContain(`The plan leaves out, of what the operator asked for: ${GAP.missing}`);
  });

  it("tells a worker not to reword entries already on the list, which would make its pull request wait", () => {
    const { api } = setup({ leavesOut: [GAP.missing] });
    const project = api.getProject("trail");
    const task = { ...project.tasks[0], persona: "ellis" as const };
    const brief = buildPersonaBrief({ project, plan: project.plans[0], task, attemptId: "a", memoryIndex: null });
    expect(brief).toContain("change an existing entry only when your work changes what is built or missing");
    const entry = { id: "NB-1", asked: "No map.", askedSource: "brief", built: "a list", missing: "a map", status: "open" };
    const list = (items: unknown[]) => JSON.stringify({ items });
    const added = { ...entry, id: "NB-2", asked: "No sound." };
    expect(addedOpenGaps(list([entry]), list([entry, added]))).toEqual(["No sound."]);
    expect(addedOpenGaps(list([entry]), list([{ ...entry, asked: "No map. It has its own plan." }, added]))).toBeNull();
  });

  it("shows a gap added after the card was raised", () => {
    const { api, plan } = setup();
    api.askToStartPlan("trail", plan.id);
    api.store.updateProject("trail", (project) => { project.plans[0].leavesOut = [GAP.missing]; });
    api.askToStartPlan("trail", plan.id);
    const cards = api.listCards({ open: true });
    expect(cards).toHaveLength(1);
    expect(cards[0].body).toContain(GAP.missing);
  });

  it("quotes the plan's own words when the planner didn't", () => {
    const { api, plan } = setup({ outcome: `A two-region preview for review. ${LATER}` });
    api.askToStartPlan("trail", plan.id);
    const { body } = api.listCards({ open: true })[0];
    expect(body).toContain("may leave out part of what you asked for");
    expect(body).toContain(LATER);
    expect(body).not.toContain("preview for review");
  });

  it("adds nothing to an ordinary plan", () => {
    const { api, plan } = setup();
    api.askToStartPlan("trail", plan.id);
    expect(api.listCards({ open: true })[0].body).toBe("1 step. The first: Build the trail.");
  });
});

describe("before the merge", () => {
  it("puts a reported gap, and the plan's rule against merging, ahead of everything else", async () => {
    const { api, finish } = setup();
    const card = await finish({ notBuilt: [GAP] });
    expect(card.title).toBe("Ready to merge (then deploy), with something left out: Build the trail");
    expect(card.body.split("\n").slice(0, 5)).toEqual([
      "The plan says not to merge this: “No merge, deployment or publication”",
      "This builds part of what you asked for.",
      `You asked for: “${ASKED}” (docs/design.md:24)`,
      "This builds: A trail for regions one and two. (12 of 48)",
      `Not built: ${GAP.missing}`
    ]);
    const step = readBoard(api.store.stateDir)!.steps[0];
    expect(step.detail).toMatch(/^When this was added, something you asked for wasn't built: The trail for regions three to six/);
    expect(step.acceptance?.[0]).toMatch(/stop and ask the operator/);
  });

  it("finds why a draft waits in its own words, and nothing in one that gives no reason", () => {
    for (const line of [
      "Draft until Dana says yes.",
      "A draft on purpose: merging publishes it, and Dana wants to play it first.",
      "Draft on purpose: this is a preview, not a release.",
      "The comparative visitor test remains open.",
      "The wording has not been reviewed by a lawyer.",
      "Please don't merge this before the launch.",
      "Merging to `main` can deploy the site."
    ]) expect(draftHold("Add a page", `## What changes\n\nA new page.\n\n${line}`)).not.toBeNull();
    expect(draftHold("Add a page", "## On hold\n\nThis is held as a draft on purpose, for the lawyer.")).toContain("for the lawyer");
    expect(draftHold("Add a page", "```\noperator_gate: merge-authority\n```")).toBe("operator_gate: merge-authority");
    expect(draftHold("Add a page", "Adds three charts to Activity.\n\n## QA plan\n\nOpen Activity.\n\noperator_gate: none")).toBeNull();
  });

  it("asks, when the worker stayed silent but the words give it away", async () => {
    const { finish } = setup();
    const card = await finish({ deferred: [LATER] });
    expect(card.title).toContain(", and something may be left out");
    expect(card.body).toContain(`“${LATER}”`);
  });

  it("leaves the merge to the operator, unless the pull request says nothing is left out", () => {
    const files = [{ filename: "src/trail.js", additions: 9, deletions: 1 }];
    const body = "**Draft.** Phase 1 of the trail: a two-region preview.";
    expect(prHints("The trail", body)).toEqual(["Phase 1 of the trail: a two-region preview."]);
    expect(operatorMergeReason(files, [], "", ["it leaves out regions three to six"])).toBe("it leaves out regions three to six");
    expect(operatorMergeReason(files, ["arcadia:auto-merge"], "", prHints("The trail", body))).not.toBeNull();
    expect(prHints("The trail", `${body}\n\nNothing asked for is left out: only one phase was asked for.`)).toEqual([]);
    expect(prHints("The trail", `${body}\n\nNothing asked for is left out:\n\nTests pass.`)).toHaveLength(1);
    for (const label of [[], ["arcadia:auto-merge"]]) {
      expect(operatorMergeReason([{ ...files[0], filename: "docs/not-built.json" }], label)).toMatch(/isn't built/);
      expect(operatorMergeReason([{ ...files[0], filename: "docs/decisions/0002-x.md" }], label)).toMatch(/Decision/);
    }
    expect(operatorMergeReason(files, [], "", prHints("Fix the trail", "The first of two commits, with a Cloudflare preview."))).toBeNull();
  });
});

describe("a pull request whose plan or worker names a gap", () => {
  const pr = { url: "https://github.com/acme/trail/pull/45", headRef: "feature" };
  it("waits for the operator even when its own description says nothing", async () => {
    const cases: [Parameters<typeof setup>[0], WorkerOutcome["report"], RegExp][] = [
      [{}, { notBuilt: [GAP] }, /leaves out part of what you asked for: “The trail for regions three to six/],
      [{}, { deferred: [LATER] }, /may leave out part/],
      [{}, undefined, /the plan says not to merge this/]
    ];
    for (const [planText, report, why] of cases) {
      const { api, finish } = setup(planText);
      await finish(report);
      expect(api.prGapHolds("trail", pr)[0]).toMatch(why);
      const task = api.getProject("trail").tasks[0];
      expect(prGapHolds(api.getProject("trail"), { url: "https://github.com/acme/trail/pull/9", headRef: `loop/${task.id}-att_1` })).toHaveLength(1);
      expect(api.prGapHolds("trail", { ...pr, url: "https://github.com/acme/trail/pull/4" })).toEqual([]);
    }
  });
});

describe("what a started plan already said it leaves out", () => {
  const pr = { url: "https://github.com/acme/trail/pull/45", headRef: "feature" };
  const RENAME = "Renaming the trail. That has its own plan (request trail-name). Every sign shows the name in Settings.";
  const NO_SOUND = "Any sound.";
  const NO_MAP = "The map on each sign (pull request 12 and its own plan).";
  const gap = (asked: string, missing: string) => ({ ...GAP, asked, missing });
  const holds = async (report: WorkerOutcome["report"], change: Partial<LoopPlan> = {}) => {
    const { api, finish } = setup({ leavesOut: [RENAME, NO_SOUND, NO_MAP] });
    await finish(report);
    const project = api.getProject("trail");
    return (listed?: string[]) => prGapHolds({ ...project,
      plans: project.plans.map((plan) => ({ ...plan, ...change })),
      tasks: project.tasks.map((task) => ({ ...task, acceptance: ["12 stops in order"] })) }, pr, listed);
  };

  it("doesn't hold the merge again, however the worker repeats it", async () => {
    for (const report of [
      undefined,
      { notBuilt: [gap("Renaming the trail.", "The name belongs to trail-name."), gap("Any sound", "Sound is outside this plan."), gap("The map on each sign", "It belongs to pull request 12.")] },
      { notBuilt: [gap(RENAME, "The new name.")] }
    ]) expect((await holds(report))(), JSON.stringify(report)).toEqual([]);
  });

  it("holds it for anything the plan didn't name", async () => {
    expect((await holds({ notBuilt: [gap("Renaming the trail.", "The name."), GAP] }))()[0]).toMatch(/regions three to six/);
    expect((await holds({ notBuilt: [gap("Renaming the trail and its signs.", "The signs.")] }))()).toHaveLength(1);
    expect((await holds({ notBuilt: [gap("", "The signs.")] }))()).toHaveLength(1);
    expect((await holds({ notBuilt: [gap("The map on each sign (in all six regions).", "The maps.")] }))()).toHaveLength(1);
    expect((await holds({ deferred: [LATER] }))()[0]).toMatch(/may leave out/);
    expect((await holds({ notBuilt: [gap(ASKED, NO_SOUND)] }))()).toHaveLength(1);
    // An entry on the list clears the worker's gap, not a line the operator never accepted.
    expect((await holds({ notBuilt: [GAP] }, { acceptedGaps: [RENAME, NO_MAP] }))([ASKED])[0]).toMatch(/Any sound/);
    // The two exceptions add up: one gap the plan named, one the change lists.
    expect((await holds({ notBuilt: [gap("Any sound.", "Sound."), GAP] }))([ASKED])).toEqual([]);
  });

  const second = (leavesOut: string[]) => ({ title: "Second", outcome: "It works.", acceptance: ["It works"], steps: [{ title: "Do it", acceptance: ["Done"] }], leavesOut });
  const holdOf = (api: LoopApi, id: string) => {
    const project = api.getProject("trail");
    const task = project.tasks.find((item) => item.planId === id)!;
    return prGapHolds(project, { url: "https://github.com/acme/trail/pull/9", headRef: `loop/${task.id}-att_1` });
  };

  it("holds a plan queued on quoted words, however it is approved again, until the operator presses Start", async () => {
    const { api } = setup();
    const { id } = api.savePlan("trail", { plan: second([NO_SOUND]), place: { to: "queued" }, operatorWords: "Queue it" }).plan;
    expect(api.getProject("trail").plans.find((plan) => plan.id === id)!.status).toBe("approved");
    expect(holdOf(api, id)).toHaveLength(1);
    // Reopening a stranded plan stamps a new approval without showing the list.
    api.store.updateProject("trail", (project) => { project.plans.find((plan) => plan.id === id)!.approvedAt = "2026-12-16T08:00:00.000Z"; });
    expect(holdOf(api, id)).toHaveLength(1);
    await api.startPlan("trail", id, null);
    expect(holdOf(api, id)).toEqual([]);
  });

  it("never accepts a line added after Start, or any other approval", async () => {
    const { api } = setup();
    const save = (leavesOut: string[]) => api.savePlan("trail", { plan: second(leavesOut), place: { to: "draft" } }).plan;
    const { id } = save([NO_SOUND]);
    expect(holdOf(api, id)).toHaveLength(1);
    await api.startPlan("trail", id, null);
    expect(holdOf(api, id)).toEqual([]);
    api.setPlanStatus("trail", id, "draft");
    save([NO_SOUND, GAP.missing]);
    expect(holdOf(api, id)[0]).toMatch(/regions three to six/);
    api.setPlanStatus("trail", id, "approved");
    expect(holdOf(api, id)).toHaveLength(1);
    await api.startPlan("trail", id, null);
    expect(holdOf(api, id)).toEqual([]);
  });

  it("covers a plan started before Start recorded this, and no later one", async () => {
    const old = { acceptedGaps: undefined };
    expect((await holds(undefined, old))()).toEqual([]);
    for (const change of [{ status: "draft" as const }, { approvedAt: null }, { approvedAt: "2027-01-02T08:00:00.000Z" }, { operatorWords: { text: "Queue it", at: "2026-12-15T08:00:00.000Z" } }])
      expect((await holds(undefined, { ...old, ...change }))(), JSON.stringify(change)).toHaveLength(1);
  });

  it("covers a plan started from a Start it? card", () => {
    const { api } = setup();
    const { id } = api.savePlan("trail", { plan: second([NO_SOUND]), place: { to: "draft" } }).plan;
    api.askToStartPlan("trail", id);
    const card = api.listCards({ open: true }).find((item) => item.questionKey.includes(id))!;
    // A line added after the card was raised isn't on it.
    api.store.updateProject("trail", (project) => { project.plans.find((plan) => plan.id === id)!.leavesOut!.push("The signs."); });
    api.answerCard(card.id, { optionId: card.options.find((option) => option.id.startsWith("start"))!.id });
    expect(api.getProject("trail").plans.find((plan) => plan.id === id)!.acceptedGaps).toEqual([NO_SOUND]);
  });

  it("still holds a plan that rules out merging", async () => {
    const { api, finish } = setup({ leavesOut: [NO_SOUND] });
    await finish();
    expect(api.prGapHolds("trail", pr)[0]).toMatch(/the plan says not to merge this/);
  });
});

describe("a change that only adds open entries to the list", () => {
  const entry = (id: string, more: object = {}) => ({ id, asked: ASKED, askedSource: "docs/design.md:24", built: "Regions one and two.", missing: "Regions three to six.", status: "open", ...more });
  const list = (items: unknown[], reviewed: unknown[] = []) => JSON.stringify({ schema: "arcadia-not-built-v1", items, reviewed });
  const old = [entry("NB-1"), entry("NB-2", { status: "built", builtBy: { pr: "https://x", proof: "y" } })];

  it("counts only when nothing already there changes and every new entry is plainly open", () => {
    expect(addedOpenGaps(list(old), list([entry("NB-3"), ...old]))).toEqual([ASKED]);
    expect(addedOpenGaps(list(old), list([old[0], entry("NB-3", { share: "12 of 48" }), old[1], entry("NB-4", { asked: "More" })]))).toEqual([ASKED, "More"]);
    for (const after of [
      list(old), list([old[0]]), list([...old].reverse().concat(entry("NB-3"))),
      list([entry("NB-1", { status: "built" }), old[1], entry("NB-3")]), list([entry("NB-1", { missing: "Less." }), old[1], entry("NB-3")]),
      list([...old, entry("NB-3", { status: "dropped" })]), list([...old, entry("NB-3", { waivers: [] })]), list([...old, entry("NB-3", { missing: " " })]),
      list([...old, entry("NB-1", { asked: "Same id" })]), list([...old, null]),
      list([...old, entry("NB-3")], [{ file: "docs/trail.md", quote: "phase 1", why: "Fine." }]), "not json", "null"
    ]) expect(addedOpenGaps(list(old), after), after).toBeNull();
  });

  it("lets Arcadia merge it, and keeps every other hold", () => {
    const file = { filename: "docs/not-built.json", additions: 8, deletions: 0, addsOpenGaps: [ASKED] };
    expect(operatorMergeReason([file])).toBeNull();
    expect(operatorMergeReason([{ ...file, addsOpenGaps: [] }])).toMatch(/isn't built/);
    expect(operatorMergeReason([{ ...file, additions: 1501 }])).toMatch(/large/);
    expect(operatorMergeReason([file, { filename: "docs/decisions/0002-x.md", additions: 1, deletions: 0 }])).toMatch(/Decision/);
    expect(operatorMergeReason([file, { filename: "scripts/check-not-built.mjs", additions: 1, deletions: 0 }])).toMatch(/stops a release/);
    expect(operatorMergeReason([file], [], "", ["the plan leaves it out"])).toBe("the plan leaves it out");
  });

  it("clears a worker's reported gap only when each has its own entry for the same ask", async () => {
    const pr = { url: "https://github.com/acme/trail/pull/45", headRef: "feature" };
    // This plan says nothing else that would hold the merge.
    const plain = async (report: WorkerOutcome["report"], leavesOut?: string[]) => {
      const { api, finish } = setup();
      await finish(report);
      const project = api.getProject("trail");
      return (listed?: string[]) => prGapHolds({ ...project,
        plans: project.plans.map((plan) => ({ ...plan, title: "Trail", outcome: "A trail.", acceptance: [], leavesOut })),
        tasks: project.tasks.map((task) => ({ ...task, title: "Trail", acceptance: ["12 stops in order"] })) }, pr, listed);
    };
    const one = await plain({ notBuilt: [GAP] });
    expect(one()).toHaveLength(1);
    expect(one(["Something else"])).toHaveLength(1);
    expect(one([ASKED])).toEqual([]);
    const two = await plain({ notBuilt: [GAP, { ...GAP, missing: "The signs." }] });
    expect(two([ASKED])).toHaveLength(1);
    expect(two([ASKED, ASKED])).toEqual([]);
    expect((await plain({ notBuilt: [GAP], deferred: [LATER] }))([ASKED])[0]).toMatch(/may leave out/);
  });

  it("reads the list where the branch left its base, and says nothing when it can't", async () => {
    const encoded = (text: string) => ({ content: Buffer.from(text).toString("base64") });
    const answers: Record<string, unknown> = {
      "repos/a/b/pulls/7/files?per_page=100&page=1": [{ filename: "docs/not-built.json", status: "modified", additions: 8, deletions: 0, sha: "blob" }],
      "repos/a/b/pulls/7": { base: { sha: "base" }, head: { sha: "head" } },
      "repos/a/b/compare/base...head?per_page=1": { merge_base_commit: { sha: "fork" } },
      "repos/a/b/contents/docs/not-built.json?ref=fork": encoded(list(old)),
      "repos/a/b/git/blobs/blob": encoded(list([...old, entry("NB-3")]))
    };
    const read = (without?: string) => async (at: string) => {
      if (at === without || !(at in answers)) throw new Error(`no ${at}`);
      return answers[at];
    };
    expect((await githubPrFiles("a/b", 7, read()))[0].addsOpenGaps).toEqual([ASKED]);
    expect((await githubPrFiles("a/b", 7, read("repos/a/b/git/blobs/blob")))[0].addsOpenGaps).toBeUndefined();
  });
});

describe("a finished task resumed with a question", () => {
  it("keeps the gap it reported until a later report answers it", async () => {
    const { api, finish } = setup();
    await finish({ notBuilt: [GAP] });
    const project = api.getProject("trail");
    const task = project.tasks[0];
    const plan = project.plans[0];
    const next = (outcome: "done" | null, report?: WorkerOutcome["report"]) => ({ ...task, acceptance: ["12 stops in order"], attempts: [...task.attempts, { ...task.attempts[0], id: "att_2", outcome, summary: outcome && "Tested on a phone.", links: [], report }] });
    for (const resumed of [next(null), next("done"), next("done", { concerns: ["Slow"] })]) {
      expect(prGapHolds({ ...project, tasks: [resumed] }, { url: "https://github.com/acme/trail/pull/45", headRef: "x" })[0]).toMatch(/leaves out part/);
      expect(buildCloseout({ ...project, tasks: [resumed] }, plan, new Date()).notBuilt).toHaveLength(1);
    }
    // The template's empty list is easy to copy, so it never hands the merge to Arcadia.
    const cleared = next("done", parseWorkReport({ notBuilt: [] }));
    expect(buildCloseout({ ...project, tasks: [cleared] }, plan, new Date()).notBuilt).toBeUndefined();
    expect(prGapHolds({ ...project, tasks: [cleared] }, { url: "https://github.com/acme/trail/pull/45", headRef: "x" })[0]).toMatch(/may leave out part/);
    expect(cardGaps(plan, cleared, { summary: "Done.", report: { notBuilt: [] } }, false).lines).toEqual([expect.stringContaining(`Check that it is built: ${GAP.missing}`)]);
  });
});

describe("when the plan closes", () => {
  it("leads with what isn't built, whether it was reported or only set aside", async () => {
    for (const report of [{ notBuilt: [GAP] }, { deferred: [LATER, "Trim the bundle"] }]) {
      const { api, finish } = setup();
      await finish(report);
      await api.tick({ launcher: new FakeLauncher(), provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async () => "merged" as const });
      const closeout = api.getProject("trail").plans[0].closeout;
      expect(closeout?.headline).toMatch(/^1 thing you asked for isn't built; 1 of 1 step done/);
      expect(closeout?.notBuilt).toHaveLength(1);
    }
  });
});

describe("a gap named in the plan", () => {
  it("is counted once when the worker repeats it", async () => {
    const { api, finish } = setup({ leavesOut: [GAP.missing] });
    const card = await finish({ notBuilt: [GAP] });
    expect(card.body.split(GAP.missing)).toHaveLength(2);
    await api.tick({ launcher: new FakeLauncher(), provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async () => "merged" as const });
    expect(api.getProject("trail").plans[0].closeout?.headline).toMatch(/^1 thing you asked for isn't built/);
  });

  it("survives saving the draft again, until it is cleared", () => {
    const { api } = setup();
    const save = (extra: object) => api.savePlan("trail", { plan: { title: "Second", outcome: "It works.", acceptance: ["It works"], steps: [{ title: "Do it", acceptance: ["Done"] }], ...extra }, place: { to: "draft" } }).plan.leavesOut;
    expect(save({ leavesOut: [GAP.missing] })).toEqual([GAP.missing]);
    expect(save({})).toEqual([GAP.missing]);
    expect(save({ leavesOut: [] })).toBeUndefined();
  });
});

describe("reading what a worker reports", () => {
  it("keeps every item that says what is missing, even without its source", () => {
    expect(parseWorkReport({ notBuilt: [GAP, { missing: "A nicer sky" }, "later", { asked: "No missing part" }, { ...GAP, askedSource: " " }] })).toEqual({
      notBuilt: [GAP, { asked: "not said", askedSource: "no source given", built: "not said", missing: "A nicer sky" }, { ...GAP, askedSource: "no source given" }]
    });
    // An empty list says nothing is left out; a list with nothing usable says nothing.
    expect(parseWorkReport({ notBuilt: [] })).toEqual({ notBuilt: [] });
    expect(parseWorkReport({ notBuilt: ["later"] })).toBeUndefined();
  });

  it("reads a few phrases and nothing broader", () => {
    expect(partialHints("## Trail (phase 1: two regions)", "The ending is designed, not built yet.")).toHaveLength(2);
    expect(partialHints("Phase 10 is done. The later decision stands. The first of two commits. It was not built with care.")).toEqual([]);
  });

  it("sees a phrase through wrapping, emphasis and odd spaces", () => {
    for (const text of ["The rest needs a\nlater decision.", "It is **not built** yet.", "It is not  built\u00a0yet.", "__Phase 1__ of it.", "Phase-1 of it.", "phase&nbsp;1", "It needs a [later decision](x.md).", "> The rest needs a\n> later decision."]) expect(partialHints(text), text).toHaveLength(1);
  });

  it("uses the same phrases as the release check", () => {
    expect(String(SCRIPT_WORDS)).toBe(String(PARTIAL_WORDS));
    const text = "# Phase 1\nIntro that\nwraps. Next one.\r\n\r\n- a **b**\n  c\n- d\n> quoted\n> line\n| t | u |\n\n\u00a0 End";
    expect(scriptSentences(text)).toEqual(sentences(text));
    expect(sentences(text).slice(0, 5)).toEqual([{ line: 1, text: "Phase 1" }, { line: 2, text: "Intro that wraps." }, { line: 3, text: "Next one." }, { line: 5, text: "a b c" }, { line: 7, text: "d quoted line" }]);
  });
});

describe("before a release", () => {
  const script = path.resolve("scripts/check-not-built.mjs");
  const item = { id: "NB-1", ...GAP, status: "open" };
  function release(list: unknown, files: Record<string, string> = {}, name = "ios-1.0", ...flags: string[]) {
    const repo = tempDir();
    mkdirSync(path.join(repo, "docs/decisions"), { recursive: true });
    if (list !== undefined) writeFileSync(path.join(repo, "docs/not-built.json"), typeof list === "string" ? list : JSON.stringify({ schema: "arcadia-not-built-v1", ...(list as object) }));
    for (const [file, text] of Object.entries(files)) writeFileSync(path.join(repo, file), text);
    const run = spawnSync(process.execPath, [script, "--repo", repo, "--release", name, ...flags], { encoding: "utf8" });
    return { repo, status: run.status, text: run.stdout + run.stderr };
  }
  const decision = (answer: string, status = "approved") => ({ "docs/decisions/0002-x.md": `---\nid: "0002"\nstatus: ${status}\noptions:\n  - label: Release ios-1.0 without NB-1\n  - label: Drop NB-1\nanswer: ${answer}\n---\nRelease ios-1.0 without NB-1. Drop NB-1.\n` });
  const waived = { items: [{ ...item, waivers: [{ release: "ios-1.0", decision: "docs/decisions/0002-x.md" }] }] };

  it("stops while an item is open, and says so in the operator's words", () => {
    const { status, text } = release({ items: [item] });
    expect(status).toBe(1);
    expect(text).toContain("Stop before you release ios-1.0");
    expect(text).toContain(ASKED);
    expect(text).toContain("36 stops");
    expect(release({ items: [item] }, {}, "ios-1.0", "--warn").status).toBe(0);
  });

  it("stops on a gap nobody listed, from the project's own docs, until it is settled", () => {
    const line = "The trail (phase 1: regions one and two)";
    const docs = { "docs/trail.md": `# ${line}\n` };
    expect(release({ items: [] }, docs)).toMatchObject({ status: 1, text: expect.stringContaining("docs/trail.md:1") });
    expect(release({ items: [], reviewed: [{ file: "docs/trail.md", quote: line }] }, docs).status).toBe(1);
    const why = "Only one phase was asked for.";
    expect(release({ items: [], reviewed: [{ file: "docs/other.md", quote: line, why }] }, docs).status).toBe(1);
    expect(release({ items: [], reviewed: [{ file: "docs/trail.md", quote: line, why }] }, docs).status).toBe(0);
    expect(release({ items: [] }, { "docs/trail.md": "The rest needs a\nlater decision.\n" }).status).toBe(1);
  });

  it("fails closed on a missing, broken or incomplete list", () => {
    for (const list of [undefined, "{", "null", { items: {} }, { schema: "other", items: [] }, { items: [null] }, { items: [{ id: "NB-1", missing: "x" }] }, { items: [{ ...item, waivers: {} }] }, { items: [], reviewed: {} }]) {
      expect(release(list).status, JSON.stringify(list)).toBe(1);
    }
    expect(release({ items: [] }).status).toBe(0);
  });

  it("lets one release go on an approved Decision that names the item and the release", () => {
    expect(release(waived, decision("Release ios-1.0 without NB-1."))).toMatchObject({ status: 0, text: expect.stringContaining("Released without, by your Decision") });
    expect(release(waived, decision("Release ios-1.0 without NB-1."), "mac-1.0").status).toBe(1);
    expect(release(waived, decision("Release ios-1.0 without NB-1.", "open")).status).toBe(1);
    expect(release(waived, decision("Release ios-1.0 without NB-10.")).status).toBe(1);
    expect(release(waived, decision("Release ios-1.0.1 without NB-1.")).status).toBe(1);
    const other = { ...item, id: "NB-2", status: "built", builtBy: { pr: "https://github.com/acme/trail/pull/60", proof: "tests" } };
    expect(release({ items: [...waived.items, other] }, decision('"Release ios-1.0 without NB-2, NB-1."')).status).toBe(0);
    expect(release(waived, decision(">-\n  Release ios-1.0\n  without NB-1 (recommended)")).status).toBe(0);
    for (const no of ["Release ios-1.0 without NB-1, but hold until I say so", "Release ios-1.0 without NB-1 and hold", "Release ios-1.0 without NB-1\n  only if legal agrees", ">-\n  Release ios-1.0 without NB-1\n\n  But hold until I say so", "|-\n  Release ios-1.0 without NB-1\n\n\n  But hold"]) expect(release(waived, decision(no)).status, no).toBe(1);
    // Approved only means answered: the answer decides, never the options or the text around it.
    for (const no of ["Hold the release", "Drop NB-1", "Don't Release ios-1.0 without NB-1"]) expect(release(waived, decision(no)).status, no).toBe(1);
    expect(release(waived).status).toBe(1);
  });

  it("clears an item only with proof it was built, or a Decision to drop it", () => {
    expect(release({ items: [{ ...item, status: "built" }] }).status).toBe(1);
    expect(release({ items: [{ ...item, status: "built", builtBy: { pr: "https://github.com/acme/trail/pull/60", proof: "tests count 48 stops" } }] }).status).toBe(0);
    expect(release({ items: [{ ...item, status: "dropped" }] }).status).toBe(1);
    expect(release({ items: [{ ...item, status: "dropped", decision: "docs/decisions/0002-x.md" }] }, decision("Drop NB-1.")).status).toBe(0);
    expect(release({ items: [{ ...item, status: "dropped", decision: "docs/decisions/0002-x.md" }] }, decision("Release ios-1.0 without NB-1")).status).toBe(1);
    expect(release({ items: [{ ...item, status: "dropped", decision: "docs/decisions/0002-x.md" }] }, decision("Drop NB-1, but only from the preview")).status).toBe(1);
  });

  it("feeds the deploy step, and never reads a broken list as nothing", () => {
    expect(openNotBuilt(release({ items: [item, { ...item, id: "NB-2", status: "built", builtBy: { pr: "https://github.com/acme/trail/pull/60", proof: "tests" } }] }).repo)).toEqual([GAP.missing]);
    expect(openNotBuilt(release({ items: [{ ...item, status: "built" }, { ...item, status: "dropped" }] }).repo)).toHaveLength(2);
    expect(openNotBuilt(release("{").repo)).toHaveLength(1);
    expect(openNotBuilt(release(undefined).repo)).toEqual([]);
  });
});
