/**
 * Shared Arcadia releases belong to the loop on the host. The board supplies
 * evidence and selects fixed operations. No text from a worker is executed.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assertRehearsalFreezeAllows } from "../production/freezeWindow.js";
import { resolveWorkspace } from "../workspace/resolve.js";
import { readBoard, type BoardDeploy } from "./board.js";
import { hostReleaseVerified, releaseDetails, releaseOptions } from "./deploymentApproval.js";
import { raiseCard } from "./cards.js";
import { appOnlyShip, DEPLOY_GROUP, stepDeploys } from "./deployStep.js";
import { isHostDeployTask } from "./model.js";
import type { LoopStore } from "./store.js";
import type { SyncResult } from "./syncMain.js";
import type { DeploymentApproval, LoopProject, LoopTask, TaskAttempt, WorkerOutcome } from "./types.js";

type Release = NonNullable<TaskAttempt["hostDeploy"]>;
export interface DeployHost {
  workspace(): string;
  check(workspace: string): void;
  run(cwd: string, workspace: string, command: string, args: string[]): Promise<string>;
}

export interface DeployApp {
  owns(path: string): boolean;
  running: string | null;
  pending(): string | null;
  restart(revision: string, attemptId: string): string | null;
}

/** Manual Update and the PR sweep serialize with release preparation only.
 * Once prepared, the running attempt pins the checkout across restarts. */
export async function syncOutsideRelease(store: LoopStore, slug: string, sync: () => Promise<SyncResult>): Promise<SyncResult | null> {
  const unlock = store.acquireCheckoutLock();
  if (!unlock) return null;
  try {
    if (store.readProject(slug)?.tasks.some((task) => task.status === "running" && task.attempts.at(-1)?.hostDeploy)) {
      return null;
    }
    return await sync();
  } finally {
    unlock();
  }
}

export const deployHost: DeployHost = {
  workspace() {
    const resolved = resolveWorkspace();
    if (!resolved.workspacePath || resolved.source === "local marker") throw new Error("No configured host workspace.");
    return resolved.workspacePath;
  },
  check(workspace) {
    const freeze = assertRehearsalFreezeAllows("services.restart", { workspace });
    if (freeze.state !== "inactive" || freeze.decision !== "allowed") throw new Error("Managed production must be confirmed inactive.");
  },
  async run(cwd, workspace, command, args) {
    // pnpm runs src/loop, the installed CLI runs dist/src/loop.
    const root = new URL(import.meta.url.endsWith("/dist/src/loop/hostDeploy.js") ? "../../../" : "../../", import.meta.url);
    if (realpathSync(cwd) !== realpathSync(fileURLToPath(root))) {
      throw new Error("The registered checkout is not this loop's own Arcadia checkout.");
    }
    const env: NodeJS.ProcessEnv = { ...process.env, ARCADIA_WORKSPACE: workspace, GIT_TERMINAL_PROMPT: "0" };
    delete env.ARCADIA_FREEZE_OVERRIDE;
    delete env.ARCADIA_RESTART_SCRIPT;
    try {
      const { stdout } = await promisify(execFile)(command, args, { cwd, env, timeout: 15 * 60_000, maxBuffer: 16 * 1024 * 1024 });
      return stdout.trim();
    } catch (error) {
      if (command === "git" && args[0] === "merge-base" && (error as { code?: number }).code === 1) {
        throw new Error(args[2] === "HEAD" ? "Local main has diverged from the approved release." : `Merged main does not include ${args[2]}.`, { cause: error });
      }
      throw new Error(`${command} ${args.join(" ")} failed (${(error as NodeJS.ErrnoException).code ?? "interrupted"}).`, { cause: error });
    }
  }
};

