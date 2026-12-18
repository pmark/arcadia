import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard, writeBoard } from "../src/loop/board.js";
import { answersForTask } from "../src/loop/cards.js";
import { addDeployStep } from "../src/loop/deployStep.js";
import { syncOutsideRelease, type DeployHost } from "../src/loop/hostDeploy.js";
import { launchTaskLocked } from "../src/loop/tick.js";

const revision = "a".repeat(40);
const install = "pnpm arcadia go-broker install";
const restart = "scripts/services.sh restart";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup(ships = [install, restart, install, restart, "pnpm --filter arcadia-web build and restart the operator app"]) {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-host-release-"));
  roots.push(dir);
  const api = new LoopApi(dir, { ARCADIA_WORKER_ASKS: "0" });
  api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: dir });
  const project = api.store.requireProject("arcadia");
  const plan = api.addPlan("arcadia", { title: "Release", outcome: "Ship changes" });
  for (const [i, ship] of ships.entries()) {
    const task = api.addTask("arcadia", { planId: plan.id, title: `Change ${i + 1}`, acceptance: ["Live"] });
    addDeployStep(dir, project, task, ship, [`https://github.com/example/arcadia/pull/${i + 1}`], new Date());
  }
  const code = readBoard(dir)!.steps[0].code;
  const writes: string[] = [];
  const reads: string[] = [];
  const settings = { merged: true, frozen: false, dirty: false, installed: true, probe: true };
  const deployHost: DeployHost = {
    workspace: () => dir,
    check: () => { if (settings.frozen) throw new Error("production_active_freeze"); },
    async run(cwd, workspace, cmd, args) {
      expect([cwd, workspace]).toEqual([dir, dir]);
      const command = [cmd, ...args].join(" ");
      if (command === install || command === restart || command.startsWith("git merge ")) {
        writes.push(command);
        if (command === install) return settings.installed ? [
          `Installed protected broker revision ${revision}.`, ...(settings.probe ? ["Disposable host probe: worker-runtime"] : [])
        ].join("\n") : "skipped";
        if (command === restart) return [
          ...(settings.probe ? ["Arcadia services passed health checks for the host."] : []), "Arcadia services are ready for the host."
        ].join("\n");
        return "Fast-forward";
      }
      reads.push(command);
      if (cmd === "gh") return JSON.stringify({ state: settings.merged ? "MERGED" : "OPEN", baseRefName: "main", mergeCommit: { oid: "b".repeat(40) }, headRefOid: "c".repeat(40),
        statusCheckRollup: [{ name: "Release dry run", status: "COMPLETED", conclusion: "SUCCESS" },
          { name: "Internal review", status: "COMPLETED", conclusion: "SUCCESS" },
          { name: "Hosted review", status: "QUEUED" }] });
      if (args[0] === "remote") return "git@github.com:example/arcadia.git";
      if (args[0] === "status" && settings.dirty) return "M package.json";
      if (args[0] === "symbolic-ref") return "main";
      if (args[0] === "rev-parse") return revision;
      return "";
    }
  };
  const deployApp = { owns: () => true, running: "old", pending: (): string | null => null, restart: vi.fn(() => null) };
  const launcher = { name: "sandbox", start: vi.fn(async () => ({ id: "worker" })), poll: async () => null };
  const deps = { deployHost, deployApp, launcher, provider: "codex", spendCheck: () => ({ ok: true as const }) };
  const launch = () => api.launchBoardStep(code, deps);
  const card = () => api.listCards().find((c) => c.questionKey.startsWith("host-deploy:") && !c.answer)!;
  const answer = (optionId = "allow") => api.answerCard(card().id, { optionId });
  const poll = () => api.pollWorkers(deps);
  const task = () => api.store.requireProject("arcadia").tasks.at(-1)!;
  return { api, dir, launch, card, answer, poll, task, writes, reads, settings, launcher, deployApp, deps };
}

