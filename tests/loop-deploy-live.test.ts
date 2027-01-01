/**
 * Found on the operator's Focus Board, 2026-12-20: eight Arcadia "Deploy"
 * steps stayed open although their changes were already running in the
 * operator app (which pulls merged main and restarts itself) or their deploy
 * task had finished. Deploy steps had no way to close but by hand.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { boardFile, readBoard, BOARD_SCHEMA, type BoardFile, type BoardPrState, type BoardStep } from "../src/loop/board.js";
import { appOnlyRelease, betaOnlyShip, closeLiveDeploys, deployWords, type LiveDeployFacts } from "../src/loop/deployStep.js";
import type { LoopTask } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-deploy-live-"));
  temporary.push(dir);
  return dir;
}

const U = (n: number) => `https://github.com/acme/arcadia/pull/${n}`;
const sha = (n: number) => n.toString(16).padStart(40, "a");
const APP = "pnpm --filter arcadia-web build, then restart the operator app service on the host";

function merged(n: number): BoardPrState {
  return { url: U(n), repo: "acme/arcadia", number: n, title: `PR ${n}`, state: "merged", checks: "none", mergeable: "unknown", mergedAt: "2026-12-19T10:00:00Z", mergeCommit: sha(n) };
}

function deployStep(code: string, changes: { n: number | null; ship: string; title?: string }[], extra: Partial<BoardStep> = {}): BoardStep {
  const deploys = changes.map((change, index) => ({ taskId: `task_${code}_${index}`, title: change.title ?? `Change ${change.n ?? "x"}`, ship: change.ship, prs: change.n === null ? [] : [U(change.n)] }));
  return { code, project: "arcadia", group: "Deploys waiting", kind: "agent", ...deployWords(deploys), persona: "ellis", taskId: null, deploys, ...extra };
}

function facts(running: number[], tasks: Record<string, Partial<LoopTask>> = {}, prs: number[] = running): LiveDeployFacts {
  return {
    taskOf: (step) => (step.taskId ? ({ id: step.taskId, pendingMerges: [], ...tasks[step.taskId] } as LoopTask) : undefined),
    isSelf: (slug) => slug === "arcadia",
    prs: new Map(prs.map((n) => [U(n), merged(n)])),
    running: new Set(running.map(sha)),
    env: SELF
  };
}

function board(steps: BoardStep[]): BoardFile {
  return { schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [{ slug: "arcadia", title: "Arcadia", goal: "", stand: [] }], steps, updatedAt: "2026-12-20T00:00:00Z" };
}

const NOW = new Date("2026-12-20T20:00:00Z");
/** The operator app pulls merged main and restarts itself (deployStep.ts selfUpdatingApp). */
const SELF = { ARCADIA_APP_SELF_RESTART: "1", ARCADIA_PR_FLOW: "1" };

describe("which ship notes the running app proves", () => {
  it("accepts the app's own rebuild and restart, however it is worded", () => {
    for (const ship of [APP, "Restart the operator app", "pnpm --filter arcadia-web build && arcadia-app restart", "POST /api/v1/app/update on the Mac after approval"]) {
      expect(appOnlyRelease(ship, {}), ship).toBe(true);
    }
  });

  it("refuses anything the running app can't prove: broker, beta channel, settings, flags, new environment", () => {
    for (const ship of [
      "pnpm arcadia go-broker install from an operator terminal",
      "scripts/pilot/promote-beta.sh, then restart the operator app",
      "In Settings > Agent names, set Coordinator = Relay, then restart the operator app",
      "restart the operator app with arcadia loop serve --allow-host",
      "ARCADIA_BOARD_LAUNCH=1 arcadia loop serve",
      "Restart LiteLLM",
      ""
    ]) {
      expect(appOnlyRelease(ship, {}), ship).toBe(false);
    }
    expect(appOnlyRelease("ARCADIA_BOARD_LAUNCH=1 arcadia loop serve", { ARCADIA_BOARD_LAUNCH: "1" })).toBe(true);
  });

  // Found 2026-12-28: both were live, and stayed on the board as waiting.
  it("accepts a fast-forward pull, and a restart that keeps its settings", () => {
    const on = { ARCADIA_OPERATOR_APP: "1", ARCADIA_BOARD_LAUNCH: "1", ARCADIA_PR_FLOW: "1" };
    const restart = "run pnpm --filter arcadia-web build from merged main on the Operator host, then restart its service with ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 ARCADIA_PR_FLOW=1 pnpm arcadia loop serve, retaining its existing settings";
    expect(appOnlyRelease("run git pull --ff-only origin main && pnpm --filter arcadia-web build && arcadia-app restart from the Arcadia Mac\u2019s dev Operator checkout", {})).toBe(true);
    expect(appOnlyRelease(restart, on)).toBe(true);
    expect(appOnlyRelease(restart, {})).toBe(false);
    for (const ship of ["restart the operator app, then change its existing settings", "restart the operator app with the current settings page set to Relay", "restart the operator app, keeping its existing settings but the name"]) {
      expect(appOnlyRelease(ship, on), ship).toBe(false);
    }
  });
});