export function sharedRelease(store: LoopStore, project: LoopProject, task: LoopTask, env = process.env) {
  if (!isHostDeployTask(project, task, env)) return null;
  const step = readBoard(store.stateDir)?.steps.find((item) => item.project === project.slug && item.code === task.boardCode && item.taskId === task.id);
  if (!step || step.group !== DEPLOY_GROUP || step.revisions?.length) return null;
  const changes = stepDeploys(step);
  if (!changes.length || changes.some(({ ship }) => !ship.trim())) throw new Error("Deployment instructions are missing.");
  // Recognize whole instructions only. A deploy note is untrusted prose,
  // never a command line to execute or a reason to ignore an extra step.
  const target = (part: string) => {
    const op = part.replace(/\s+(?:on|in) (?:the )?(?:local |shared )?(?:Arcadia host|host|main checkout)$/i, "");
    if (/^(?:pnpm )?arcadia go-broker (?:install|ensure)$|^(?:[\w./-]+\/)?reinstall-go-broker\.sh$/i.test(op)) return "broker";
    if (/^(?:ARCADIA_WORKSPACE=\S+ )?(?:\.\/)?scripts\/services\.sh restart$/i.test(op)) return "services";
    if (/^(?:[\w./-]+\/)?recover-arcadia-host-services\.sh$/i.test(op)) return "both";
    if (/^(?:pnpm --filter arcadia-web build|restart (?:the )?(?:operator|Arcadia) app|(?:POST )?\/api\/v1\/app\/update|(?:ARCADIA_\w+=1 )*(?:pnpm )?arcadia loop serve)$/i.test(op)) return "app";
    return "unknown";
  };
  // A note that only rebuilds or restarts the operator app, in any wording, is the app's own update.
  const shipTargets = (ship: string) => appOnlyShip(ship, env) ? ["app"] : ship.split(/\s*(?:&&|;|,? then | and )\s*/i).map((part) => target(part.trim()));
  const byChange = changes.map((change) => ({ change, targets: shipTargets(change.ship) }));
  const targets = new Set(byChange.flatMap((entry) => entry.targets));
  if (targets.has("unknown")) {
    if (targets.size === 1 && !changes.some(({ ship }) => /go-broker|services\.sh|arcadia-web|operator app|loop serve|\/app\/update/i.test(ship))) return null;
    const unsupported = byChange.filter((entry) => entry.targets.includes("unknown")).map(({ change }) => `“${change.title}” (${change.ship})`);
    throw new Error(`The host release can run only the operator app update, the broker install and the services restart. Not those for: ${unsupported.join("; ")}.`.slice(0, 1500));
  }
  return { changes, broker: targets.has("broker") || targets.has("both"), services: targets.has("services") || targets.has("both"), app: targets.has("app") };
}

type Batch = NonNullable<ReturnType<typeof sharedRelease>>;
const releaseTargets = ["broker", "services", "app"] as const;

const broker = ["pnpm", "arcadia", "go-broker", "install"];
const services = ["scripts/services.sh", "restart"];
function commands(batch: Batch, revision: string) {
  return [["git", "merge", "--ff-only", revision], ...(batch.broker ? [broker] : []), ...(batch.services ? [services] : [])];
}

function body(batch: Batch, revision: string, root: string, workspace: string) {
  return [
    `Deploy merged main ${revision} in ${root} with ARCADIA_WORKSPACE=${workspace}?`,
    ...commands(batch, revision).map((cmd) => cmd.join(" ")),
    ...(batch.app ? ["If needed, pnpm install --frozen-lockfile, pnpm --filter arcadia-web build and supervised app restart when idle."] : []),
    ...batch.changes.map((c) => `${c.title} (${c.prs.join(", ")}) — ${c.ship}`)
  ].join("\n");
}

async function checkout(run: Run, revision: string, exact: boolean) {
  if (await run("git", "symbolic-ref", "--short", "HEAD") !== "main" || await run("git", "status", "--porcelain")) {
    throw new Error("Deploy needs a clean main checkout.");
  }
  if (exact && await run("git", "rev-parse", "HEAD") !== revision) throw new Error("Main moved during deployment.");
  if (!exact) await run("git", "merge-base", "--is-ancestor", "HEAD", revision);
}

type Run = (command: string, ...args: string[]) => Promise<string>;

