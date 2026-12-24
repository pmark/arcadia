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
import { parseWorkReport } from "../src/loop/closeout.js";
import { openNotBuilt } from "../src/loop/deployStep.js";
import { partialHints, PARTIAL_WORDS, prHints } from "../src/loop/notBuilt.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { operatorMergeReason } from "../src/loop/prFlow.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
// @ts-expect-error plain-node script without type declarations
import { PARTIAL_WORDS as SCRIPT_WORDS } from "../scripts/check-not-built.mjs";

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
    expect(step.detail).toMatch(/^Something you asked for isn't built: The trail for regions three to six/);
    expect(step.acceptance?.[0]).toMatch(/stop and ask the operator/);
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
    expect(operatorMergeReason(files, [], "", prHints("The trail", body))).toMatch(/may leave out part.*Phase 1 of the trail/);
    expect(operatorMergeReason(files, ["arcadia:auto-merge"], "", prHints("The trail", body))).not.toBeNull();
    expect(prHints("The trail", `${body}\n\nNothing asked for is left out: only one phase was asked for.`)).toEqual([]);
    expect(prHints("The trail", `${body}\n\nNothing asked for is left out:`)).toHaveLength(1);
    expect(operatorMergeReason([{ ...files[0], filename: "docs/not-built.json" }])).toMatch(/isn't built/);
    expect(operatorMergeReason(files, [], "", prHints("Fix the trail", "The first of two commits, with a Cloudflare preview."))).toBeNull();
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

describe("reading what a worker reports", () => {
  it("keeps only items that quote what was asked and where", () => {
    expect(parseWorkReport({ notBuilt: [GAP, { missing: "A nicer sky" }, "later", { ...GAP, askedSource: " " }] })).toEqual({ notBuilt: [GAP] });
    expect(parseWorkReport({ notBuilt: [] })).toBeUndefined();
  });

  it("reads a few phrases and nothing broader", () => {
    expect(partialHints("## Trail (phase 1: two regions)", "The ending is designed, not built yet.")).toHaveLength(2);
    expect(partialHints("Phase 10 is done. The later decision stands. The first of two commits. It was not built with care.")).toEqual([]);
  });

  it("uses the same phrases as the release check", () => {
    expect(String(SCRIPT_WORDS)).toBe(String(PARTIAL_WORDS));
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
  const decision = (text: string, status = "approved") => ({ "docs/decisions/0002-x.md": `---\nid: "0002"\nstatus: ${status}\n---\n${text}\n` });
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
    const line = "# The trail (phase 1: regions one and two)";
    const docs = { "docs/trail.md": `${line}\n` };
    expect(release({ items: [] }, docs)).toMatchObject({ status: 1, text: expect.stringContaining("docs/trail.md:1") });
    expect(release({ items: [], reviewed: [{ quote: line }] }, docs).status).toBe(1);
    expect(release({ items: [], reviewed: [{ quote: line, why: "Only one phase was asked for." }] }, docs).status).toBe(0);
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
    expect(release(waived).status).toBe(1);
  });

  it("clears an item only with proof it was built, or a Decision to drop it", () => {
    expect(release({ items: [{ ...item, status: "built" }] }).status).toBe(1);
    expect(release({ items: [{ ...item, status: "built", builtBy: { pr: "https://github.com/acme/trail/pull/60", proof: "tests count 48 stops" } }] }).status).toBe(0);
    expect(release({ items: [{ ...item, status: "dropped" }] }).status).toBe(1);
    expect(release({ items: [{ ...item, status: "dropped", decision: "docs/decisions/0002-x.md" }] }, decision("Drop NB-1.")).status).toBe(0);
  });

  it("feeds the deploy step, and never reads a broken list as nothing", () => {
    expect(openNotBuilt(release({ items: [item, { ...item, id: "NB-2", status: "built" }] }).repo)).toEqual([GAP.missing]);
    expect(openNotBuilt(release("{").repo)).toHaveLength(1);
    expect(openNotBuilt(release(undefined).repo)).toEqual([]);
  });
});