// Found 2026-12-27: "Deploy 16 merged changes" asked the operator for a beta release they had postponed.
const BETA = "run scripts/pilot/promote-beta.sh from the Arcadia release checkout for the beta channel";
describe("which ship notes wait only for the beta channel", () => {
  it.each([
    BETA,
    "run scripts/pilot/promote-beta.sh from Arcadia main, then arcadia-app update on the beta Operator app host",
    "run scripts/pilot/promote-beta.sh from the Arcadia checkout after main passes CI, then run arcadia-app restart on beta Operator hosts",
    "run scripts/pilot/promote-beta.sh from Arcadia for the beta channel, then arcadia-app update on the pilot Operator Mac",
    "run scripts/pilot/promote-beta.sh from the Arcadia repository after merge to release to the beta channel. Beta hosts pick it up automatically or via arcadia-app update",
    "run scripts/pilot/promote-beta.sh from the Arcadia release checkout after the merged main commit passes its checks, then run arcadia-app update on the Operator Mac for the beta channel",
    "run bash scripts/pilot/promote-beta.sh <merged-main-sha> from the release checkout",
    // The ten wordings that got past this rule into "Deploy 12 merged changes", 2026-12-31.
    "run scripts/pilot/promote-beta.sh <merged-commit> from the Arcadia main checkout to promote to beta, then run arcadia-app update && arcadia-app restart on the Mac running the installed beta app",
    "run scripts/pilot/promote-beta.sh from the Arcadia checkout for the beta channel, then arcadia-app update on the installed Mac if automatic updates are off",
    "arcadia-app restart on the Operator Mac's main-tracking dev service (beta: scripts/pilot/promote-beta.sh from the main checkout, then arcadia-app restart on the beta Mac)",
    "run scripts/pilot/promote-beta.sh from the Arcadia main checkout to promote beta, then arcadia-app update on the installed Mac",
    "run scripts/pilot/promote-beta.sh from the Arcadia main checkout after the merge, then arcadia-app update on the beta-installed Mac",
    "run scripts/pilot/promote-beta.sh from checked Arcadia main to the beta channel, then run arcadia-app update and arcadia-app restart on the installed beta Mac",
    "run scripts/pilot/promote-beta.sh from the Arcadia main checkout for beta, then run arcadia-app update on the beta-installed Mac",
    "scripts/pilot/promote-beta.sh from checked main, followed by arcadia-app update on the installed beta Mac",
    "arcadia-app update && arcadia-app restart on the installed beta host after an approved beta promotion",
    "run scripts/pilot/promote-beta.sh from the Arcadia release checkout to promote the merged revision to beta, then run arcadia-app update && arcadia-app restart on the Mac serving Operator"
  ])("beta only: %s", (ship) => {
    expect(betaOnlyShip(ship, SELF)).toBe(true);
    expect(betaOnlyShip(ship, { ...SELF, ARCADIA_BETA_DEPLOYS: "1" })).toBe(false);
  });

  it.each([
    APP,
    `${BETA}, then scripts/services.sh restart`,
    `${BETA}, then restart the Mac`,
    `${BETA} && pnpm migrate`,
    `${BETA}, then pnpm arcadia go-broker install`,
    `${BETA} with ARCADIA_NEW_FLAG=1`,
    `${BETA}, then save Coordinator = Relay in Settings`,
    `${BETA}, then rotate the token`,
    "run scripts/pilot/promote-beta.sh --force",
    "run /tmp/scripts/pilot/promote-beta.sh from main",
    "update the beta channel",
    "arcadia-app update on the installed Mac",
    "run arcadia-app update && pnpm migrate on the beta Mac",
    "after approval, run scripts/pilot/promote-beta.sh from Arcadia main, then arcadia-app update and node --import tsx scripts/product-audits.ts on the installed Mac",
    "run scripts/pilot/promote-beta.sh for Arcadia beta, then arcadia-app update on the Operator host. The operator's Confirm Publish runs wrangler deploy --config wrangler.jsonc from the reviewed build for the selected Cloudflare Worker"
  ])("not beta only: %s", (ship) => expect(betaOnlyShip(ship, SELF)).toBe(false));

  it("leaves the step once the running app has the change, and keeps what is really left", () => {
    const b = board([deployStep("DEPLOY-A", [
      { n: 1, ship: BETA }, { n: 2, ship: "scripts/services.sh restart", title: "Restart the workers" }, { n: 3, ship: BETA },
      { n: 4, ship: "run pnpm --filter arcadia-web build and start it with ARCADIA_LAB_SITE=1 arcadia loop serve" }
    ], { taskId: "task_ready" })]);
    // Change 3 merged but isn't running yet.
    expect(closeLiveDeploys(b, facts([1, 2, 4], { task_ready: { status: "ready" } }, [1, 2, 3, 4]), NOW)).toEqual({ closed: [], trimmed: [{ code: "DEPLOY-A", live: 2 }] });
    expect(b.steps[0].deploys!.map((change) => change.prs[0])).toEqual([U(2), U(3)]);
    const only = board([deployStep("DEPLOY-B", [{ n: 1, ship: BETA }])]);
    expect(closeLiveDeploys(only, facts([1]), NOW).closed).toEqual(["DEPLOY-B"]);
    expect(closeLiveDeploys(board([{ ...deployStep("DEPLOY-C", [{ n: 1, ship: BETA }]), project: "lab" }]), facts([1]), NOW).closed).toEqual([]);
  });

  it("a flag that is on by default still counts as missing where the host turned it off", () => {
    const ship = "ARCADIA_LAB_SITE=1 arcadia loop serve";
    expect(appOnlyRelease(ship, {})).toBe(true);
    expect(appOnlyRelease(ship, { ARCADIA_LAB_SITE: "0" })).toBe(false);
  });

  it("the board refresh reads those pull requests too", async () => {
    const state = tempDir();
    const api = new LoopApi(state, SELF, () => NOW);
    writeFileSync(boardFile(state), JSON.stringify(board([deployStep("DEPLOY-A", [{ n: 1, ship: BETA }])])));
    expect((await api.refreshBoard(async () => merged(1), { contains: async () => true })).deployed).toEqual(["DEPLOY-A"]);
  });
});