async function mergedRevision(run: Run, changes: BoardDeploy[]) {
  if (changes.some((change) => !change.prs.length)) throw new Error("Every change needs a source pull request.");
  const origin = await run("git", "remote", "get-url", "origin");
  const repo = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i.exec(origin)?.[1];
  if (!repo) throw new Error("Cannot verify the Arcadia GitHub origin.");
  await run("git", "fetch", "--quiet", "origin", "refs/heads/main:refs/remotes/origin/main");
  const revision = await run("git", "rev-parse", "refs/remotes/origin/main");
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("Cannot pin merged main.");
  await checkout(run, revision, false);
  const checks: DeploymentApproval["checks"] = [];
  for (const url of new Set(changes.flatMap((change) => change.prs))) {
    const pr = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/.exec(url);
    if (!pr || pr[1].toLowerCase() !== repo.toLowerCase()) throw new Error("A pull request does not belong to the host repository.");
    const baseFields = "state,baseRefName,mergeCommit";
    const result = JSON.parse(await run("gh", "pr", "view", url, "--json", `${baseFields},headRefOid,statusCheckRollup`)
      .catch(() => run("gh", "pr", "view", url, "--json", baseFields)));
    if (result.state !== "MERGED" || result.baseRefName !== "main" || !/^[0-9a-f]{40}$/.test(result.mergeCommit?.oid)) {
      throw new Error(`${url} has not merged into main.`);
    }
    await run("git", "merge-base", "--is-ancestor", result.mergeCommit.oid, revision);
    checks.push({
      title: `PR #${pr[2]} is included in the pinned release`,
      status: "passed",
      evidence: result.mergeCommit.oid
    });
    const head = typeof result.headRefOid === "string" && /^[0-9a-f]{40}$/.test(result.headRefOid) ? result.headRefOid : null;
    if (head && Array.isArray(result.statusCheckRollup)) {
      for (const check of result.statusCheckRollup.slice(0, 80)) {
        const name = check?.name ?? check?.context;
        if (typeof name !== "string" || !name.trim()) continue;
        const verdict = check.conclusion || check.state;
        const status = verdict === "SUCCESS" ? "passed" : ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(verdict)
          ? "failed" : ["QUEUED", "IN_PROGRESS", "PENDING", "EXPECTED"].includes(check.status ?? verdict) ? "pending" : "unknown";
        checks.push({ title: `PR #${pr[2]} · ${name}`, status, evidence: `GitHub check on PR head ${head}` });
      }
    }
  }
  return { revision, checks };
}

export async function prepareRelease(store: LoopStore, project: LoopProject, task: LoopTask, attempt: string, batch: Batch, host: DeployHost, at: Date): Promise<Release> {
  if (project.tasks.some((item) => item.status === "running" && item.attempts.at(-1)?.hostDeploy)) throw new Error("A host release is already running.");
  const workspace = host.workspace();
  const { revision, checks } = await mergedRevision((cmd, ...args) => host.run(project.repoPath, workspace, cmd, args), batch.changes);
  const deployment = releaseDetails(store, project, task, attempt, batch.changes);
  deployment.checks.unshift(...checks);
  const { card } = store.updateCards((file) => raiseCard(file, {
    project: project.slug, taskId: task.id, kind: "needs-you", questionKey: `host-deploy:${attempt}`,
    title: `Deploy ${batch.changes.length} merged ${batch.changes.length === 1 ? "change" : "changes"} on the Arcadia host?`,
    body: body(batch, revision, project.repoPath, workspace),
    links: [...new Set(batch.changes.flatMap((change) => change.prs))],
    options: releaseOptions({ id: "allow", label: "Allow once", consequence: "Run the listed commands once on the shared host." }),
    recommended: "defer",
    deployment
  }, at));
  return {
    cardId: card.id, revision, workspace, phase: "waiting", output: [],
    verification: { required: releaseTargets.filter((target) => batch[target]), passed: [] }
  };
}

/** Called under the tick lock. Consume the grant durably before touching main.
 * A crash may leave a partial release, but never replays a spent Allow. */
