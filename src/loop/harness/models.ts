/**
 * Which model and effort a worker (or Rowan) runs on. The operator sets a
 * default per coding agent in Settings (one for new tasks, one for Rowan); a
 * task may carry its own, from the operator's words ("do this with a smaller
 * model"). Nothing set means the agent's own default, exactly as before.
 *
 * A choice is agent-neutral until it meets an agent: a size word (light,
 * standard, heavy) resolves to that agent's model for the size (the shared tier
 * registry, src/codingAgents/modelTiers.ts); a model name passes only to an
 * agent that offers it, and an effort only to an agent that takes it. Anything
 * else is refused in plain words, never quietly dropped or swapped.
 *
 * No choice reaches the spend guard's blind side: the resolved model goes to the
 * spend check with the launch, and names that can bill beyond the plan (Claude
 * Code's 1M-context "[1m]" models) or carry flags are not offered at all.
 */
import { BUNDLED_MODEL_TIERS, type ModelTier, type TierAgent } from "../../codingAgents/modelTiers.js";
import type { ModelChoice } from "../types.js";

export const MODEL_SIZES = ["light", "standard", "heavy"] as const satisfies readonly ModelTier[];
export type ModelSize = ModelTier;

/** What one coding agent offers: its models by size, the names it takes, and its effort levels. */
export interface HarnessModels {
  /** The model each size runs on with this agent. */
  sizes: Record<ModelSize, string>;
  /** The model names Settings lists for this agent, smallest first. */
  offered: readonly string[];
  /** Its effort levels, lowest first, in its own words. */
  efforts: readonly string[];
  /** True for a model name this agent takes (beyond the listed ones, a full model id of its own family). */
  accepts(model: string): boolean;
  /** The names it takes, in a few words, for a refusal. */
  takes: string;
}

/** A choice made concrete for one agent: what goes on its command line (null: the agent's own default). */
export interface ResolvedChoice {
  model: string | null;
  effort: string | null;
}

const SAFE_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

function sizes(agent: TierAgent): Record<ModelSize, string> {
  return { light: BUNDLED_MODEL_TIERS.tiers.light[agent]!.model, standard: BUNDLED_MODEL_TIERS.tiers.standard[agent]!.model, heavy: BUNDLED_MODEL_TIERS.tiers.heavy[agent]!.model };
}

export const CLAUDE_MODELS: HarnessModels = {
  sizes: sizes("claude"),
  offered: ["haiku", "sonnet", "opus", "fable"],
  // Claude Code's --effort levels.
  efforts: ["low", "medium", "high", "xhigh", "max"],
  accepts: (model) => SAFE_NAME.test(model) && (["haiku", "sonnet", "opus", "fable"].includes(model.toLowerCase()) || /^claude-/i.test(model)),
  takes: "haiku, sonnet, opus, fable or a full claude- model id"
};

export const CODEX_MODELS: HarnessModels = {
  sizes: sizes("codex"),
  offered: [sizes("codex").light, sizes("codex").standard, sizes("codex").heavy],
  // Codex's model_reasoning_effort levels.
  efforts: ["minimal", "low", "medium", "high", "xhigh"],
  accepts: (model) => SAFE_NAME.test(model) && /^gpt-/i.test(model),
  takes: "a gpt- model id"
};

/** The operator's words for a size, to its key; null when they aren't one. */
export function sizeOf(words: string): ModelSize | null {
  const value = words.trim().toLowerCase();
  if (/^(light|small|smaller|smallest|lighter|cheaper|cheapest|little|mini|fast|faster)$/.test(value)) return "light";
  if (/^(standard|normal|usual|regular|medium-sized|mid)$/.test(value)) return "standard";
  if (/^(heavy|large|larger|largest|big|bigger|biggest|strong|stronger|strongest|best|smarter|smartest)$/.test(value)) return "heavy";
  return null;
}

/** Every effort word any agent takes, for checking a task's own (agent-neutral) choice. */
const ANY_EFFORT = new Set([...CLAUDE_MODELS.efforts, ...CODEX_MODELS.efforts]);

/** A choice in its stored shape, checked for its form alone (any agent's names); throws in plain words. Empty fields drop. */
export function cleanChoice(value: unknown): ModelChoice | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("A model choice is a model and an effort.");
  const raw = value as { model?: unknown; effort?: unknown };
  const out: ModelChoice = {};
  if (raw.model !== undefined && raw.model !== null && String(raw.model).trim() !== "") {
    const model = String(raw.model).trim();
    const size = sizeOf(model);
    if (size) out.model = size;
    else if (SAFE_NAME.test(model)) out.model = model;
    else throw new Error(`"${model.slice(0, 60)}" isn't a model name. Use light, standard or heavy, or a model's own name such as sonnet.`);
  }
  if (raw.effort !== undefined && raw.effort !== null && String(raw.effort).trim() !== "") {
    const effort = String(raw.effort).trim().toLowerCase();
    if (!ANY_EFFORT.has(effort)) throw new Error(`"${effort.slice(0, 30)}" isn't an effort level. Use ${[...ANY_EFFORT].join(", ")}.`);
    out.effort = effort;
  }
  return out.model || out.effort ? out : undefined;
}