describe("deploy steps close once they happened", () => {
  it("closes a step whose every change is in the running app", () => {
    const b = board([deployStep("DEPLOY-A", [{ n: 1, ship: APP }, { n: 2, ship: "Restart the operator app" }])]);
    expect(closeLiveDeploys(b, facts([1, 2]), NOW)).toEqual({ closed: ["DEPLOY-A"], trimmed: [] });
    expect(b.steps[0]).toMatchObject({ doneAt: NOW.toISOString(), doneBy: "deployed" });
  });

  it("leaves a step whose change merged but isn't running yet", () => {
    const b = board([deployStep("DEPLOY-A", [{ n: 1, ship: APP }])]);
    expect(closeLiveDeploys(b, facts([], {}, [1]), NOW).closed).toEqual([]);
    expect(b.steps[0].doneAt).toBeUndefined();
  });

  it("cuts a step down to the changes still waiting, in fresh words", () => {
    const b = board([deployStep("DEPLOY-A", [
      { n: 1, ship: APP },
      { n: 2, ship: "pnpm arcadia go-broker install", title: "Harden the broker" },
      { n: 3, ship: APP },
      { n: null, ship: APP, title: "Test Outputs" }
    ])]);
    expect(closeLiveDeploys(b, facts([1, 2, 3]), NOW)).toEqual({ closed: [], trimmed: [{ code: "DEPLOY-A", live: 2 }] });
    const [step] = b.steps;
    expect(step.doneAt).toBeUndefined();
    expect(step.deploys!.map((change) => change.title)).toEqual(["Harden the broker", "Test Outputs"]);
    expect(step.title).toBe("Deploy 2 merged changes");
  });

  it("closes an older step whose launched deploy task finished, with no changes listed", () => {
    const b = board([deployStep("DEPLOY-OLD", [{ n: null, ship: "pnpm arcadia go-broker install" }], { taskId: "task_old", deploys: [] })]);
    expect(closeLiveDeploys(b, facts([], { task_old: { status: "done" } }), NOW).closed).toEqual(["DEPLOY-OLD"]);
  });

  it("leaves steps the operator reopened, deploys at work, other projects and reworded words alone", () => {
    const reopened = deployStep("DEPLOY-R", [{ n: 1, ship: APP }], { keepOpen: true });
    const busy = deployStep("DEPLOY-B", [{ n: 1, ship: APP }], { taskId: "task_busy" });
    const other = { ...deployStep("DEPLOY-O", [{ n: 1, ship: APP }]), project: "lab" };
    const reworded = deployStep("DEPLOY-W", [{ n: 1, ship: APP }, { n: 2, ship: "pnpm arcadia go-broker install" }], { revisions: [{ at: "x", by: "rowan", why: "clearer", title: "t", detail: "d" }] });
    const b = board([reopened, busy, other, reworded]);
    expect(closeLiveDeploys(b, facts([1, 2], { task_busy: { status: "needs-you" } }), NOW)).toEqual({ closed: [], trimmed: [] });
    expect(b.steps.every((step) => !step.doneAt)).toBe(true);
    expect(reworded.deploys).toHaveLength(2);
  });

  it("a step taken back to not done stays open on the next refresh", async () => {
    const state = tempDir();
    const api = new LoopApi(state, SELF, () => NOW);
    writeFileSync(boardFile(state), JSON.stringify(board([deployStep("DEPLOY-A", [{ n: 1, ship: APP }])])));
    const app = { contains: async (commit: string) => commit === sha(1) };
    const reader = async () => merged(1);
    const first = await api.refreshBoard(reader, app);
    expect(first.deployed).toEqual(["DEPLOY-A"]);
    api.markBoardStep("DEPLOY-A", { done: false });
    expect(readBoard(state)!.steps[0]).toMatchObject({ doneAt: null, keepOpen: true });
    expect((await api.refreshBoard(reader, app)).deployed).toEqual([]);
    expect(readBoard(state)!.steps[0].doneAt).toBeNull();
  });

  it("without the running app, or an app that doesn't update itself, a refresh closes nothing by merge alone", async () => {
    for (const [env, app] of [[SELF, undefined], [{}, { contains: async () => true }]] as const) {
      const state = tempDir();
      const api = new LoopApi(state, env, () => NOW);
      writeFileSync(boardFile(state), JSON.stringify(board([deployStep("DEPLOY-A", [{ n: 1, ship: APP }])])));
      expect((await api.refreshBoard(async () => merged(1), app)).deployed).toEqual([]);
    }
  });

  it("leaves a launched step whose task is done but still waits to merge as it is", () => {
    const b = board([deployStep("DEPLOY-A", [{ n: 1, ship: APP }, { n: 2, ship: "pnpm arcadia go-broker install" }], { taskId: "task_t" })]);
    expect(closeLiveDeploys(b, facts([1, 2], { task_t: { status: "done", pendingMerges: [U(9)] } }), NOW)).toEqual({ closed: [], trimmed: [] });
  });
});
