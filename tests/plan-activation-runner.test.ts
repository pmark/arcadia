import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { createOperatorHandler } from "../apps/web/server/handler.ts";
import { authenticatedActivation, createGovernedActivations, loadActivation } from "../apps/web/server/governedActivation.ts";
import type { OperatorSource } from "../apps/web/src/contract/operator.ts";
import { OPERATOR_API_PREFIX } from "../apps/web/src/contract/operator.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";
import { withDatabase } from "../src/db/connection.js";
import { upsertProject, upsertProjectMetadata } from "../src/db/repositories.js";
import { arrangeActionOrder, loadActionOrder } from "../src/dispatch/order.js";
import { planAmendmentLauncher, startRunLauncher, validateOperatorScriptContract } from "../src/operatorActions/libraryContract.js";
import { documentState, runPlanAmendment, type PlanActivationInput, type PlanAmendmentResult } from "../src/operatorActions/planAmendment.js";
import * as projectLibraries from "../src/operatorActions/projectLibraries.js";
import * as runnerLocks from "../src/operatorActions/runnerLock.js";
import * as commands from "../src/commands/agentAsk.js";
import { buildAgentQueue } from "../src/dispatch/queue.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];
const sourceRoot = path.resolve(import.meta.dirname, "..");
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const action = (id: string, status: string, depends_on: string[] = []) => ({ id, title: `Do ${id}`, status, responsibility: "agent", effort: "session", next_action: `Do ${id}`, expected_artifact: `${id} evidence`, clarification: "clarified", confidence: "high", acceptance_criteria: [`The ${id} receipt records a real newline.`], depends_on, decisions: [], references: [] });