describe("Focus Board shared-host deploys", () => {
  it.each([
    { slug: "arcadia", self: undefined, waits: true },
    { slug: "custom", self: " custom ", waits: true },
    { slug: "other", self: undefined, waits: false },
    { slug: "arcadia", self: "custom", waits: false }
  ])("ticks past only the host project's deploys ($slug, self=$self)", async ({ slug, self, waits }) => {
    const { dir, deps, launcher, writes } = setup([install]);
    const api = new LoopApi(dir, { ARCADIA_LOOP: "1", ARCADIA_SELF_PROJECT: self });
    if (slug !== "arcadia") api.registerProject({ slug, title: slug, repoPath: dir });
    const plan = api.addPlan(slug, { title: "Queue", outcome: "Keep working" });
    const deploy = api.addTask(slug, { planId: plan.id, title: "Deploy", acceptance: ["Live"] });
    api.store.updateProject(slug, (p) => { p.tasks.at(-1)!.boardCode = "DEPLOY-ABC"; });
    const later = api.addTask(slug, { planId: plan.id, title: "Independent work", acceptance: ["Tested"] });
    api.setPlanStatus(slug, plan.id, "approved");
    api.setEnabled(true);

    const expected = waits ? later : deploy;
    const next = api.status().projects.find((p) => p.slug === slug)?.next;
    await api.tick(deps);
    expect(launcher.start).toHaveBeenCalledWith(expect.objectContaining({ task: expect.objectContaining({ id: expected.id }) }));
    expect(next?.taskId).toBe(expected.id);
    expect(api.store.requireProject(slug).tasks.find((t) => t.id === deploy.id)?.attempts).toHaveLength(waits ? 0 : 1);
    expect(writes).toEqual([]);
  });

  it("does not consume a hand launch when automation tries a deploy task", async () => {
    const h = setup();
    const task = h.task();
    h.api.store.updateProject("arcadia", (p) => { p.tasks.at(-1)!.boardCode = "DEPLOY-ABC"; });
    await expect(launchTaskLocked({ ...h.deps, store: h.api.store }, "arcadia", task.id, "loop")).rejects.toThrow("wait for Launch");
    expect(h.task().attempts).toHaveLength(0);
    expect(h.task().status).toBe("ready");
  });

  it("ends missing supervision with the completed command receipts, without replaying them", async () => {
    const h = setup();
    await h.launch();
    h.answer();
    await h.poll();
    h.api.store.updateProject("arcadia", (p) => { p.tasks.at(-1)!.attempts[0].hostDeploy!.checkingSince = "2000-01-01T00:00:00Z"; });
    await h.api.pollWorkers({ ...h.deps, deployApp: undefined });
    expect(h.task().attempts[0].summary).toContain("App verification timed out");
    expect(h.task().attempts[0].summary).toContain("Installed protected broker");
    expect(h.task().status).not.toBe("running");
    expect(h.writes).toHaveLength(3);
  });

  it("ships five merged changes once, across an app restart, even without worker permission cards", async () => {
    const h = setup();
    await h.launch();
    await h.poll();
    expect(h.launcher.start).not.toHaveBeenCalled();
    expect(h.reads.filter((line) => line.startsWith("gh pr view"))).toHaveLength(5);
    expect(h.reads.filter((line) => line.includes("b".repeat(40)))).toHaveLength(5);
    expect(h.writes).toEqual([]);
    for (const line of [revision, install, restart, "pnpm --filter arcadia-web build", "Change 5"]) expect(h.card().body).toContain(line);
    const cardId = h.card().id;
    expect(h.card().options.map((o) => o.label)).toEqual(["Approve", "Reject", "Defer"]);
    expect(h.card().deployment).toMatchObject({
      changes: [{ title: "Change 1" }, { title: "Change 2" }, { title: "Change 3" }, { title: "Change 4" }, { title: "Change 5" }],
      result: { state: "waiting", live: "unknown" }
    });
    expect(h.card().deployment?.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "PR #1 · Release dry run", status: "passed" }),
      expect.objectContaining({ title: "PR #1 · Hosted review", status: "pending" })
    ]));
    const releaseCard = () => h.api.listCards().find((card) => card.id === cardId)!;
    h.answer();
    expect(releaseCard().deployment?.result).toMatchObject({ state: "approved", live: "unknown", verification: "unknown" });
    await h.poll();
    expect(releaseCard().deployment?.result).toMatchObject({ state: "verifying", live: "unknown" });
    expect(h.writes).toEqual([`git merge --ff-only ${revision}`, install, restart]);
    expect(h.task().status).toBe("running");
    expect(h.deployApp.restart).toHaveBeenCalledWith(revision, h.task().attempts[0].id);
    // A slow supervisor can report its running revision after the approval
    // deadline. The install already ran and must never be offered again.
    h.api.store.updateProject("arcadia", (p) => { p.tasks.at(-1)!.attempts[0].startedAt = "2000-01-01T00:00:00Z"; });
    h.deployApp.pending = () => revision;
    await h.poll();
    expect(h.task().status).toBe("running");
    h.deployApp.pending = () => null;
    h.deployApp.running = revision;
    await h.poll();
    await h.poll();
    expect(h.writes).toHaveLength(3);
    expect(h.task().status).toBe("done");
    expect(releaseCard().deployment?.result).toMatchObject({ state: "finished", live: "yes", verification: "passed", source: "host" });
    const summary = h.task().attempts.at(-1)?.summary;
    for (const line of [revision, "Installed protected broker", "Arcadia services are ready", "Operator app running", ...Array.from({ length: 5 }, (_, i) => `Live: Change ${i + 1}`)]) {
      expect(summary).toContain(line);
    }
    expect(answersForTask(h.api.store.readCards(), "arcadia", h.task().id)).toEqual([]);
  });

  it("keeps verification unconfirmed when only deployment receipts are available", async () => {
    const h = setup([install, restart]);
    h.settings.probe = false;
    await h.launch();
    const id = h.card().id;
    h.answer();
    await h.poll();
    expect(h.task().status).toBe("done");
    expect(h.api.listCards().find((card) => card.id === id)?.deployment?.result).toMatchObject({
      state: "finished", live: "unknown", verification: "unknown"
    });
    expect(h.task().attempts[0].summary).not.toContain("Live:");
  });

  it("defers even a card prepared before Menu approval, and needs a fresh grant after relaunch", async () => {
    const h = setup([install]);
    await h.launch();
    const id = h.card().id;
    h.api.store.updateCards((file) => {
      const card = file.cards.find((item) => item.id === id)!;
      delete card.deployment;
      card.options = card.options.filter((option) => option.id !== "defer");
    });
    expect(h.card().options.map((option) => option.id)).toEqual(["allow", "deny", "defer"]);
    h.answer("defer");
    await h.poll();
    expect(h.writes).toEqual([]);
    expect(h.task().openCardId).toBeNull();
    expect(h.api.listCards().find((card) => card.id === id)?.deployment?.result).toMatchObject({ state: "deferred", live: "no" });
    await h.launch();
    expect(h.card().id).not.toBe(id);
    await h.poll();
    expect(h.writes).toEqual([]);
  });

  it("refuses an unmerged source before offering Allow", async () => {
    const h = setup();
    h.settings.merged = false;
    await expect(h.launch()).rejects.toThrow("has not merged");
    expect(h.card()).toBeUndefined();
    expect(h.writes).toEqual([]);
  });

  it("excludes competing pulls during writes and between restart and verification", async () => {
    const h = setup();
    const pull = vi.fn(async () => ({ state: "current" as const, branch: "main", at: revision }));
    const sync = () => syncOutsideRelease(h.api.store, "arcadia", pull);
    const tick = h.api.store.acquireTickLock()!;
    expect((await sync())?.state).toBe("current");
    tick();
    pull.mockClear();
    const unlock = h.api.store.acquireCheckoutLock()!;
    expect(await sync()).toBeNull();
    unlock();
    await h.launch();
    expect(await sync()).toBeNull();
    h.answer();
    await h.poll();
    expect(await sync()).toBeNull();
    expect(pull).not.toHaveBeenCalled();
    h.deployApp.running = revision;
    await h.poll();
    expect((await sync())?.state).toBe("current");
  });

  it("rejects an already queued different revision before touching the host", async () => {
    const h = setup();
    await h.launch();
    h.answer();
    h.deployApp.pending = () => "newer";
    await h.poll();
    expect(h.task().attempts[0].summary).toContain("different app revision");
    expect(h.writes).toEqual([]);
  });

  it.each(["scripts/services.sh restart && pnpm migrate", "pnpm migrate before scripts/services.sh restart"])("cannot certify partial instructions: %s", async (ship) => {
    const h = setup([ship]);
    await expect(h.launch()).rejects.toThrow(`Not those for: “Change 1” (${ship})`);
    expect(h.card()).toBeUndefined();
    expect(h.writes).toEqual([]);
  });

  it("explains a missing supervisor before offering Allow or writing to the host", async () => {
    const h = setup();
    h.deployApp.owns = () => false;
    await expect(h.launch()).rejects.toThrow("Deployment did not start: Launch this app release from the Focus Board");
    expect(h.card()).toBeUndefined();
    expect(h.writes).toEqual([]);
  });

  it.each(["deny", "dirty", "frozen", "changed", "interrupted"])("does not deploy after %s", async (reason) => {
    const h = setup();
    await h.launch();
    h.answer(reason === "deny" ? "deny" : "allow");
    h.settings.dirty = reason === "dirty";
    h.settings.frozen = reason === "frozen";
    if (reason === "changed") {
      const board = readBoard(h.dir)!;
      board.steps[0].deploys![0].ship = restart;
      writeBoard(h.dir, board);
    }
    if (reason === "interrupted") {
      h.api.store.updateProject("arcadia", (p) => { p.tasks.at(-1)!.attempts[0].hostDeploy!.phase = "executing"; });
    }
    await h.poll();
    expect(h.writes).toEqual([]);
    expect(h.task().attempts[0].outcome).toBe("failed");
  });

  it("requires a broker receipt for the approved revision before restarting", async () => {
    const h = setup();
    await h.launch();
    h.answer();
    h.settings.installed = false;
    await h.poll();
    expect(h.task().attempts[0].summary).toContain("No success receipt");
    expect(h.writes).not.toContain(restart);
  });

  it("never applies an earlier Allow on a relaunch", async () => {
    const h = setup([restart]);
    await h.launch();
    const first = h.card();
    h.answer();
    h.settings.frozen = true;
    await h.poll();
    const blocked = h.api.listCards().find((c) => c.id === h.task().openCardId)!;
    const resume = blocked.options.find((option) => ["unblocked", "retry"].includes(option.id))!;
    h.api.answerCard(blocked.id, { optionId: resume.id });
    h.settings.frozen = false;
    await h.launch();
    await h.poll();
    expect(h.card().id).not.toBe(first.id);
    expect(h.writes).toEqual([]);
    h.answer();
    await h.poll();
    expect(h.task().status).toBe("done");
    expect(h.writes).toEqual([`git merge --ff-only ${revision}`, restart]);
  });

  it("reads an operator app note in a worker's own words as the app's update", async () => {
    const h = setup([install, "use the operator app's Update button (pull, build, restart under the supervisor) on the host after merge"]);
    await h.launch();
    expect(h.card().body).toContain("supervised app restart when idle");
    expect(h.launcher.start).not.toHaveBeenCalled();
  });

  it("names the changes a host release can't ship instead of refusing the whole batch blindly", async () => {
    const h = setup([install, "bash scripts/pilot/promote-beta.sh abc"]);
    await expect(h.launch()).rejects.toThrow("“Change 2” (bash scripts/pilot/promote-beta.sh abc)");
    expect(h.writes).toEqual([]);
  });

  it("leaves other targets with their normal worker", async () => {
    const h = setup(["wrangler deploy"]);
    await h.launch();
    expect(h.launcher.start).toHaveBeenCalledOnce();
    expect(h.card()).toBeUndefined();
  });
});
