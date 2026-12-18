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
import { mergeBoard, readBoard, writeBoard, BOARD_SCHEMA, type BoardFile, type BoardStep } from "../src/loop/board.js";
import { addDeployStep, appOnlyShip, deployNote, deployStepCode, foldDeploySteps } from "../src/loop/deployStep.js";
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

it("refreshes release source checks without marking a deployment done just because its PR merged", async () => {
  const state = tempDir();
  const api = new LoopApi(state);
  api.registerProject({ slug: "number-trek", title: "Number Trek", repoPath: tempDir() });
  const { task } = api.addQuickTask("number-trek", "Map cues");
  const url = "https://github.com/pmark/math-game/pull/70";
  addDeployStep(state, api.getProject("number-trek"), task, "wrangler deploy", [url], new Date());
  await api.refreshBoard(async (pr, options) => {
    expect(pr).toBe(url);
    expect(options?.includeMergedChecks).toBe(true);
    return { url, repo: "pmark/math-game", number: 70, title: "Map cues", state: "merged", checks: "passing", mergeable: "unknown", mergedAt: "2026-12-18T08:00:00Z" };
  });
  const deployment = readBoard(state)?.steps[0];
  expect(deployment?.deployChecks?.[0]).toMatchObject({ url, checks: "passing" });
  expect(deployment?.doneAt).toBeFalsy();
  expect(deployment?.live).toBeUndefined();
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

function loop(slug = "ppn", env: NodeJS.ProcessEnv = {}) {
  const state = tempDir();
  const api = new LoopApi(state, { ARCADIA_LOOP: "1", ...env }, () => new Date("2026-12-12T18:00:00Z"));
  api.registerProject({ slug, title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const plan = api.addPlan(slug, { title: "Pushover", outcome: "The dashboard banner clears" });
  const task = api.addTask(slug, { planId: plan.id, title: "Sync the Pushover worker's observability settings", acceptance: ["wrangler config matches the dashboard"] });
  api.setPlanStatus(slug, plan.id, "approved");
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
    expect(card.body).toContain(`"Deploys waiting" step on the Focus Board`);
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

  const appNote = "Merging doesn't deploy this; to ship it: pnpm --filter arcadia-web build, then ARCADIA_OPERATOR_APP=1 pnpm arcadia loop serve on the connected Mac";
  it.each([
    { slug: "arcadia", self: "1", flow: "1", pull: undefined, ships: true },
    { slug: "arcadia", self: undefined, flow: "1", pull: undefined, ships: false },
    { slug: "arcadia", self: "1", flow: undefined, pull: undefined, ships: false },
    { slug: "arcadia", self: "1", flow: "1", pull: "0", ships: false },
    { slug: "ppn", self: "1", flow: "1", pull: undefined, ships: false }
  ])("the loop's own app ships itself with no deploy step ($slug, self-restart=$self, flow=$flow, pull=$pull)", async ({ slug, self, flow, pull, ships }) => {
    const { api, state, launcher, tick } = loop(slug, { ARCADIA_APP_SELF_RESTART: self, ARCADIA_PR_FLOW: flow, ARCADIA_PR_FLOW_PULL: pull, ARCADIA_OPERATOR_APP: "1" });
    await tick();
    launcher.outcome = { kind: "done", summary: `Added the view. ${appNote}`, links: ["https://github.com/pmark/arcadia/pull/9"] };
    await tick();
    const card = api.listCards().find((item) => item.kind === "done")!;
    expect(card.title).toBe(`Ready to merge${ships ? "" : " (then deploy)"}: Sync the Pushover worker's observability settings`);
    expect(card.body.split("\n")[0]).toContain(ships ? "This ships itself" : "Merging doesn't deploy this.");
    expect(readBoard(state)?.steps.length ?? 0).toBe(ships ? 0 : 1);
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

describe("operator app notes the app's own update covers", () => {
  const running = { ARCADIA_OPERATOR_APP: "1", ARCADIA_APP_SELF_RESTART: "1" };
  it.each([
    "pnpm --filter ./apps/web build on the host, then restart arcadia loop serve",
    "rebuild the host's Operator app from main, either with the app's Update button or pnpm --filter arcadia-web build and a restart of the host's loop serve",
    "use the operator app's Update button (pull, build, restart under the supervisor) on the host after merge",
    "POST /api/v1/app/update on the supervised Arcadia host",
    "pnpm --filter arcadia-web build, then ARCADIA_OPERATOR_APP=1 pnpm arcadia loop serve on the connected Mac",
    "restart the updated operator app on its host with ARCADIA_OPERATOR_APP=1 pnpm arcadia loop serve",
    "rebuild the operator app (the app's Update arrow with ARCADIA_APP_SELF_RESTART=1, or pnpm --filter arcadia-web build)"
  ])("covered: %s", (ship) => expect(appOnlyShip(ship, running)).toBe(true));

  it.each([
    "restart the Operator app service on this build (restart-arcadia-services) for Rowan, and run pnpm arcadia go-broker install on the host",
    "run bash scripts/pilot/promote-beta.sh <merged-main-sha> from the release checkout, then arcadia-app restart on the beta pilot Mac",
    "rebuild the operator app and seed the database",
    "pnpm --filter arcadia-web build && pnpm migrate",
    "restart the operator app with $(cat cmd)",
    "scripts/services.sh restart",
    "wrangler deploy --env production",
    // Anything the app's own update (same environment, this host) wouldn't do keeps its step.
    "set ARCADIA_TASK_SESSIONS=1 in the operator app's environment and restart it",
    "restart the operator app with ARCADIA_NEW_FLAG=1",
    "add ARCADIA_FOO to the operator app's launchd plist, then restart it",
    "cp .env.example apps/web/.env.local and restart the operator app",
    "rebuild the operator app and restart the Arcadia service",
    "rebuild the operator app and restart the host",
    "deploy the web app to Cloudflare Pages",
    "restart the operator app after running the backfill script",
    "rebuild the operator app after you rotate the token",
    "update the operator app on the pilot Mac",
    "restart loop serve on every connected Mac",
    // The root build (dist, worker hooks, the bot) is not the app's own build.
    "pnpm build, then restart the operator app",
    "Pnpm build and restart the operator app",
    "Restart the operator app then PNPM BUILD",
    "npm run build and restart the web app",
    "pnpm install && pnpm build && run arcadia loop serve",
    // A flag the app doesn't already run with won't turn on by a same-environment restart.
    "restart the operator app with ARCADIA_TASK_SESSIONS=1",
    "ARCADIA_BOARD_LAUNCH=1 pnpm arcadia loop serve",
    "restart the operator app supervisor",
    "rebuild and restart the web app",
    "rebuild the operator web app on the Arcadia host from main (pnpm --dir apps/web build) and restart the host's web app",
    `restart the operator app ${"then rebuild it ".repeat(40)}`,
    // Unusual wording is kept as a step rather than guessed.
    "run pnpm --filter arcadia-web build, then restart the configured ARCADIA_OPERATOR_APP=1 pnpm arcadia loop serve process with its existing host flags"
  ])("not covered: %s", (ship) => expect(appOnlyShip(ship, running)).toBe(false));
});

describe("one waiting deploy per project, not one per task", () => {
  const project = { slug: "arcadia", title: "Arcadia" } as Parameters<typeof addDeployStep>[1];
  const task = (id: string, title: string) => ({ id, title }) as Parameters<typeof addDeployStep>[2];
  const at = new Date("2026-12-14T18:00:00Z");

  it("a second change joins the waiting deploy step instead of adding a row", () => {
    const state = tempDir();
    const first = addDeployStep(state, project, task("task_aaa111", "Add the Library view"), "restart the operator app", ["https://github.com/pmark/arcadia/pull/1"], at);
    const second = addDeployStep(state, project, task("task_bbb222", "Apply room themes"), "restart the operator app", [], at);
    const again = addDeployStep(state, project, task("task_bbb222", "Apply room themes"), "restart the operator app", [], at);
    expect(first.added && second.added).toBe(true);
    expect(again.added).toBe(false);
    expect(second.step.code).toBe(deployStepCode("task_aaa111"));
    const steps = readBoard(state)!.steps;
    expect(steps).toHaveLength(1);
    expect(steps[0].title).toBe("Deploy 2 merged changes");
    expect(steps[0].detail).toContain("“Add the Library view”, “Apply room themes”");
    // The same command is named once.
    expect(steps[0].acceptance?.[0].match(/restart the operator app/g)).toHaveLength(1);
    expect(steps[0].deploys?.map((deploy) => deploy.taskId)).toEqual(["task_aaa111", "task_bbb222"]);
    expect(steps[0].detail).toContain("Launch this once these merge: https://github.com/pmark/arcadia/pull/1.");

    // Re-importing the board file (which never carries deploys) keeps the changes.
    const imported = { ...readBoard(state)!, steps: readBoard(state)!.steps.map(({ deploys: _drop, ...step }) => step) };
    const merged = mergeBoard(readBoard(state), imported).board;
    expect(merged.steps[0].deploys).toHaveLength(2);

    // A file written before the second change joined: its stale words don't win, and a retired step brought back is counted once.
    const stale = { ...imported, steps: [
      { ...imported.steps[0], title: "Deploy: Add the Library view", detail: "stale" },
      { ...imported.steps[0], code: deployStepCode("task_bbb222"), title: "Deploy: Apply room themes", detail: "stale" }
    ] };
    const back = mergeBoard(readBoard(state), stale).board;
    expect(back.steps[0].title).toBe("Deploy 2 merged changes");
    foldDeploySteps(back);
    expect(back.steps).toHaveLength(1);
    expect(back.steps[0].deploys?.map((deploy) => deploy.taskId)).toEqual(["task_aaa111", "task_bbb222"]);
  });

  it("a deploy step the coordinator reworded stays on its own", () => {
    const state = tempDir();
    addDeployStep(state, project, task("task_aaa111", "Add the Library view"), "restart the operator app", [], at);
    const board = readBoard(state)!;
    board.steps[0].revisions = [{ at: at.toISOString(), by: "rowan", why: "clearer", title: "old", detail: "old" }];
    writeBoard(state, board);
    addDeployStep(state, project, task("task_bbb222", "Apply room themes"), "restart the operator app", [], at);
    expect(readBoard(state)!.steps).toHaveLength(2);
  });

  it("a launched deploy step stays as it is; the next change starts a new one", () => {
    const state = tempDir();
    addDeployStep(state, project, task("task_aaa111", "Add the Library view"), "restart the operator app", [], at);
    const board = readBoard(state)!;
    board.steps[0].taskId = "task_deploy1";
    writeBoard(state, board);
    addDeployStep(state, project, task("task_bbb222", "Apply room themes"), "restart the operator app", [], at);
    const steps = readBoard(state)!.steps;
    expect(steps.map((step) => step.title)).toEqual(["Deploy: Add the Library view", "Deploy: Apply room themes"]);
  });

  it("folds steps written one per task, reading their changes back from their words", () => {
    const old = (code: string, title: string, ship: string, extra: Partial<BoardStep> = {}): BoardStep => ({
      code, project: "arcadia", group: "Deploys waiting", kind: "agent", title: `Deploy: ${title}`, taskId: null,
      detail: `“${title}” only takes effect once it is deployed, and merging doesn't deploy it. Launch this once https://github.com/pmark/arcadia/pull/9 merges. The worker asks you on a card showing the exact command (${ship}) and runs it only when you press Allow.`,
      acceptance: [`Ran ${ship} from the merged main branch, after the operator's Allow on the card showing that exact command.`], ...extra
    });
    const board: BoardFile = {
      schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, updatedAt: null,
      projects: [{ slug: "arcadia", title: "Arcadia", goal: "", stand: [] }],
      steps: [
        old("DEPLOY-AAA", "Add the Library view", "pnpm --dir apps/web build"),
        { code: "AR-1", project: "arcadia", group: "Next", kind: "agent", title: "Something else", detail: "" },
        old("DEPLOY-BBB", "Apply room themes", "restart the operator app"),
        old("DEPLOY-CCC", "Revise a draft plan", "restart the operator app", { doneAt: "2026-12-13T00:00:00Z" })
      ]
    };
    expect(foldDeploySteps(board)).toEqual(["DEPLOY-BBB"]);
    expect(board.steps.map((step) => step.code)).toEqual(["DEPLOY-AAA", "AR-1", "DEPLOY-CCC"]);
    const kept = board.steps[0];
    expect(kept.title).toBe("Deploy 2 merged changes");
    expect(kept.deploys).toEqual([
      { taskId: "DEPLOY-AAA", title: "Add the Library view", ship: "pnpm --dir apps/web build", prs: ["https://github.com/pmark/arcadia/pull/9"] },
      { taskId: "DEPLOY-BBB", title: "Apply room themes", ship: "restart the operator app", prs: ["https://github.com/pmark/arcadia/pull/9"] }
    ]);
    expect(foldDeploySteps(board)).toEqual([]);
  });
});
