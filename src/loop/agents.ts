/**
 * Which coding agent a task's worker runs on (the portfolio's "Coding agents"
 * setting, config.json `agents`). The operator turns agents on, and either
 * puts one first (the others take over when it runs out of usage) or has them
 * take turns. Every start asks here: an agent that is out of usage, can't run
 * on this host or is refused by the spend guard is passed over.
 *
 * With nothing saved, workers run where they always did: on
 * ARCADIA_WORKER_HARNESS, else Claude Code.
 */
import { refreshCodexUsage, readClaudeStatusLineTelemetry, type ProviderTelemetry } from "../codingAgents/availability.js";
import { HARNESSES, harnessById, resolveHarness } from "./harness/index.js";
import { cleanChoice, mergeChoice, resolveChoice, type ResolvedChoice } from "./harness/models.js";
import type { SpendCheck } from "./rails.js";
import type { LoopStore } from "./store.js";
import { AGENT_SPLITS, type AgentModelDefaults, type AgentSettings, type AgentSettingsView, type ModelChoice } from "./types.js";

export type AgentChoice = { ok: true; agent: string } | { ok: false; reason: string };

/** The account's own usage reading for an agent, or null when there is none. */
export type ReadUsage = (agent: string, at: Date) => Pick<ProviderTelemetry, "availability" | "rateLimits"> | null;

const USAGE_READ_MINUTES = 10;
const PREFLIGHT_REMEMBER_MS = 60_000;

/** What is saved, without agents this Arcadia doesn't know; the host's default when nothing usable is saved. */
export function agentSettings(store: LoopStore, env: NodeJS.ProcessEnv = process.env): AgentSettings {
  const saved = store.readConfig().agents;
  const models = savedModels(saved?.models);
  const order = (saved?.order ?? []).filter((id) => HARNESSES.some((harness) => harness.id === id));
  if (!saved || order.length === 0) {
    const fallback = resolveHarness(undefined, env);
    return { order: [fallback.requiresOptIn ? "claude" : fallback.id], split: "in-order", ...(models ? { models } : {}) };
  }
  return { order, split: saved.split, ...(models ? { models } : {}) };
}