function fixture(options: { first?: boolean; inProcess?: boolean; previousFinished?: boolean; startRunCard?: boolean } = {}) {
  const finished = options.previousFinished === true;
  const root = mkdtempSync(path.join(os.tmpdir(), "arcadia-plan-activation-"));
  roots.push(root);
  const repo = path.join(root, "repo");
  const workspace = path.join(root, "workspace");
  const origin = path.join(root, "origin.git");
  const host = options.first ? path.join(root, "arcadia") : repo;
  const library = path.join(host, "artifacts/generated/operator-scripts");
  mkdirSync(library, { recursive: true });
  mkdirSync(path.join(repo, "docs/plans"), { recursive: true });
  mkdirSync(path.join(host, "scripts"));
  copyFileSync(path.join(sourceRoot, "mise.toml"), path.join(host, "mise.toml"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "runner-test@example.invalid");
  git("config", "user.name", "Runner Test");
  git("config", "commit.gpgsign", "false");
  git("init", "--bare", "-q", origin);
  git("remote", "add", "origin", origin);
  // A finished previous Plan is `complete` with every Action done, and neither it nor PROJECT.md names a current Action.
  const oldCurrent = finished ? {} : { current_action: "old-first" };
  const project = { arcadia: "v1", type: "project", slug: "demo", name: "Demo", status: "active", goal: "Prove activation", outcome: "Safe activation", milestone: "Old milestone", active_plan: "old-plan", ...oldCurrent, updated: "2026-10-01" };
  const oldPlan = { arcadia: "v1", type: "plan", slug: "old-plan", project: "demo", status: finished ? "complete" : "active", milestone: "Old milestone", ...oldCurrent, token_impact: "none", token_budget: "No models", updated: "2026-10-01", actions: [action("old-first", finished ? "done" : "open")], questions: [], decisions: [], recommended_model: "sonnet", recommended_reasoning_effort: "medium" };
  const newPlan = { arcadia: "v1", type: "plan", slug: "new-plan", project: "demo", status: "draft", milestone: "New milestone: unattended", token_impact: "none", token_budget: "No models", updated: "2026-10-01", actions: [action("done-one", "done"), action("next-one", "open", ["done-one"]), action("later-one", "open", ["next-one"])], questions: [], decisions: [], recommended_model: "standard", recommended_reasoning_effort: "medium" };
  const writeDoc = (file: string, data: unknown) => writeFileSync(path.join(repo, file), `---\n${stringify(data)}---\n\n# Real document body\n`);
  writeDoc("PROJECT.md", options.first ? { ...project, active_plan: undefined, current_action: undefined } : project);
  if (!options.first) writeDoc("docs/plans/old-plan.md", oldPlan);
  writeDoc("docs/plans/new-plan.md", newPlan);
  // An older-dated log proves the canonical append may restamp its `updated` on any later day.
  if (!options.first) writeDoc("MISSION_LOG.md", { arcadia: "v1", type: "log", slug: "demo-mission-log", project: "demo", updated: "2026-10-01" });
  writeFileSync(path.join(repo, ".gitignore"), "node_modules\nsrc\nartifacts/generated/operator-scripts/runs/\n");
  symlinkSync(path.join(sourceRoot, "src"), path.join(host, "src"), "dir");
  symlinkSync(path.join(sourceRoot, "node_modules"), path.join(host, "node_modules"), "dir");
  for (const file of ["run-plan-amendment.mjs", "plan-amendment-worker.ts"]) copyFileSync(path.join(sourceRoot, "scripts", file), path.join(host, "scripts", file));
  initWorkspace(workspace);
  const projectId = withDatabase(workspace, db => {
    const row = upsertProject(db, { name: "Demo", mission: "Hermetic proof", goal: "Safe activation", status: "active", currentMilestone: "Old milestone", nextAction: "Prove activation", workClassification: "agent" });
    upsertProjectMetadata(db, { projectId: row.id, repoPath: repo });
    if (!options.first) arrangeActionOrder(db, { currentKeys: ["demo/old-first"], order: ["demo/old-first"], requestId: "fixture-order", apply: true });
    return row.id;
  });
  // The Ask is never registered beforehand: the runner records exactly this input, as on the live host.
  const ask = { agent_ask: "v1", request_id: "activate-new", project: "demo", intent: "plan", target_ref: "plan/new-plan", requested_authority: "apply_if_approved", desired_result: "Make new-plan the active Plan at next-one and park old-plan as draft." };
  const askPath = path.join(repo, ".arcadia/asks/agent-ask-activate-new.yaml");
  if (!options.first) { mkdirSync(path.dirname(askPath), { recursive: true }); writeFileSync(askPath, stringify(ask)); }
  git("add", "."); git("commit", "-qm", "Pinned source");
  const input: PlanActivationInput = {
    schema: "arcadia-plan-activation-v1",
    checkout: { path: repo, origin, branch: "main", reviewedBase: git("rev-parse", "HEAD") },
    ask: { path: path.relative(repo, askPath), sha256: createHash("sha256").update(stringify(ask)).digest("hex"), proposal: "activate-new" },
    settlement: { requestId: "accept-activate-new", disposition: "accepted", operator: true, activate: true, action: "next-one", model: "standard", effort: "medium", placement: "top" },
    envelope: {
      project: "demo", plan: "new-plan", previousPlan: "old-plan", action: "next-one", log: "MISSION_LOG.md",
      projectBefore: { slug: "demo", active_plan: "old-plan", current_action: finished ? null : "old-first", milestone: "Old milestone" },
      projectAfter: { active_plan: "new-plan", current_action: "next-one", milestone: "New milestone: unattended" },
      planBefore: { slug: "new-plan", project: "demo", status: "draft", current_action: null, milestone: "New milestone: unattended" },
      planAfter: { status: "active", current_action: "next-one", recommended_model: "standard", recommended_reasoning_effort: "medium" },
      previousPlanBefore: { slug: "old-plan", project: "demo", status: finished ? "complete" : "active", current_action: finished ? null : "old-first" },
      previousPlanAfter: { status: finished ? "complete" : "draft", current_action: null },
      actionUnchanged: { id: "next-one", title: "Do next-one", status: "open", responsibility: "agent", clarification: "clarified" },
      queueSegment: ["demo/next-one", "demo/later-one"]
    },
    publication: { remote: "origin", branch: "main" }
  };
  if (options.first) {
    input.ask.inline = stringify(ask);
    input.publication.mode = "local-review";
    Object.assign(input.envelope, {
      previousPlan: null, previousPlanBefore: {}, previousPlanAfter: {},
      projectBefore: { ...input.envelope.projectBefore, active_plan: null, current_action: null }
    });
  }
  const id = "activate-new-plan";
  const descriptor = path.join(library, `${id}.json`);
  const script = path.join(library, `${id}.sh`);
  // A START card pins its own launcher and a complete startRun contract (validated at settlement, as on the live host).
  const startCard = {
    kind: "grant", expires_at: "2099-01-01T00:00:00Z",
    startRun: {
      schema: "arcadia-start-run-v1", reviewedRevision: "a".repeat(40), executorSha256: "b".repeat(64), workspace: "martianrover",
      project: "demo", plan: "new-plan", actions: ["next-one"], provider: "claude-code-cli", transitions: ["validation", "acceptance", "pointer", "packet_approval"],
      concurrency: 1, packetApprovalHours: 24, intent: "Activate new-plan at next-one.", spendDecision: "0130", integrationDecision: "0058",
      requiredDecisions: ["0130", "0058", "0097", "0134", "0156", "0157", "0141", "0143", "0161", "0162"],
      requiredFiles: ["scripts/start-run.sh", "src/sessions/tmuxLauncher.ts"], production: { revision: 83, epoch: 46 }, queueRevision: 290,
      workerLabel: "com.arcadia.local.1.worker", gateCardId: "enable-capacity-gate-20261017", offId: "restore-off-production",
      grantedBy: "P. Mark Anderson, by pressing this per-run START card from /actions under Decisions 0156 and 0157",
      consumedHistory: [{ path: "/abs/one.consumed.json", sha256: "c".repeat(64) }]
    }
  };
  const saveDescriptor = () => writeFileSync(descriptor, JSON.stringify({ schema: "arcadia-operator-script-v1", id, script: `${id}.sh`, title: "Hermetic activation", problem: "Prove safe activation", desired_effect: "Activate the pinned Plan", authority: { does: ["Activate this Plan"], never_does: ["Start a Session"] }, success: { effect: "Plan active", next: "Keep receipt" }, failure: { effect: "Refused", next: "Restore named precondition" }, repeatable: false, planActivation: input, ...(options.startRunCard ? startCard : {}) }, null, 2) + "\n");
  saveDescriptor();
  writeFileSync(script, options.startRunCard ? startRunLauncher(id) : planAmendmentLauncher(id)); chmodSync(script, 0o755);
  if (!options.first) { git("add", "."); git("commit", "-qm", "Publish reviewed envelope"); } git("push", "-q", "origin", "main");
  const run = () => {
    if (options.startRunCard || options.inProcess) {
      // The START-card launcher drives the same in-process runner entry point (scripts/plan-amendment-worker.ts).
      const names = ["ARCADIA_WORKSPACE", "ARCADIA_CONFIG_PATH", "ARCADIA_OPERATOR_SCRIPT_ID", "ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR"];
      const previous = names.map(name => process.env[name]);
      Object.assign(process.env, { ARCADIA_WORKSPACE: workspace, ARCADIA_CONFIG_PATH: path.join(root, "no-host-config.json"), ARCADIA_OPERATOR_SCRIPT_ID: id, ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR: descriptor });
      try { return runPlanAmendment(descriptor); }
      finally { names.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; }); }
    }
    const execution = spawnSync(script, ["run"], { cwd: host, encoding: "utf8", timeout: 60_000, env: { ...process.env, ARCADIA_WORKSPACE: workspace, ARCADIA_CONFIG_PATH: path.join(root, "no-host-config.json"), ARCADIA_OPERATOR_SCRIPT_ID: id, ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR: descriptor } });
    const receipt = JSON.parse(readFileSync(path.join(library, "runs/receipts", `${id}.json`), "utf8")) as PlanAmendmentResult;
    expect(execution.status, execution.stderr + execution.stdout).toBe(receipt.status === "succeeded" ? 0 : 1);
    return receipt;
  };
  const commit = () => { git("add", "."); git("commit", "-qm", "Fixture change"); git("push", "-q", "origin", "main"); };
  const count = () => withDatabase(workspace, db => (db.prepare("SELECT count(*) AS count FROM agent_ask_settlements").get() as { count: number }).count);
  const governed = ["PROJECT.md", ...(options.first ? [] : ["docs/plans/old-plan.md"]), "docs/plans/new-plan.md"];
  const noMutation = (reason: string) => {
    const head = git("rev-parse", "HEAD");
    const before = governed.map(file => readFileSync(path.join(repo, file), "utf8"));
    const order = withDatabase(workspace, db => [...loadActionOrder(db).positions]);
    const result = run();
    expect(result.reason, result.message).toBe(reason);
    expect(result.status).toBe("failed");
    expect(result.next).toBeTruthy();
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(governed.map(file => readFileSync(path.join(repo, file), "utf8"))).toEqual(before);
    expect(withDatabase(workspace, db => [...loadActionOrder(db).positions])).toEqual(order);
    expect(count()).toBe(0);
    expect(existsSync(path.join(result.runDirectory, "failure-handoff.txt"))).toBe(true);
    return result;
  };
  return { root, repo, workspace, input, descriptor, script, run, commit, git, count, noMutation, saveDescriptor, writeDoc, project, oldPlan, newPlan, projectId };
}

