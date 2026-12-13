/**
 * Found on the Private Practice Now Project, 2026-12-10 to 2026-12-12:
 *  - a spend-check probe that failed once left the operator to say "Try now";
 *  - a merged Worker config change never reached Cloudflare, because neither
 *    the merge card nor the Focus Board said a deploy was still needed.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard } from "../src/loop/board.js";
import { deployNote, deployStepCode } from "../src/loop/deployStep.js";
import { oneOffSpendUnknown, spendCheckWith } from "../src/loop/rails.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import type { LaunchSpendResult } from "../src/spend/spendGuard.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-deploy-"));
  temporary.push(dir);
  return dir;
}

const CLEAR: LaunchSpendResult = { provider: "claude", verdict: "clear", codes: [], unknown: [] };
const PROBE_FAILED: LaunchSpendResult = { provider: "claude", verdict: "unknown", codes: [], unknown: ["not_subscription_auth:probe_failed"] };
const MISSING: LaunchSpendResult = { provider: "claude", verdict: "unknown", codes: [], unknown: ["not_subscription_auth:binary_missing"] };
const RISK: LaunchSpendResult = { provider: "claude", verdict: "risk", codes: ["extra_usage_enabled"], unknown: [] };

function evaluator(results: LaunchSpendResult[]) {
  const calls: string[] = [];
  const evaluate = (provider: string) => {
    calls.push(provider);
    return results[Math.min(calls.length - 1, results.length - 1)];
  };
  return { evaluate, calls };
}

describe("spend check: a one-off probe failure retries on its own", () => {
  it("passes when the second check clears, without the operator saying try again", () => {
    const { evaluate, calls } = evaluator([PROBE_FAILED, CLEAR]);
    expect(spendCheckWith(evaluate)("claude")).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
  });

  it("refuses after one retry when the probe keeps failing", () => {
    const { evaluate, calls } = evaluator([PROBE_FAILED, PROBE_FAILED]);
    const result = spendCheckWith(evaluate)("claude");
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("never retries a risk or an unknown a retry can't clear", () => {
    for (const verdict of [RISK, MISSING]) {
      const { evaluate, calls } = evaluator([verdict, CLEAR]);
      expect(spendCheckWith(evaluate)("claude").ok).toBe(false);
      expect(calls).toHaveLength(1);
    }
    expect(oneOffSpendUnknown({ ...PROBE_FAILED, unknown: ["not_subscription_auth:probe_failed", "api_key_helper:binary_missing"] })).toBe(false);
    expect(oneOffSpendUnknown({ ...PROBE_FAILED, unknown: ["api_key_helper:unreadable"] })).toBe(true);
  });

  it("still refuses a provider the guard doesn't cover, without checking", () => {
    const { evaluate, calls } = evaluator([CLEAR]);
    expect(spendCheckWith(evaluate)("gpt").ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("deploy note", () => {
  it("reads the command and environment from the worker's summary line", () => {
    expect(deployNote("Fixed the config.\nMerging doesn't deploy this; to ship it: `wrangler deploy --env production` in apps/marketing/pushover-worker.")).toBe(
      "wrangler deploy --env production in apps/marketing/pushover-worker"
    );
    expect(deployNote("Merging does not deploy it; to ship it: pnpm deploy:site")).toBe("pnpm deploy:site");
    expect(deployNote("Merging doesn’t deploy this; to ship it: wrangler deploy")).toBe("wrangler deploy");
    expect(deployNote("Fixed a typo in the README.")).toBeNull();
  });

  it("gives each task one stable board code", () => {
    expect(deployStepCode("task_83a52b1345")).toBe("DEPLOY-83A52B1345");
  });
});

class OneShot implements WorkerLauncher {
  readonly name = "one-shot";
  outcome: WorkerOutcome | null = null;
  async start(_request: WorkerStartRequest): Promise<WorkerHandle> {
    return { id: "w1" };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return this.outcome;
  }
}

function loop() {
  const state = tempDir();
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => new Date("2026-12-12T18:00:00Z"));
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const plan = api.addPlan("ppn", { title: "Pushover", outcome: "The dashboard banner clears" });
  const task = api.addTask("ppn", { planId: plan.id, title: "Sync the Pushover worker's observability settings", acceptance: ["wrangler config matches the dashboard"] });
  api.setPlanStatus("ppn", plan.id, "approved");
  const launcher = new OneShot();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) });
  return { api, state, launcher, tick, taskId: task.id };
}

describe("merged is not deployed: the card and the Focus Board say so", () => {
  it("a task whose change needs a deploy yields a card and a Focus Board step that name the command", async () => {
    const { api, state, launcher, tick, taskId } = loop();
    await tick();
    launcher.outcome = {
      kind: "done",
      summary: "Turned on logs and invocation logs in wrangler.toml. Merging doesn't deploy this; to ship it: wrangler deploy --env production (apps/marketing/pushover-worker)",
      links: ["https://github.com/pmark/private-practice-now/pull/1022"]
    };
    await tick();

    const card = api.listCards().find((item) => item.kind === "done")!;
    expect(card.title).toBe("Ready to merge (then deploy): Sync the Pushover worker's observability settings");
    expect(card.body.split("\n")[0]).toContain("Merging doesn't deploy this.");
    expect(card.body).toContain(deployStepCode(taskId));
    expect(card.body).toContain("wrangler deploy --env production (apps/marketing/pushover-worker)");

    const board = readBoard(state);
    expect(board?.projects.map((project) => project.slug)).toEqual(["ppn"]);
    const step = board?.steps.find((item) => item.code === deployStepCode(taskId));
    expect(step).toMatchObject({ project: "ppn", kind: "agent", persona: "ellis", title: "Deploy: Sync the Pushover worker's observability settings" });
    expect(step?.detail).toContain("https://github.com/pmark/private-practice-now/pull/1022");
    expect(step?.acceptance?.[0]).toContain("wrangler deploy --env production (apps/marketing/pushover-worker)");
    // Merging the pull request must not mark the deploy done.
    expect(step?.prs).toBeUndefined();
  });

  it("a task with no deploy note gets the plain card and no board step", async () => {
    const { api, state, launcher, tick } = loop();
    await tick();
    launcher.outcome = { kind: "done", summary: "Fixed a typo.", links: ["https://github.com/pmark/private-practice-now/pull/7"] };
    await tick();
    const card = api.listCards().find((item) => item.kind === "done")!;
    expect(card.title).toBe("Ready to merge: Sync the Pushover worker's observability settings");
    expect(readBoard(state)).toBeNull();
  });
});