export async function pollRelease(store: LoopStore, project: LoopProject, task: LoopTask, attempt: TaskAttempt, host: DeployHost, app: DeployApp | null | undefined, at: Date, env?: NodeJS.ProcessEnv): Promise<WorkerOutcome | null> {
  const release = attempt.hostDeploy!;
  const { revision, workspace, output } = release;
  let verification = release.verification;
  const save = (phase: Release["phase"]) => store.updateProject(project.slug, (fresh) => {
    const current = fresh.tasks.find((item) => item.id === task.id)?.attempts.at(-1);
    if (current?.id !== attempt.id || current.endedAt) throw new Error("The deployment was cancelled.");
    current.hostDeploy = { ...release, phase, verification, ...(phase === "checking-app" ? { checkingSince: new Date().toISOString() } : {}) };
  }, at);
  try {
    const card = store.readCards().cards.find((item) => item.id === release.cardId);
    if (!card || card.taskId !== task.id || card.project !== project.slug || card.questionKey !== `host-deploy:${attempt.id}`) throw new Error("Missing deployment card.");
    const deadline = project.settings.maxRunMinutes * 60_000;
    const answered = card.answer ? Date.parse(card.answer.answeredAt) : at.getTime();
    if (release.phase === "waiting" && (answered - Date.parse(attempt.startedAt) >= deadline || at.getTime() - answered >= deadline)) {
      if (!card.answer) store.updateCards((file) => {
        const open = file.cards.find((entry) => entry.id === card.id);
        if (open && !open.answer) open.answer = { optionId: "deny", by: "arcadia", answeredAt: at.toISOString(), note: "This release expired." };
      });
      throw new Error("Deployment timed out. Check the receipts before launching again.");
    }
    if (!card.answer) return null;
    if (card.answer.by === "operator" && card.answer.optionId === "defer") {
      throw new Error("Deployment deferred by the operator. A new launch needs a fresh approval.");
    }
    if (card.answer.by !== "operator" || card.answer.optionId !== "allow") throw new Error("Deployment was not allowed.");
    const batch = sharedRelease(store, project, task, env);
    if (!batch || host.workspace() !== workspace || body(batch, revision, project.repoPath, workspace) !== card.body) throw new Error("Deployment changed. Launch again for a fresh Allow.");
    verification ??= { required: releaseTargets.filter((target) => batch[target]), passed: [] };
    if (store.isKilled()) throw new Error("The loop's OFF switch is set.");
    if (release.phase === "executing") throw new Error("Interrupted during deployment. Check the host before retrying.");
    // The approval deadline no longer applies once the host has changed.
    // Bound missing supervision separately, allowing the full install and
    // build timeouts plus an idle window. Keep all completed receipts.
    if (release.phase === "checking-app" && app?.running !== revision &&
        at.getTime() - Date.parse(release.checkingSince ?? attempt.startedAt) >= Math.max(deadline, 30 * 60_000)) {
      throw new Error("App verification timed out after host changes. Check the running revision before approving any further deployment.");
    }
    if (batch.app && app === null) throw new Error("This host needs ARCADIA_APP_SELF_RESTART=1 for an operator app release.");
    if (batch.app && !app) return null; // The app's own poll owns its supervised restart.
    if (batch.app && !app?.owns(project.repoPath)) throw new Error("This app does not supervise the registered checkout.");
    if (batch.app && app?.pending()) {
      if (app.pending() !== revision) throw new Error("A different app revision is already queued. Launch again after that update.");
      const problem = app.restart(revision, attempt.id);
      if (problem) throw new Error(problem);
      return null;
    }
    const run: Run = (cmd, ...args) => host.run(project.repoPath, workspace, cmd, args);
    if (release.phase === "waiting") {
      await checkout(run, revision, false);
      save("executing");
      for (const command of commands(batch, revision)) {
        if (store.isKilled()) throw new Error("The loop's OFF switch is set.");
        host.check(workspace);
        const result = await run(command[0], ...command.slice(1));
        const line = command === broker ? `Installed protected broker revision ${revision}.`
          : command === services ? "Arcadia services are ready" : null;
        const receipt = line ? result.split("\n").find((text) => text.startsWith(line)) : result.split("\n").at(-1);
        if (line && !receipt) throw new Error(`No success receipt for ${command.join(" ")}.`);
        output.push(`${command.join(" ")} — ${receipt || "OK"}`);
        // The installer emits its disposable probe after post-install checks.
        // The restart wrapper emits the health line after its ready probes.
        // An install or restart receipt alone only proves the command ran.
        const probe = command === broker ? result.split("\n").find((text) => /^Disposable host probe: \S/.test(text))
          : command === services ? result.split("\n").find((text) => text.startsWith("Arcadia services passed health checks for ")) : undefined;
        if (probe) {
          verification.passed.push(command === broker ? "broker" : "services");
          output.push(probe);
        }
        save("executing");
        await checkout(run, revision, true);
      }
      if (batch.app) save("checking-app");
    }
    if (batch.app && app) {
      await checkout(run, revision, true);
      if (app.running !== revision) {
        host.check(workspace);
        const problem = app.restart(revision, attempt.id);
        if (problem) throw new Error(problem);
        return null;
      }
      if (!verification.passed.includes("app")) {
        verification.passed.push("app");
        output.push(`Operator app running ${revision}.`);
        save("checking-app");
      }
    }
    const verified = hostReleaseVerified(verification);
    const summary = verified
      ? [`Deployed and verified merged main ${revision}.`, ...output, ...batch.changes.map((change) => `Live: ${change.title}`)]
      : [`Ran deployment commands for merged main ${revision}.`, ...output, "The live release could not be fully verified."];
    return { kind: "done", summary: summary.join("\n"), links: [] };
  } catch (error) {
    return { kind: "failed", cause: "blocked", retryable: false, summary: [`Deployment of ${revision} incomplete. ${(error as Error).message}`, ...output].join("\n") };
  }
}