describe("Plan-activation operator action through the shared runner", () => {
  it("preserves the canonical receipt when descriptor bytes change after entry but under the lock", () => {
    const f = fixture({ first: true, inProcess: true });
    const settled = f.run();
    expect(settled.reason).toBe("SETTLED_LOCAL");
    const latest = path.join(path.dirname(f.descriptor), "runs/receipts/activate-new-plan.json");
    const original = readFileSync(latest, "utf8");
    const digest = createHash("sha256").update(readFileSync(f.descriptor)).digest("hex");
    const claim = runnerLocks.claimRunnerLock;
    vi.spyOn(runnerLocks, "claimRunnerLock").mockImplementation((...args) => {
      const result = claim(...args);
      writeFileSync(f.descriptor, readFileSync(f.descriptor, "utf8") + " ");
      return result;
    });
    const head = f.git("rev-parse", "HEAD");
    const result = runPlanAmendment(f.descriptor, digest);
    expect(result.reason).toBe("CHANGED_ENVELOPE");
    expect(readFileSync(latest, "utf8")).toBe(original);
    expect(JSON.parse(readFileSync(path.join(result.runDirectory, "receipt.json"), "utf8")).reason).toBe("CHANGED_ENVELOPE");
    expect(f.git("rev-parse", "HEAD")).toBe(head);
    expect(f.count()).toBe(1);
  });

  it("HTTP approves the exact existing first Plan once and preserves local-only replay", async () => {
    const f = fixture({ first: true });
    const canonicalLibrary = path.dirname(f.descriptor);
    const host = path.resolve(canonicalLibrary, "../../..");
    const library = path.join(canonicalLibrary, "operator-app");
    mkdirSync(library);
    const descriptor = path.join(library, path.basename(f.descriptor));
    renameSync(f.descriptor, descriptor);
    renameSync(f.script, path.join(library, path.basename(f.script)));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: host });
    vi.stubEnv("ARCADIA_WORKSPACE", f.workspace);
    vi.stubEnv("ARCADIA_CONFIG_PATH", path.join(f.root, "no-host-config.json"));
    const before = f.git("rev-parse", "HEAD");
    const api = createOperatorHandler({} as OperatorSource, {
      allowedHosts: ["arcadia.example.ts.net"], governedActivations: createGovernedActivations(library),
      authenticateActivation: req => authenticatedActivation(req, "operator@example.test")
    });
    const headers = { host: "arcadia.example.ts.net:3031", origin: "https://arcadia.example.ts.net:3031", "content-type": "application/json", "tailscale-user-login": "operator@example.test" };
    const post = async (body: unknown, extra = {}) => {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: "POST", url: `${OPERATOR_API_PREFIX}/governed-activations`, headers: { ...headers, ...extra }, socket: { remoteAddress: "127.0.0.1" } }) as unknown as IncomingMessage;
      let output = "";
      const res = { statusCode: 200, headersSent: false, setHeader: () => undefined, end: (value: string) => { output = value; } };
      await api(req, res as unknown as ServerResponse);
      return { status: res.statusCode, json: () => JSON.parse(output), clone: () => ({ text: () => output }) };
    };
    try {
      const card = loadActivation(library, "activate-new-plan").view;
      expect(card.actions).toEqual(f.input.envelope.queueSegment);
      // Actual unchanged Dashboard enumeration and key resolver cannot discover or press this card.
      vi.stubEnv("ARCADIA_OPERATOR_SCRIPT_LIBRARY", canonicalLibrary);
      vi.spyOn(projectLibraries, "discoverProjectOperatorLibraries").mockReturnValue({ libraries: [], unavailable: null });
      const legacy = await import("../apps/dashboard/app/api/operator-script/route");
      expect((await (await legacy.GET()).json()).scripts).toEqual([]);
      await expect(legacy.loadDescriptor(card.id)).rejects.toThrow();
      await expect(legacy.loadDescriptor(`operator-app/${card.id}`)).rejects.toThrow(/Invalid operator-script id/);
      const alias = `${canonicalLibrary}-alias`;
      symlinkSync(canonicalLibrary, alias, "dir");
      expect(() => loadActivation(path.join(alias, "operator-app"), card.id)).toThrow(/symlinks/);
      const top = path.join(canonicalLibrary, `${card.id}.json`);
      expect(existsSync(top)).toBe(false);
      const pin = { id: card.id, digest: card.digest };
      expect((await post(pin, { "tailscale-user-login": "other@example.test" })).status).toBe(403);
      expect((await post(pin, { origin: "https://other.ts.net" })).status).toBe(403);
      expect((await post(pin, { origin: "" })).status).toBe(403);
      expect((await post({ ...pin, digest: "a".repeat(64) })).status).toBe(409);
      expect((await post({ ...pin, command: "anything" })).status).toBe(400);
      expect(f.git("rev-parse", "HEAD")).toBe(before);
      const approved = await post(pin);
      expect(approved.status, approved.clone().text()).toBe(200);
      expect((await approved.json()).receipt.reason).toBe("SETTLED_LOCAL");
      const head = f.git("rev-parse", "HEAD");
      expect((await (await post(pin)).json()).receipt.reason).toBe("REPLAY_LOCAL");
      expect(f.git("rev-parse", "HEAD")).toBe(head);
      expect(f.count()).toBe(1);
      expect(f.git("ls-remote", "origin", "refs/heads/main").split("	")[0]).toBe(before);
      expect(existsSync(path.join(host, ".arcadia-loop"))).toBe(false);
      const receipt = readFileSync(path.join(library, "runs/receipts", `${card.id}.json`), "utf8");
      const d = JSON.parse(readFileSync(descriptor, "utf8"));
      d.title += " changed";
      writeFileSync(descriptor, JSON.stringify(d));
      expect((await post(pin)).status).toBe(409);
      expect(readFileSync(path.join(library, "runs/receipts", `${card.id}.json`), "utf8")).toBe(receipt);
      d.planActivation.publication.mode = "push";
      writeFileSync(descriptor, JSON.stringify(d));
      expect((await post(pin)).status).toBe(500);
      expect(f.count()).toBe(1);
    } finally { /* Fixture cleanup runs in afterEach. */ }
  }, 120_000);

  it("activates the first draft from a separate operator library, leaves origin untouched and replays locally", () => {
    const f = fixture({ first: true });
    const descriptor = JSON.parse(execFileSync(f.script, ["--describe"], { encoding: "utf8" }));
    validateOperatorScriptContract(descriptor, descriptor.id, readFileSync(f.script, "utf8"));
    const result = f.run();
    expect(result.reason, result.message).toBe("SETTLED_LOCAL");
    expect(f.git("rev-parse", "HEAD")).toBe(result.settlement?.documentsCommit);
    expect(f.git("rev-parse", "HEAD^")).toBe(f.input.checkout.reviewedBase);
    expect(f.git("diff", "--name-only", "HEAD^", "HEAD").split("\n")).toEqual(["MISSION_LOG.md", "PROJECT.md", "docs/plans/new-plan.md"]);
    expect(withDatabase(f.workspace, db => [...loadActionOrder(db).positions.keys()])).toEqual(f.input.envelope.queueSegment);
    const replay = f.run();
    expect(replay.reason, replay.message).toBe("REPLAY_LOCAL");
    expect(replay.settlement?.documentsCommit).toBe(result.settlement?.documentsCommit);
    expect(f.count()).toBe(1);
    expect(f.git("ls-remote", "origin", "refs/heads/main").split("\t")[0]).toBe(f.input.checkout.reviewedBase);
  }, 120_000);

  it("refuses a registry move after resolution but before the first governance write", () => {
    const f = fixture({ first: true, inProcess: true });
    const settle = commands.runAgentAskSettleCommand;
    vi.spyOn(commands, "runAgentAskSettleCommand").mockImplementation(options => settle({
      ...options, hooks: { beforeDocumentWrite: () => withDatabase(f.workspace, db => {
        upsertProjectMetadata(db, { projectId: f.projectId, repoPath: f.root });
      }) }
    }));
    expect(f.noMutation("WRONG_CHECKOUT").message).toContain("at write fence");
  });

  it("retains a recovery receipt if an approved first activation Action cannot project", () => {
    const f = fixture({ first: true, inProcess: true });
    const settle = commands.runAgentAskSettleCommand;
    vi.spyOn(commands, "runAgentAskSettleCommand").mockImplementation(options => settle({
      ...options, hooks: { beforeOperationalProjection: () => {
        const file = "docs/plans/new-plan.md";
        const fields = documentState(readFileSync(path.join(f.repo, file), "utf8")).fields;
        f.writeDoc(file, { ...fields, actions: f.newPlan.actions.slice(0, -1) });
      } }
    }));
    const result = f.run();
    expect(result.reason, result.message).toBe("SETTLEMENT_RECOVERY");
    expect(result.settlement?.documentsCommit).toBe(f.git("rev-parse", "HEAD"));
    expect(result.settlement?.recovery).toMatchObject({ documentsCommitted: true, operationalSync: "pending",
      reason: expect.stringMatching(/exactly once/) });
    expect(f.count()).toBe(1);
    expect(withDatabase(f.workspace, db => loadActionOrder(db).positions.size)).toBe(0);
  });

  it("inserts the first segment above the latest unrelated order after commit, leaving unranked work alone", () => {
    const f = fixture({ first: true, inProcess: true });
    const other = path.join(f.root, "other");
    mkdirSync(path.join(other, "docs/plans"), { recursive: true });
    const doc = (file: string, fields: unknown) => writeFileSync(path.join(other, file), "---\n" + stringify(fields) + "---\n");
    doc("PROJECT.md", { ...f.project, name: "Other", slug: "other", current_action: "one" });
    doc("docs/plans/old-plan.md", { ...f.oldPlan, project: "other", current_action: "one",
      actions: ["one", "two", "unranked"].map(id => action(id, "open")) });
    const keys = ["other/one", "other/two"];
    withDatabase(f.workspace, db => {
      const project = upsertProject(db, { name: "Other", mission: "Other work", goal: "Keep order", status: "active",
        currentMilestone: "Old milestone", nextAction: "Keep going", workClassification: "agent" });
      upsertProjectMetadata(db, { projectId: project.id, repoPath: other });
      arrangeActionOrder(db, { currentKeys: keys, order: keys, requestId: "initial-order", apply: true });
    });
    const settle = commands.runAgentAskSettleCommand;
    vi.spyOn(commands, "runAgentAskSettleCommand").mockImplementation(options => settle({
      ...options, hooks: { beforeOperationalProjection: () => withDatabase(f.workspace, db => {
        arrangeActionOrder(db, { currentKeys: keys, order: [...keys].reverse(), requestId: "reverse-order", apply: true });
      }) }
    }));
    const result = f.run();
    expect(result.reason, result.message).toBe("SETTLED_LOCAL");
    withDatabase(f.workspace, db => {
      expect([...loadActionOrder(db).positions.keys()]).toEqual([...f.input.envelope.queueSegment, "other/two", "other/one"]);
      expect(buildAgentQueue(db).ordered.filter(entry => entry.orderStatus === "unpositioned").map(entry => entry.orderKey))
        .toEqual(["other/unranked"]);
    });
  });

  it("rejects first activation with an unpinned Ask, push publication, or a START card", () => {
    const f = fixture({ first: true });
    const d = JSON.parse(readFileSync(f.descriptor, "utf8"));
    const script = planAmendmentLauncher(d.id);
    delete d.planActivation.publication.mode;
    expect(() => validateOperatorScriptContract(d, d.id, script)).toThrow();
    d.planActivation.publication.mode = "local-review";
    d.planActivation.ask.inline += " ";
    expect(() => validateOperatorScriptContract(d, d.id, script)).toThrow(/inline Ask/);
    const start = fixture({ first: true, startRunCard: true });
    const combined = JSON.parse(readFileSync(start.descriptor, "utf8"));
    expect(() => validateOperatorScriptContract(combined, combined.id, startRunLauncher(combined.id))).toThrow(/standalone/);
  });

  it("refuses a new predecessor and an advanced reviewed base", () => {
    const f = fixture({ first: true });
    f.writeDoc("PROJECT.md", f.project);
    f.writeDoc("docs/plans/old-plan.md", f.oldPlan);
    f.commit();
    f.noMutation("TARGET_STATE_DRIFT");
    f.writeDoc("PROJECT.md", { ...f.project, active_plan: undefined, current_action: undefined });
    f.commit();
    f.noMutation("BASE_NOT_SYNCHRONIZED");
  }, 120_000);

  it("activates exactly the pinned images, places the segment at the top, publishes and replays once", () => {
    const f = fixture();
    const base = f.git("rev-parse", "HEAD");
    const result = f.run();
    expect(result.reason, result.message).toBe("SETTLED_AND_PUBLISHED");
    const fields = (file: string) => documentState(readFileSync(path.join(f.repo, file), "utf8")).fields;
    expect(fields("PROJECT.md")).toMatchObject({ active_plan: "new-plan", current_action: "next-one", milestone: "New milestone: unattended" });
    expect(fields("docs/plans/new-plan.md")).toMatchObject({ status: "active", current_action: "next-one", recommended_model: "standard", recommended_reasoning_effort: "medium", actions: f.newPlan.actions });
    expect(fields("docs/plans/old-plan.md")).toMatchObject({ status: "draft", actions: f.oldPlan.actions });
    expect(fields("docs/plans/old-plan.md")).not.toHaveProperty("current_action");
    expect(withDatabase(f.workspace, db => [...loadActionOrder(db).positions.keys()])).toEqual(["demo/next-one", "demo/later-one"]);
    const changed = f.git("diff", "--no-renames", "--name-only", base, "HEAD").split("\n").sort();
    expect(changed).toEqual([".arcadia/asks/agent-ask-activate-new.yaml", ".arcadia/asks/archive/agent-ask-activate-new.yaml", "MISSION_LOG.md", "PROJECT.md", "docs/plans/new-plan.md", "docs/plans/old-plan.md"]);
    expect(f.git("rev-parse", "HEAD")).toBe(f.git("rev-parse", "origin/main"));
    const head = f.git("rev-parse", "HEAD");
    const replay = f.run();
    expect(replay.reason, replay.message).toBe("REPLAY_PUBLISHED");
    expect(replay.settlement).toEqual(result.settlement);
    expect(f.count()).toBe(1);
    expect(f.git("rev-parse", "HEAD")).toBe(head);
  });
  it.each([
    ["Project pointer", (f: ReturnType<typeof fixture>) => f.writeDoc("PROJECT.md", { ...f.project, current_action: "other-action" })],
    ["previous Plan status", (f: ReturnType<typeof fixture>) => f.writeDoc("docs/plans/old-plan.md", { ...f.oldPlan, current_action: "other-action" })],
    ["activated Plan status", (f: ReturnType<typeof fixture>) => f.writeDoc("docs/plans/new-plan.md", { ...f.newPlan, status: "active" })],
    ["first Action", (f: ReturnType<typeof fixture>) => f.writeDoc("docs/plans/new-plan.md", { ...f.newPlan, actions: f.newPlan.actions.map(a => a.id === "next-one" ? { ...a, status: "in_progress" } : a) })]
  ])("refuses %s drift before settlement", (_label, drift) => {
    const f = fixture(); drift(f); f.commit(); f.noMutation("TARGET_STATE_DRIFT");
  });
  it("activates after a finished previous Plan, which keeps status complete (Issue #2454)", () => {
    const f = fixture({ previousFinished: true });
    const d = JSON.parse(readFileSync(f.descriptor, "utf8"));
    const script = planAmendmentLauncher(d.id);
    for (const mutate of [
      (i: PlanActivationInput) => { i.envelope.previousPlanAfter.status = "draft"; },
      (i: PlanActivationInput) => { i.envelope.previousPlanBefore.status = "active"; }
    ]) {
      const changed = structuredClone(d); mutate(changed.planActivation);
      expect(() => validateOperatorScriptContract(changed, d.id, script)).toThrow();
    }
    const result = f.run();
    expect(result.reason, result.message).toBe("SETTLED_AND_PUBLISHED");
    const fields = (file: string) => documentState(readFileSync(path.join(f.repo, file), "utf8")).fields;
    expect(fields("PROJECT.md")).toMatchObject({ active_plan: "new-plan", current_action: "next-one", milestone: "New milestone: unattended" });
    expect(fields("docs/plans/new-plan.md")).toMatchObject({ status: "active", current_action: "next-one" });
    expect(fields("docs/plans/old-plan.md")).toMatchObject({ status: "complete", actions: f.oldPlan.actions });
    expect(fields("docs/plans/old-plan.md")).not.toHaveProperty("current_action");
    expect(f.git("rev-parse", "HEAD")).toBe(f.git("rev-parse", "origin/main"));
  });
  it("replays a settled START-card activation after one of its Actions is done, without a queue refusal (#2478)", () => {
    const f = fixture({ startRunCard: true });
    expect(f.run().reason).toBe("SETTLED_AND_PUBLISHED");
    // The live non-done queue is now ["demo/next-one"], shorter than the pinned segment: the replay must still settle.
    // Mark later-one done in the settled Plan itself, keeping the activation's own after-images.
    const settled = documentState(readFileSync(path.join(f.repo, "docs/plans/new-plan.md"), "utf8")).fields as { actions: { id: string; status: string }[] };
    f.writeDoc("docs/plans/new-plan.md", { ...settled, actions: settled.actions.map(a => a.id === "later-one" ? { ...a, status: "done" } : a) });
    f.commit();
    const replay = f.run();
    expect(replay.reason, replay.message).toBe("REPLAY_PUBLISHED");
    expect(f.count()).toBe(1);
  });
  it("refuses an unsettled START-card activation whose queueSegment differs from the live non-done Actions (#2478)", () => {
    const f = fixture({ startRunCard: true });
    f.writeDoc("docs/plans/new-plan.md", { ...f.newPlan, actions: f.newPlan.actions.map(a => a.id === "later-one" ? { ...a, status: "done" } : a) });
    f.commit();
    const result = f.noMutation("INVALID_START_RUN");
    expect(result.message).toContain(JSON.stringify(["demo/next-one"]));
  });
  it("control: an unchanged unsettled START-card activation settles and publishes (#2478)", () => {
    const f = fixture({ startRunCard: true });
    expect(f.run().reason).toBe("SETTLED_AND_PUBLISHED");
  });
  it("refuses a different Ask: one that also amends Actions", () => {
    const f = fixture();
    const file = path.join(f.repo, f.input.ask.path);
    const ask = { agent_ask: "v1", request_id: "activate-new", project: "demo", intent: "plan", target_ref: "plan/new-plan", requested_authority: "apply_if_approved", desired_result: "Activate and rewrite", actions: [{ target_ref: "action/next-one", desired_result: "Do something else", acceptance: ["Something else is proven."], dependencies: [], references: [] }] };
    writeFileSync(file, stringify(ask));
    f.input.ask.sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
    f.saveDescriptor(); f.commit(); f.noMutation("ANOTHER_PROPOSAL");
  });
  it("refuses changed Ask bytes", () => {
    const f = fixture(); const file = path.join(f.repo, f.input.ask.path); writeFileSync(file, readFileSync(file, "utf8") + "\n"); f.commit(); f.noMutation("CHANGED_ASK");
  });
  it.each([true, false])("refuses while a Session for the Project is running (first=%s)", (first) => {
    const f = fixture({ first });
    withDatabase(f.workspace, db => {
      db.pragma("foreign_keys = OFF");
      const at = "2026-10-17T12:00:00.000Z";
      db.prepare(`INSERT INTO agent_sessions (
        id, project_id, project_slug, repository_path, plan_path, plan_slug, action_id,
        work_item_id, packet_id, packet_path, packet_sha256, authorizing_decisions_json,
        execution_profile_json, provider_profile, provider, model, effort,
        provider_mapping_id, provider_binding_id, base_revision, branch, worktree_path,
        provider_session_id, display_name, terminal_transport, tmux_session_name, status,
        prepared_at, started_at, ended_at, exit_status, created_at, updated_at
      ) VALUES (
        'session-live', @project, 'demo', @repo, 'docs/plans/old-plan.md', 'old-plan', 'old-first',
        'work-live', 'packet-live', 'prompt.md', 'sha', '[]', NULL, 'test', 'claude-code-cli',
        'sonnet', 'high', NULL, NULL, 'base', 'claude/live', @repo, 'provider-live',
        'Live session', 'tmux', 'tmux-live', 'running', @at, @at, NULL, NULL, @at, @at
      )`).run({ project: f.projectId, repo: f.repo, at });
    });
    const result = f.noMutation("SETTLEMENT_REFUSED");
    expect(result.message).toContain("Reconcile the Project's existing Session or Run");
  });
  it("refuses an inconsistent envelope at the library contract", () => {
    const f = fixture();
    const d = JSON.parse(readFileSync(f.descriptor, "utf8"));
    const script = planAmendmentLauncher(d.id);
    expect(validateOperatorScriptContract(d, d.id, script).planActivation).toEqual(f.input);
    for (const mutate of [
      (i: PlanActivationInput) => { i.envelope.planAfter.recommended_model = "opus"; },
      (i: PlanActivationInput) => { (i.settlement as Record<string, unknown>).placement = "after"; },
      (i: PlanActivationInput) => { i.envelope.previousPlanAfter.current_action = "old-first"; },
      (i: PlanActivationInput) => { i.envelope.queueSegment = ["demo/later-one"]; }
    ]) {
      const changed = structuredClone(d); mutate(changed.planActivation);
      expect(() => validateOperatorScriptContract(changed, d.id, script)).toThrow();
    }
    expect(() => validateOperatorScriptContract({ ...d, planAmendment: {} }, d.id, script)).toThrow();
    expect(() => validateOperatorScriptContract({ ...d, repeatable: true }, d.id, script)).toThrow("one-shot");
    expect(() => validateOperatorScriptContract(d, d.id, script + "echo bespoke\n")).toThrow("shared runner launcher");
  });
});