/** A task's own fields over the agent's default, field by field. */
export function mergeChoice(own: ModelChoice | undefined, fallback: ModelChoice | undefined): ModelChoice {
  return { ...(own?.model ?? fallback?.model ? { model: own?.model ?? fallback?.model } : {}), ...(own?.effort ?? fallback?.effort ? { effort: own?.effort ?? fallback?.effort } : {}) };
}

/** The choice made concrete for one agent, or why that agent can't run it. */
export function resolveChoice(agent: { label: string; models?: HarnessModels; defaultModel?: string }, choice: ModelChoice | undefined): { ok: true; choice: ResolvedChoice } | { ok: false; reason: string } {
  const model = choice?.model?.trim() || null;
  const effort = choice?.effort?.trim().toLowerCase() || null;
  if (!model && !effort) return { ok: true, choice: { model: agent.defaultModel ?? null, effort: null } };
  const offer = agent.models;
  if (!offer) return { ok: false, reason: `${agent.label} can't be given a model or effort, so it runs on its own default only.` };
  let concrete: string | null = agent.defaultModel ?? null;
  if (model) {
    const size = sizeOf(model);
    if (size) concrete = offer.sizes[size];
    else if (offer.accepts(model)) concrete = model;
    else return { ok: false, reason: `${agent.label} doesn't offer the model "${model}". It takes ${offer.takes}, or light, standard or heavy.` };
  }
  if (effort && !offer.efforts.includes(effort)) return { ok: false, reason: `${agent.label} doesn't offer ${effort} effort. It takes ${offer.efforts.join(", ")}.` };
  return { ok: true, choice: { model: concrete, effort } };
}

/**
 * A model or effort the operator's words ask for, or undefined: "with a smaller
 * model", "use opus", "on gpt-6-luna", "with high effort", "think harder".
 * Deterministic; only plain asks about the model or effort count.
 */
export function choiceFromWords(text: string): ModelChoice | undefined {
  // The ask also contains the work itself. Only interpret a complete instruction
  // clause so a mention in a longer description doesn't change the launch.
  const out: ModelChoice = {};
  const unquoted = text.trim().toLowerCase().replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, "…").replace(/[.!]$/, "");
  for (const part of unquoted.split(/[,;!\n]|\.(?=\s|$)/)) {
    const words = part.trim().replace(/\s+/g, " ").replace(/^(?:but |and )?(?:please )?/, "").replace(/ please$/, "");
    const directive = words.replace(/^(?:do|run) (?:it|this(?: task)?) /, "");
    const model = /^(?:with|use|using|on|via) (?:the |a )?([a-z-]+ model|haiku|sonnet|opus|fable|(?:claude|gpt)-[a-z0-9._-]+)(?: (?:and|with|at) (.+))?$/.exec(directive);
    let name = model?.[1];
    if (name?.endsWith(" model")) {
      const size = sizeOf(name.replace(/ model$/, "").replace(/^heavier$/, "heavy"));
      if (!size) continue;
      name = size;
    }
    const effortWords = model ? model[2] : directive.replace(/^(?:with|use|at) /, "");
    if (effortWords) {
      const effort = /^(minimal|low|medium|high|xhigh|max|maximum) (?:reasoning )?effort$/.exec(effortWords) ??
        /^effort (?:of |at )?(minimal|low|medium|high|xhigh|max)$/.exec(effortWords);
      // A bare level can stand alone or follow a model instruction. In a list
      // of labels ("low effort, maximum effort") neither is a launch request.
      if (effort && (model || out.model || effortWords !== words || part === unquoted)) {
        out.effort = effort[1] === "maximum" ? "max" : effort[1];
      } else if (/^(?:think hard(?:er)?(?: about .+)?|more effort)$/.test(effortWords)) out.effort = "high";
      else if (/^(?:less effort|quick and light|don't overthink)$/.test(effortWords)) out.effort = "low";
      else continue;
    }
    if (name) out.model = name;
  }
  return cleanChoice(out);
}

/** "sonnet, high effort", "the agent's own default model, low effort"; for the task view. */
export function choiceWords(choice: { model?: string | null; effort?: string | null }): string {
  const model = choice.model ? choice.model : "its own default model";
  return choice.effort ? `${model}, ${choice.effort} effort` : model;
}
