/**
 * Dry run of the simplified loop: what would the next ticks do?
 *
 * Copies the loop state into a scratch folder, runs real ticks there with a
 * simulated launcher (no process, no worktree, no spend) and reports each
 * pick, its persona and brief, every skip reason and every card raised. The
 * real state folder is only read, never written, and the scratch copy is
 * removed afterwards.
 *
 * The rails are reported as they really stand (flag, config, kill switch,
 * spend guard), then set aside inside the scratch copy so the picks are
 * visible even while the loop is off. Nothing here can start a worker; the
 * real spend reading runs the same read-only sign-in probes every launcher
 * runs. A task that is really running stays running in the simulation, even
 * one that has really finished; a real tick would record it at its next poll.
 */
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultSpendCheck, LOOP_FLAG_ENV, loopGate, type CapResult, type GateState, type SpendCheck } from "./rails.js";
import { LoopStore } from "./store.js";
import { runTick, type MergeCheck } from "./tick.js";
import type { DecisionCard, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "./types.js";

export type SimulatedOutcome = "done" | "failed" | "needs-you";

export interface DryRunOptions {
  stateDir: string;
  ticks?: number;
  /** Minutes of simulated clock between ticks. */
  tickMinutes?: number;
  /** What every simulated worker reports at the next tick. */
  outcome?: SimulatedOutcome;
  provider?: string;
  model?: string;
  spendCheck?: SpendCheck;
  /**
   * Read-only check of a copied task's pending pull requests, as a real tick
   * runs it. Without one, copied pending merges stay pending.
   */
  mergeCheck?: MergeCheck;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface DryRunStart {
  tick: number;
  at: string;
  project: string;
  plan: string;
  taskId: string;
  task: string;
  persona: string;
  acceptance: string[];
  brief: string;
}

export interface DryRunTick {
  tick: number;
  at: string;
  projects: { project: string; polled: string[]; started: string | null; skipped: string | null }[];
  batchHeadline: string | null;
}

export interface DryRunReport {
  /** The rails as they stand now, in the real state folder. */
  realGate: GateState;
  realSpend: CapResult & { provider: string };
  /** True when the switches and spend guard would let a real tick start work; caps and ready tasks are in the ticks. */
  switchesAllowStarts: boolean;
  /** Tasks really running now, copied as still running. */
  inFlight: { project: string; taskId: string; task: string; persona: string }[];
  simulated: { ticks: number; tickMinutes: number; outcome: SimulatedOutcome };
  starts: DryRunStart[];
  ticks: DryRunTick[];
  /** Cards the simulation raised; cards already in the real state are left out. */
  cards: Pick<DecisionCard, "id" | "project" | "kind" | "title" | "body" | "recommended">[];
}

class SimulatedLauncher implements WorkerLauncher {
  readonly name = "dry-run";
  readonly started: WorkerStartRequest[] = [];
  constructor(private readonly outcome: SimulatedOutcome) {}

  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    return { id: `dry-${this.started.length}` };
  }

  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    // A real worker copied from the state is still running as far as the simulation knows.
    if (!handle.id.startsWith("dry-")) return null;
    const request = this.started[Number(handle.id.slice(4)) - 1];
    const title = request?.task.title ?? handle.id;
    if (this.outcome === "failed") return { kind: "failed", summary: `(dry run) simulated failure of "${title}".`, retryable: true };
    if (this.outcome === "needs-you") {
      return {
        kind: "needs-you",
        summary: "(dry run) simulated question.",
        question: `(dry run) Which way for "${title}"?`,
        questionKey: `dry-run:${request?.task.id ?? handle.id}`,
        options: [
          { id: "a", label: "Option A", consequence: "Simulated." },
          { id: "b", label: "Option B", consequence: "Simulated." }
        ],
        recommended: "a"
      };
    }
    return { kind: "done", summary: `(dry run) simulated completion of "${title}".` };
  }

  /** Only the simulation's own workers can be stopped; a real one stays running past its deadline here. */
  async stop(handle: WorkerHandle): Promise<boolean> {
    return handle.id.startsWith("dry-");
  }
}