/** The saved defaults for agents this Arcadia knows, each still one its agent offers; a stale one is left out, never guessed. */
function savedModels(value: AgentSettings["models"]): AgentSettings["models"] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const out: Record<string, AgentModelDefaults> = {};
  for (const harness of HARNESSES) {
    const entry = value[harness.id];
    if (!entry) continue;
    const kept: AgentModelDefaults = {};
    for (const use of ["tasks", "rowan"] as const) {
      try {
        const choice = cleanChoice(entry[use]);
        if (choice && resolveChoice(harness, choice).ok) kept[use] = choice;
      } catch {
        // Not a choice any more: the agent's own default.
      }
    }
    if (kept.tasks || kept.rowan) out[harness.id] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The model and effort a new worker on this agent runs with: the task's own over Settings' default; refused in plain words. */
export function taskChoice(store: LoopStore, agent: string, own: ModelChoice | undefined, env: NodeJS.ProcessEnv = process.env): { ok: true; choice: ResolvedChoice } | { ok: false; reason: string } {
  try {
    const harness = harnessById(agent);
    return resolveChoice(harness, mergeChoice(own, agentSettings(store, env).models?.[harness.id]?.tasks));
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
}

/** The model and effort Rowan runs with on this agent (Settings), null fields for its own default. */
export function rowanChoice(store: LoopStore, agent: string, env: NodeJS.ProcessEnv = process.env): ResolvedChoice {
  const harness = harnessById(agent);
  const resolved = resolveChoice(harness, agentSettings(store, env).models?.[harness.id]?.rowan);
  return resolved.ok ? resolved.choice : { model: null, effort: null };
}

/** A save's value, checked; throws in plain words. */
export function checkAgentSettings(value: AgentSettings): AgentSettings {
  const order = Array.isArray(value.order) ? value.order.map((id) => harnessById(String(id)).id) : [];
  if (order.length === 0) throw new Error("Keep at least one coding agent on.");
  if (new Set(order).size !== order.length) throw new Error("Each coding agent goes in the order once.");
  if (!order.some((id) => id === "claude" || id === "codex")) throw new Error("Keep Claude Code or Codex on so Rowan can answer.");
  if (!AGENT_SPLITS.includes(value.split)) throw new Error(`The split is one of: ${AGENT_SPLITS.join(", ")}.`);
  const models = checkModels(value.models);
  return { order, split: value.split, ...(models ? { models } : {}) };
}

/** Each agent's defaults, checked against what that agent offers; throws the refusal in plain words. */
function checkModels(value: unknown): AgentSettings["models"] | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("The model defaults go by coding agent.");
  const out: Record<string, AgentModelDefaults> = {};
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    const harness = harnessById(id);
    if (!entry || typeof entry !== "object") continue;
    const kept: AgentModelDefaults = {};
    for (const use of ["tasks", "rowan"] as const) {
      const choice = cleanChoice((entry as Record<string, unknown>)[use]);
      if (!choice) continue;
      const resolved = resolveChoice(harness, choice);
      if (!resolved.ok) throw new Error(resolved.reason);
      kept[use] = choice;
    }
    if (kept.tasks || kept.rowan) out[harness.id] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** "8:00 PM", or "Dec 17, 8:00 PM" when it isn't today. */
export function untilWords(until: Date, now: Date, timeZone?: string): string {
  const day = (date: Date) => date.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" });
  const time = until.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  return day(until) === day(now) ? time : `${day(until)}, ${time}`;
}

const preflights = new Map<string, { at: number; problem: string | null }>();

/** Why this host can't run an agent, remembered for a minute so an open Settings page doesn't keep asking its CLI. */
function agentProblem(id: string, env: NodeJS.ProcessEnv): string | null {
  const key = `${id}:${env.PATH ?? ""}`;
  const known = preflights.get(key);
  if (known && Date.now() - known.at < PREFLIGHT_REMEMBER_MS) return known.problem;
  const problem = harnessById(id).preflight(env);
  preflights.set(key, { at: Date.now(), problem });
  return problem;
}

/** The setting as the Settings page shows it: what is saved, and each agent's state on this host. */
export function agentSettingsView(store: LoopStore, env: NodeJS.ProcessEnv, at: Date): AgentSettingsView {
  const limits = store.readAgentState().limits;
  let settings: AgentSettings;
  let unset: string | null = null;
  try {
    settings = agentSettings(store, env);
  } catch (error) {
    // A bad ARCADIA_WORKER_HARNESS shows on this row, and never keeps the other settings from loading.
    settings = { order: ["claude"], split: "in-order" };
    unset = (error as Error).message;
  }
  return {
    ...settings,
    available: HARNESSES.map((harness) => {
      const until = limits[harness.id];
      const models = harness.models ? { offered: [...harness.models.offered], efforts: [...harness.models.efforts], sizes: { ...harness.models.sizes } } : undefined;
      return { id: harness.id, label: harness.label, problem: (harness.id === "claude" ? unset : null) ?? agentProblem(harness.id, env), limitedUntil: until && Date.parse(until) > at.getTime() ? until : null, ...(models ? { models } : {}) };
    })
  };
}

/** Claude Code's from its last status line, Codex's asked live (which also renews the credits reading its spend check needs). */
export const hostUsage: ReadUsage = (agent, at) => {
  if (agent === "claude") return readClaudeStatusLineTelemetry(at);
  if (agent === "codex") return refreshCodexUsage(at);
  return null;
};

export class AgentRouter {
  private readonly usageRead = new Map<string, number>();

  constructor(
    private readonly store: LoopStore,
    private readonly options: { env?: NodeJS.ProcessEnv; preflight?: (agent: string) => string | null; readUsage?: ReadUsage } = {}
  ) {}

  /** Whether the operator explicitly turned this harness on in Coding agents. */
  optedIn(agent: string): boolean {
    const order = this.store.readConfig().agents?.order;
    return Array.isArray(order) && order.includes(agent);
  }

  /**
   * The agent the next worker runs on, or why none can start. `only` asks about one agent (a session resumes where it
   * ran); `avoid` goes last, so a task stuck on one agent tries another when it can. `choice` is the task's own model
   * and effort: an agent that doesn't offer it is passed over with the reason, and the spend guard checks the model it resolves to.
   */
  choose(spendCheck: SpendCheck, at: Date, only?: string, avoid?: string, choice?: ModelChoice): AgentChoice {
    const reasons: string[] = [];
    let candidates: string[];
    try {
      candidates = only ? [only] : this.candidates();
      if (avoid && candidates.includes(avoid)) candidates = [...candidates.filter((id) => id !== avoid), avoid];
    } catch (error) {
      return { ok: false, reason: (error as Error).message };
    }
    for (const id of candidates) {
      const reason = this.refusal(id, spendCheck, at, choice);
      if (reason === null) return { ok: true, agent: id };
      reasons.push(reason);
    }
    return { ok: false, reason: reasons.join(" ") };
  }

  /** The model and effort a new worker on this agent runs with (taskChoice), or why it can't. */
  choiceFor(agent: string, own: ModelChoice | undefined): ReturnType<typeof taskChoice> {
    return taskChoice(this.store, agent, own, this.options.env);
  }

  /** Remembers who went last, for taking turns. */
  started(agent: string): void {
    this.store.updateAgentState((state) => { state.lastStarted = agent; });
  }

  /** Sets an agent aside until its usage comes back. */
  limited(agent: string, until: Date): void {
    this.store.updateAgentState((state) => { state.limits[agent] = until.toISOString(); });
  }

  private candidates(): string[] {
    const { order, split } = agentSettings(this.store, this.options.env);
    if (split === "in-order") return order;
    const next = order.indexOf(this.store.readAgentState().lastStarted ?? "") + 1;
    return [...order.slice(next), ...order.slice(0, next)];
  }

  private refusal(id: string, spendCheck: SpendCheck, at: Date, own?: ModelChoice): string | null {
    const harness = harnessById(id);
    if (harness.requiresOptIn && !this.optedIn(id)) return `Turn on ${harness.label} in Settings → Coding agents before starting it.`;
    const chosen = taskChoice(this.store, id, own, this.options.env);
    if (!chosen.ok) return chosen.reason;
    const resting = () => {
      const until = Date.parse(this.store.readAgentState().limits[id] ?? "");
      return until > at.getTime() ? `${harness.label} is out of usage until ${untilWords(new Date(until), at)}.` : null;
    };
    const limited = resting();
    if (limited) return limited;
    const problem = this.options.preflight ? this.options.preflight(id) : harness.preflight(this.options.env ?? process.env);
    if (problem) return problem;
    this.noteUsage(id, at);
    const nowLimited = resting();
    if (nowLimited) return nowLimited;
    // The model it would run on goes to the spend guard too; the agent's own default is checked as before.
    const spend = chosen.choice.model ? spendCheck(harness.spendProvider, chosen.choice.model) : spendCheck(harness.spendProvider);
    return spend.ok ? null : spend.reason;
  }

  /** Sets the agent aside when its account already reports a used-up window that hasn't reset. */
  private noteUsage(id: string, at: Date): void {
    const last = this.usageRead.get(id);
    if (last !== undefined && at.getTime() - last < USAGE_READ_MINUTES * 60_000) return;
    this.usageRead.set(id, at.getTime());
    const usage = (this.options.readUsage ?? hostUsage)(id, at);
    const resets = (usage?.rateLimits ?? [])
      .filter((limit) => limit.usedPercentage >= 100)
      .map((limit) => Date.parse(limit.resetsAt ?? ""))
      .filter((time) => time > at.getTime());
    if (resets.length > 0) this.limited(id, new Date(Math.max(...resets)));
  }
}