export async function dryRunLoop(options: DryRunOptions): Promise<DryRunReport> {
  const env = options.env ?? process.env;
  const provider = options.provider ?? "claude";
  const ticks = options.ticks ?? 8;
  const tickMinutes = options.tickMinutes ?? 30;
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > 200) throw new Error("ticks must be a whole number from 1 to 200.");
  if (!Number.isFinite(tickMinutes) || tickMinutes <= 0) throw new Error("tickMinutes must be a positive number.");
  const outcome = options.outcome ?? "done";
  const spendCheck = options.spendCheck ?? defaultSpendCheck;

  const realGate = loopGate(new LoopStore(options.stateDir), env);
  const realSpend = { ...spendCheck(provider, options.model), provider };

  const scratch = mkdtempSync(path.join(tmpdir(), "arcadia-loop-dry-run-"));
  try {
    for (const name of ["projects", "cards.json"]) {
      const from = path.join(options.stateDir, name);
      // Dereference a symlinked top-level folder so it is copied, not shared; writes inside replace files by rename, never through a link.
      if (existsSync(from)) cpSync(from, path.join(scratch, name), { recursive: true, dereference: true });
    }
    // Inside the copy only: flag on, config enabled, no kill switch, no lock, no runs.
    const store = new LoopStore(scratch);
    const existingCards = new Set(store.readCards().cards.map((card) => card.id));
    store.writeConfig({ ...new LoopStore(options.stateDir).readConfig(), enabled: true });
    writeFileSync(path.join(scratch, ".dry-run"), "Scratch copy for arcadia loop dry-run; safe to delete.\n");
    const launcher = new SimulatedLauncher(outcome);
    let clock = options.now ?? new Date();
    const report: DryRunReport = {
      realGate,
      realSpend,
      switchesAllowStarts: realGate.state === "on" && realSpend.ok,
      inFlight: [],
      simulated: { ticks, tickMinutes, outcome },
      starts: [],
      ticks: [],
      cards: []
    };

    for (const slug of store.listProjectSlugs()) {
      for (const task of store.requireProject(slug).tasks.filter((item) => item.status === "running")) {
        report.inFlight.push({ project: slug, taskId: task.id, task: task.title, persona: task.persona });
      }
    }

    for (let index = 1; index <= ticks; index += 1) {
      const at = clock;
      const before = launcher.started.length;
      const tick = await runTick({
        store,
        launcher,
        provider,
        model: options.model,
        spendCheck: () => ({ ok: true }),
        mergeCheck: options.mergeCheck,
        env: { [LOOP_FLAG_ENV]: "1" },
        now: () => at
      });
      for (const request of launcher.started.slice(before)) {
        report.starts.push({
          tick: index,
          at: at.toISOString(),
          project: request.project.slug,
          plan: request.plan.title,
          taskId: request.task.id,
          task: request.task.title,
          persona: request.task.persona,
          acceptance: request.task.acceptance,
          brief: request.brief
        });
      }
      report.ticks.push({
        tick: index,
        at: at.toISOString(),
        projects: tick.projects.map((p) => ({
          project: p.project,
          polled: p.polled.map((item) => `${item.taskId}: ${item.outcome}`),
          started: p.started ? `${p.started.taskId} (${p.started.persona})` : null,
          skipped: p.skipped
        })),
        batchHeadline: tick.batch?.headline ?? null
      });
      clock = new Date(at.getTime() + tickMinutes * 60_000);
    }
    report.cards = store.readCards().cards.filter((card) => !existingCards.has(card.id)).map((card) => ({
      id: card.id, project: card.project, kind: card.kind, title: card.title, body: card.body, recommended: card.recommended
    }));
    return report;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
