/**
 * The HTTP shape of OperatorSource, written once. The server dispatches with
 * `ROUTES[name].call`, and the browser client builds requests with `ROUTES[name]`
 * metadata, so the two can't drift.
 */
import { checkThreadInput } from "./threads.ts";
import { checkMessageMove } from "./messageMove.ts";
import { markIssue } from "./newProject.ts";
import { checkPlaceLinks } from "./places.ts";
import type { AnswerMilestone, ReviewSuggestion, SaveVision } from "./vision.ts";
import type { FocusRequest } from "./operator.ts";
import { AGENT_SPLITS, DIGEST_MAX_MINUTES, DRAWN_MARK, INSTRUCTIONS_MAX, OperatorError, PLAN_DRAFT_LIMITS, PLAN_MOVES, PERSONA_IDS, PUSH_CHANNELS, SETTINGS_KEYS, TASK_WORKERS, type OperatorSource, type PersonaId, type PlanMove, type PortfolioSettingsPatch, type SettingsPatch, type StepPatch, type ParkWake } from "./operator.ts";
import { MAX_OWN_TITLE } from "../../../../src/loop/ownStep.ts";
import { PING_KINDS } from "../../../../src/loop/pingKinds.ts";
import { MAX_PARK_WHY, wakeRefusal } from "../../../../src/loop/backBurner.ts";
import { ASIDE_REASONS, asideScopeRefusal, type AsideReason, type AsideScope } from "../../../../src/loop/setAside.ts";
import { MAX_FIT_MINUTES, validFitRequest } from "../../../../src/loop/dayFit.ts";
import type { OffDutyException } from "../../../../src/loop/offDuty.ts";
import { checkTradeOffChange, TradeOffRefusal } from "../../../../src/loop/tradeOffShape.ts";

type Params = Record<string, string>;

const DEV_SERVICES_OFF = "This host can't start development services; update the Arcadia checkout.";
const SETTINGS_OFF ="This host's loop can't change settings from the app yet; update the Arcadia checkout.";
const FILING_TEST_OFF = "This host can't run the filing test.";
const WHOLE_KEYS = new Set(["maxConcurrent", "maxStartsPerDay", "maxAttempts", "stallMinutes", "maxRunMinutes"]);

/** One Settings row's save: known keys only, each of its own type. The loop's own checks (ranges, review skill) still run. */
export function checkSettingsPatch(body: unknown): SettingsPatch {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new OperatorError("invalid", "settings must be an object");
  const raw = body as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((key) => !(SETTINGS_KEYS as readonly string[]).includes(key));
  if (unknown.length) throw new OperatorError("invalid", `Not a setting: ${unknown.join(", ")}`);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (WHOLE_KEYS.has(key)) {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100_000) throw new OperatorError("invalid", `${key} must be a whole number of at least 1`);
    } else if (key === "paused" || key === "autoMode") {
      if (typeof value !== "boolean") throw new OperatorError("invalid", `${key} must be true or false`);
    } else if (key === "timeZone") {
      if (typeof value !== "string" || !validZone(value)) throw new OperatorError("invalid", "timeZone must be an IANA time zone, like America/Los_Angeles");
    } else if (key === "reviewSkill") {
      if (typeof value !== "string" || value.length > 200) throw new OperatorError("invalid", "reviewSkill must be text");
    } else if (key === "icon") {
      if (typeof value !== "string" || !value.trim() || value.length > 300) throw new OperatorError("invalid", 'icon must be "auto", "none" or a file inside the project\'s folder');
    } else if (key === "instructions") {
      if (typeof value !== "string" || value.trim().length > INSTRUCTIONS_MAX) throw new OperatorError("invalid", `Standing instructions are at most ${INSTRUCTIONS_MAX} characters`);
    } else if (key === "push") {
      const ok = value === "follow" || value === "quiet" || (Array.isArray(value) && value.every((c) => (PUSH_CHANNELS as readonly unknown[]).includes(c)) && new Set(value).size === value.length);
      if (!ok) throw new OperatorError("invalid", `push must be "follow", "quiet" or channels from ${PUSH_CHANNELS.join(", ")}`);
    } else if (key === "links") {
      try {
        out[key] = checkPlaceLinks(value);
      } catch (error) {
        throw new OperatorError("invalid", error instanceof Error ? error.message : String(error));
      }
      continue;
    }
    out[key] = value;
  }
  if (!Object.keys(out).length) throw new OperatorError("invalid", "Nothing to change");
  return out;
}

const WAY_OFF = "This host's loop can't check the Arcadia Way yet; update the Arcadia checkout.";
const PORTFOLIO_OFF = "This host's loop can't change shared settings from the app yet; update the Arcadia checkout.";

/** One portfolio Settings row's save: known fields only, each of its own type. The loop's own checks (URLs, topic, keys) still run. */
export function checkPortfolioPatch(body: unknown): PortfolioSettingsPatch {
  const object = (value: unknown, what: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new OperatorError("invalid", `${what} must be an object`);
    return value as Record<string, unknown>;
  };
  const only = (raw: Record<string, unknown>, keys: readonly string[], what: string) => {
    const unknown = Object.keys(raw).filter((key) => !keys.includes(key));
    if (unknown.length) throw new OperatorError("invalid", `Not a ${what} setting: ${unknown.join(", ")}`);
  };
  const flag = (value: unknown, what: string) => {
    if (value !== undefined && typeof value !== "boolean") throw new OperatorError("invalid", `${what} must be true or false`);
    return value;
  };
  const text = (value: unknown, what: string, nullable = false) => {
    if (value === undefined || (nullable && value === null)) return value as string | null | undefined;
    if (typeof value !== "string" || value.length > 500) throw new OperatorError("invalid", `${what} must be text`);
    return value;
  };
  const raw = object(body, "settings");
  only(raw, ["digestEveryMinutes", "quietNights", "triage", "startSteps", "pings", "appUrl", "ntfy", "pushover", "discord", "agents", "personaNames"], "shared");
  const out: PortfolioSettingsPatch = {};
  if (raw.digestEveryMinutes !== undefined) {
    const v = raw.digestEveryMinutes;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > DIGEST_MAX_MINUTES) throw new OperatorError("invalid", `digestEveryMinutes must be a whole number from 0 to ${DIGEST_MAX_MINUTES}`);
    out.digestEveryMinutes = v;
  }
  if (raw.quietNights !== undefined) out.quietNights = flag(raw.quietNights, "quietNights");
  if (raw.triage !== undefined) out.triage = flag(raw.triage, "triage");
  if (raw.startSteps !== undefined) out.startSteps = flag(raw.startSteps, "startSteps");
  if (raw.pings !== undefined) {
    const n = object(raw.pings, "pings");
    only(n, [...PING_KINDS], "pings");
    out.pings = Object.fromEntries(Object.entries(n).map(([kind, on]) => [kind, flag(on, `pings.${kind}`)]));
  }
  if (raw.appUrl !== undefined) out.appUrl = text(raw.appUrl, "appUrl", true) ?? null;
  if (raw.ntfy !== undefined) {
    const n = object(raw.ntfy, "ntfy");
    only(n, ["enabled", "server", "topic"], "ntfy");
    out.ntfy = { enabled: flag(n.enabled, "ntfy.enabled"), server: text(n.server, "ntfy.server") ?? undefined, topic: text(n.topic, "ntfy.topic") ?? undefined };
  }
  if (raw.pushover !== undefined) {
    const n = object(raw.pushover, "pushover");
    only(n, ["enabled"], "pushover");
    out.pushover = { enabled: flag(n.enabled, "pushover.enabled") };
  }
  if (raw.discord !== undefined) {
    const n = object(raw.discord, "discord");
    only(n, ["enabled", "channel"], "discord");
    out.discord = { enabled: flag(n.enabled, "discord.enabled"), channel: text(n.channel, "discord.channel", true) };
  }
  if (raw.agents !== undefined) {
    const n = object(raw.agents, "agents");
    only(n, ["order", "split"], "agents");
    if (!Array.isArray(n.order) || n.order.length > 20 || !n.order.every((id) => typeof id === "string" && id.length <= 50)) throw new OperatorError("invalid", "agents.order must be a list of coding agents");
    const split = AGENT_SPLITS.find((item) => item === n.split);
    if (!split) throw new OperatorError("invalid", `agents.split must be one of ${AGENT_SPLITS.join(", ")}`);
    out.agents = { order: n.order as string[], split };
  }
  if (raw.personaNames !== undefined) {
    const n = object(raw.personaNames, "personaNames");
    const names: Record<string, string | null> = {};
    for (const [id, value] of Object.entries(n)) {
      if (!(PERSONA_IDS as readonly string[]).includes(id)) throw new OperatorError("invalid", `Not an agent: ${id}`);
      if (value !== null && (typeof value !== "string" || value.length > 100)) throw new OperatorError("invalid", `personaNames.${id} must be a name or null`);
      names[id] = value;
    }
    if (!Object.keys(names).length) throw new OperatorError("invalid", "Nothing to change");
    out.personaNames = names;
  }
  if (!Object.keys(out).length) throw new OperatorError("invalid", "Nothing to change");
  // JSON keeps a null name: it is the reset.
  return JSON.parse(JSON.stringify(out)) as PortfolioSettingsPatch;
}

function validZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const DIGEST_OFF = "This host can't keep the since-you-were-away digest yet; update the Arcadia checkout.";
const BRIEF_OFF = "This host can't compose the morning brief yet; update the Arcadia checkout.";
const SESSIONS_OFF = "This host's loop can't list sessions opened in coding agents yet; update the Arcadia checkout.";
/** The agents whose own sessions Activity can show (src/loop/directSessions.ts SESSION_AGENTS). */
export const SESSION_AGENTS = ["claude", "codex", "opencode"] as const;
export const RELEASES_OFF = "This host's loop can't show releases yet; update the Arcadia checkout.";
export const USAGE_OFF = "This host's loop can't show who finds and uses its products yet; update the Arcadia checkout.";
const VELOCITY_OFF = "This host's loop can't count velocity yet; update the Arcadia checkout.";

interface RouteDef {
  method: "GET" | "POST" | "DELETE";
  /** Path below the API prefix, with :params. */
  path: string;
  call(source: OperatorSource, params: Params, query: URLSearchParams, body: unknown): Promise<unknown>;
}

function str(body: unknown, key: string, max = 4000): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  if (typeof value !== "string" || value.trim() === "") throw new OperatorError("invalid", `${key} is required`);
  if (value.length > max) throw new OperatorError("invalid", `${key} is too long`);
  return value;
}

function optStr(body: unknown, key: string, max = 4000): string | undefined {
  const value = (body as Record<string, unknown> | null)?.[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > max) throw new OperatorError("invalid", `${key} is invalid`);
  return value;
}

/** An IANA time zone this runtime knows, such as America/Los_Angeles. */
function validTimeZone(zone: string): boolean {
  if (zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function positiveInt(v: string | null): number | undefined {
  if (v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new OperatorError("invalid", "limit must be 1 to 1000");
  return n;
}

function p(params: Params, key: string): string {
  const value = params[key];
  if (!value) throw new OperatorError("invalid", `${key} is required`);
  return value;
}

const VISION_OFF = "Vision is unavailable on this host.";

/** The optional `project` query: absent means the portfolio; present must name a Project. */
function visionProject(query: URLSearchParams): string | undefined {
  const project = query.get("project");
  if (project === null) return undefined;
  if (project.trim() === "") throw new OperatorError("invalid", "project is required");
  return project;
}

function checkSaveVision(body: unknown): SaveVision {
  const b = body as Partial<SaveVision> | null;
  if (!b || typeof b.requestId !== "string" || typeof b.text !== "string" || typeof b.baseRevision !== "number"
    || !Number.isSafeInteger(b.baseRevision) || b.baseRevision < 0 || (b.shareable !== undefined && typeof b.shareable !== "boolean")) {
    throw new OperatorError("invalid", "A vision save needs text and the revision you opened.");
  }
  return { requestId: b.requestId, text: b.text, baseRevision: b.baseRevision, shareable: b.shareable };
}

function checkSuggestion(body: unknown): ReviewSuggestion {
  const b = body as Partial<ReviewSuggestion> | null;
  if (!b || typeof b.requestId !== "string" || typeof b.suggestion !== "string"
    || (b.choice !== "adopt" && b.choice !== "edit" && b.choice !== "dismiss")
    || (b.choice === "edit" && typeof b.text !== "string")) {
    throw new OperatorError("invalid", "Choose adopt, edit or dismiss for one suggestion.");
  }
  return { requestId: b.requestId, suggestion: b.suggestion, choice: b.choice, text: b.choice === "edit" ? b.text : undefined };
}

function checkAnswer(body: unknown): AnswerMilestone {
  const b = body as Partial<AnswerMilestone> | null;
  if (!b || typeof b.requestId !== "string" || typeof b.milestone !== "string"
    || (b.answer !== "helped" && b.answer !== "did-not-help" && b.answer !== "skipped")
    || !Array.isArray(b.observations) || !b.observations.every((id) => typeof id === "string")) {
    throw new OperatorError("invalid", "Answer yes, no or skip for one milestone.");
  }
  return { requestId: b.requestId, milestone: b.milestone, answer: b.answer, observations: b.observations };
}

export const ROUTES = {
  // One verb per route: a Project's board is `?project=<slug>`; without it, the portfolio's.
  vision: { method: "GET", path: "/vision", call: (s, _pr, q) => {
    if (!s.vision) throw new OperatorError("unavailable", VISION_OFF);
    return s.vision(visionProject(q));
  } },
  saveVision: { method: "POST", path: "/vision", call: (s, _pr, q, b) => {
    if (!s.saveVision) throw new OperatorError("unavailable", VISION_OFF);
    return s.saveVision(visionProject(q), checkSaveVision(b));
  } },
  changeTradeOffs: { method: "POST", path: "/vision/trade-offs", call: (s, _pr, q, b) => {
    if (!s.changeTradeOffs) throw new OperatorError("unavailable", "This host can't keep money trade-offs yet; update the Arcadia checkout.");
    const project = visionProject(q);
    if (project === undefined) throw new OperatorError("invalid", "Money trade-offs are turned on per Project.");
    try { return s.changeTradeOffs(project, checkTradeOffChange(b)); }
    catch (error) { throw error instanceof TradeOffRefusal ? new OperatorError("invalid", error.message) : error; }
  } },
  reviewSuggestion: { method: "POST", path: "/vision/choice", call: (s, _pr, _q, b) => {
    if (!s.reviewSuggestion) throw new OperatorError("unavailable", VISION_OFF);
    return s.reviewSuggestion(checkSuggestion(b));
  } },
  answerMilestone: { method: "POST", path: "/vision/answer", call: (s, _pr, _q, b) => {
    if (!s.answerMilestone) throw new OperatorError("unavailable", VISION_OFF);
    return s.answerMilestone(checkAnswer(b));
  } },
  weather: { method: "GET", path: "/weather", call: (s) => s.weather() },
  portfolio: { method: "GET", path: "/portfolio", call: (s) => s.portfolio() },
  activity: {
    method: "GET",
    path: "/activity",
    call: (s, _pr, q) => {
      if (!s.activity) throw new OperatorError("unavailable", "This host doesn't provide Activity history.");
      const hours = Number(q.get("hours") ?? "24");
      if (hours !== 1 && hours !== 24 && hours !== 168) throw new OperatorError("invalid", "Choose 1, 24 or 168 hours.");
      return s.activity({ hours, project: q.get("project") || undefined, agent: q.get("agent") || undefined });
    }
  },
  personas: { method: "GET", path: "/personas", call: (s) => s.personas() },
  project: { method: "GET", path: "/projects/:slug", call: (s, pr) => s.project(p(pr, "slug")) },
  conversation: {
    method: "GET",
    path: "/projects/:slug/conversation",
    call: (s, pr, q) =>
      s.conversation(p(pr, "slug"), {
        before: q.get("before") ?? undefined,
        limit: positiveInt(q.get("limit")),
        about: q.get("about") || undefined
      })
  },
  threads: {
    method: "GET",
    path: "/projects/:slug/threads",
    call: (s, pr, q) => {
      if (!s.threads) throw new OperatorError("unavailable", "This host has no threads yet.");
      const cursor = q.get("cursor") || undefined;
      if (cursor && !/^\d{1,6}$/.test(cursor)) throw new OperatorError("invalid", "cursor is invalid");
      const limit = positiveInt(q.get("limit"));
      if (limit && limit > 100) throw new OperatorError("invalid", "limit must be 1 to 100");
      return s.threads(p(pr, "slug"), { limit, cursor, all: q.get("all") === "1" || q.get("all") === "true" });
    }
  },
  addThread: {
    method: "POST",
    path: "/projects/:slug/threads",
    call: (s, pr, _q, b) => {
      if (!s.addThread) throw new OperatorError("unavailable", "This host has no threads yet.");
      return s.addThread(p(pr, "slug"), checkThreadInput(b));
    }
  },
  moveMessage: {
    method: "POST",
    path: "/projects/:slug/messages/:id/move",
    call: (s, pr, _q, b) => {
      if (!s.moveMessage) throw new OperatorError("unavailable", "This host can't move messages between Projects yet.");
      return s.moveMessage(p(pr, "slug"), p(pr, "id"), checkMessageMove(b));
    }
  },
  markThreadSeen: {
    method: "POST",
    path: "/projects/:slug/threads/:key/seen",
    call: (s, pr, _q, b) => {
      if (!s.markThreadSeen) throw new OperatorError("unavailable", "This host has no threads yet.");
      const clear = (b as Record<string, unknown> | null)?.clear;
      if (clear !== undefined && typeof clear !== "boolean") throw new OperatorError("invalid", "clear must be true or false");
      return s.markThreadSeen(p(pr, "slug"), p(pr, "key"), { upTo: optStr(b, "upTo", 200), ...(clear ? { clear } : {}) });
    }
  },
  unmarkThreadSeen: {
    method: "DELETE",
    path: "/projects/:slug/threads/:key/seen",
    call: (s, pr) => {
      if (!s.unmarkThreadSeen) throw new OperatorError("unavailable", "This host has no threads yet.");
      return s.unmarkThreadSeen(p(pr, "slug"), p(pr, "key"));
    }
  },
  say: { method: "POST", path: "/projects/:slug/conversation", call: (s, pr, _q, b) => s.say(p(pr, "slug"), str(b, "text")) },
  cards: {
    method: "GET",
    path: "/cards",
    call: (s, _pr, q) =>
      s.cards({ project: q.get("project") ?? undefined, open: q.has("open") ? q.get("open") !== "false" : undefined })
  },
  answerCard: {
    method: "POST",
    path: "/cards/:id/answer",
    call: (s, pr, _q, b) => s.answerCard(p(pr, "id"), { optionId: optStr(b, "optionId", 64) ?? null, note: optStr(b, "note", 2000), expectedRevision: optStr(b, "expectedRevision", 64) })
  },
  workPriority: { method: "GET", path: "/work-priority", call: (s) => s.workPriority?.() ?? Promise.resolve(null) },
  setFocusChoice: { method: "POST", path: "/focus-choice", call: (s, _p, _q, b) => {
    const { id } = (b ?? {}) as Record<string, unknown>;
    if (!s.setFocusChoice) throw new OperatorError("unavailable", "This host can't keep a Focus choice yet.");
    if (id === null) return s.setFocusChoice(null);
    return s.setFocusChoice(str(b, "id", 512));
  } },
  protectedFocus: { method: "GET", path: "/protected-focus", call: (s) => s.protectedFocus?.() ?? Promise.resolve(null) },
  resumeStep: { method: "GET", path: "/resume-step", call: (s) => s.resumeStep?.() ?? Promise.resolve(null) },
  rememberStep: { method: "POST", path: "/resume-step", call: (s, _p, _q, b) => {
    if (!s.rememberStep) throw new OperatorError("unavailable", "This host can't keep a step to resume.");
    return s.rememberStep(str(b, "code", 200), str(b, "project", 200));
  } },
  lastLook: { method: "GET", path: "/last-look", call: (s, _p, q) => {
    const kind = q.get("kind");
    if (kind !== "step" && kind !== "task" && kind !== "creative") throw new OperatorError("invalid", "kind is required");
    const id = q.get("id"), project = q.get("project");
    if (!id || !project || id.length > 512 || project.length > 512) throw new OperatorError("invalid", "id and project are required");
    return s.lastLook?.({ kind, id, project }) ?? Promise.resolve(null);
  } },
  keepLook: { method: "POST", path: "/last-look", call: (s, _p, _q, b) => {
    if (!s.keepLook) throw new OperatorError("unavailable", "This host can't keep what you last saw.");
    return s.keepLook(b as import("../../../../src/loop/lastLook.ts").LastLook);
  } },
  dailyGoal: { method: "GET", path: "/daily-goal", call: (s) => s.dailyGoal?.() ?? Promise.resolve(null) },
  decisionBreak: { method: "GET", path: "/decision-break", call: (s) => s.decisionBreak?.() ?? Promise.resolve(null) },
  changeDecisionBreak: { method: "POST", path: "/decision-break", call: (s, _p, _q, b) => {
    if (!s.changeDecisionBreak) throw new OperatorError("unavailable", "This host can't gather decisions at a break yet.");
    const { offer, key, putOff, until } = (b ?? {}) as Record<string, unknown>;
    if ((offer === "focus-ended" || offer === "goal-met" || offer === "returned") && typeof key === "string" && key.length > 0 && key.length <= 200) {
      return s.changeDecisionBreak({ offer, key });
    }
    if (typeof putOff === "string" && putOff && typeof until === "string" && Number.isFinite(Date.parse(until))) return s.changeDecisionBreak({ putOff, until });
    throw new OperatorError("invalid", "Choose a break to open or a decision to put off and when it returns.");
  } },
  offDuty: { method: "GET", path: "/off-duty", call: (s) => s.offDuty?.() ?? Promise.resolve(null) },
  changeOffDuty: { method: "POST", path: "/off-duty", call: (s, _p, _q, b) => {
    if (!s.changeOffDuty) throw new OperatorError("unavailable", "This host can't go off duty yet.");
    const { seen, returnNow, returnAt, exceptions } = (b ?? {}) as Record<string, unknown>;
    if (typeof seen === "string") return s.changeOffDuty({ seen });
    if (typeof returnNow === "string") return s.changeOffDuty({ returnNow });
    if (typeof returnAt !== "string" || !Array.isArray(exceptions) || !exceptions.every((kind): kind is OffDutyException => kind === "fix-it" || kind === "product-outage")) {
      throw new OperatorError("invalid", "Choose a return time and any exceptions you want to allow.");
    }
    return s.changeOffDuty({ returnAt, exceptions });
  } },
  changeDailyGoal: { method: "POST", path: "/daily-goal", call: (s, _p, _q, b) => {
    const { day, action, title, stopTime } = (b ?? {}) as Record<string, unknown>;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new OperatorError("invalid", "The goal's day is required.");
    if (!s.changeDailyGoal) throw new OperatorError("unavailable", "This host can't keep today's goal yet.");
    if (action === "skip" || action === "meet" || action === "continue") return s.changeDailyGoal({ day, action });
    if (action !== "set" || typeof title !== "string" || (stopTime !== undefined && typeof stopTime !== "string")) {
      throw new OperatorError("invalid", "Choose a goal or skip it for today.");
    }
    return s.changeDailyGoal({ day, action, title, stopTime });
  } },
  dayFit: { method: "GET", path: "/day-fit", call: (s, _p, q) => {
    if (!q.has("minutes") && !q.has("device")) return s.dayFit?.() ?? Promise.resolve(null);
    const asked = validFitRequest(Number(q.get("minutes")), q.get("device"), q.get("energy"));
    if (!asked) throw new OperatorError("invalid", `Say how many minutes you have (1 to ${MAX_FIT_MINUTES}) and whether you're on a phone or at the desk. Energy is usual or low.`);
    return s.dayFit?.(asked) ?? Promise.resolve(null);
  } },
  changeDayFit: { method: "POST", path: "/day-fit", call: (s, _p, _q, b) => {
    const { day, shorten, undo } = (b ?? {}) as Record<string, unknown>;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new OperatorError("invalid", "The day is required.");
    if (!s.changeDayFit) throw new OperatorError("unavailable", "This host can't shorten the day yet.");
    if (undo === true) return s.changeDayFit({ day, undo: true });
    const { minutes, device, energy, goal } = (shorten ?? {}) as Record<string, unknown>;
    const asked = validFitRequest(minutes, device, energy);
    if (!asked || (goal !== "keep" && goal !== "smaller")) throw new OperatorError("invalid", "Say how long you have, on what, and whether to keep the goal.");
    return s.changeDayFit({ day, shorten: { ...asked, goal } });
  } },
  sideWork: { method: "GET", path: "/side-work", call: (s) => s.sideWork?.() ?? Promise.resolve(null) },
  changeSideWork: { method: "POST", path: "/side-work", call: (s, _p, _q, b) => {
    if (!s.changeSideWork) throw new OperatorError("unavailable", "This host can't keep side work yet.");
    const { keep, switch: change, dismiss } = (b ?? {}) as Record<string, unknown>;
    if (typeof dismiss === "string" && dismiss) return s.changeSideWork({ dismiss });
    const body = (keep ?? change) as Record<string, unknown> | undefined;
    const { since, kind, id, project } = (body?.focus ?? {}) as Record<string, unknown>;
    if (!body || typeof since !== "string" || !Number.isFinite(Date.parse(since)) || (kind !== "step" && kind !== "task") ||
        typeof id !== "string" || !id || typeof project !== "string" || !project || typeof body.target !== "object" || typeof body.returns !== "object") {
      throw new OperatorError("invalid", "Say what you're turning to, whether to keep it or switch, and what brings the other back.");
    }
    const input = { focus: { since, kind, id, project } as const, target: body.target as never, returns: body.returns as never };
    return keep ? s.changeSideWork({ keep: input }) : s.changeSideWork({ switch: { ...input, record: body.record } });
  } },
  beginFocus: { method: "POST", path: "/protected-focus/start", call: (s, _p, _q, b) => {
    const { kind, id, project, minutes, title, startsAt } = (b ?? {}) as Record<string, unknown>;
    const invalid = kind === "creative" ? "Choose a project, name the creative block and set a planned return within 8 hours."
      : "Choose a step and a planned return within 8 hours.";
    if (typeof project !== "string" || !project ||
        typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 480) {
      throw new OperatorError("invalid", invalid);
    }
    let input: FocusRequest;
    if (kind === "creative" && typeof title === "string" && (startsAt === undefined || typeof startsAt === "string")) {
      input = { kind, project, minutes, title, startsAt };
    } else if ((kind === "task" || kind === "step") && typeof id === "string" && id) {
      input = { kind, id, project, minutes, title: "" };
    } else {
      throw new OperatorError("invalid", invalid);
    }
    if (!s.beginFocus) throw new OperatorError("unavailable", "This host can't protect focus yet.");
    return s.beginFocus(input);
  } },
  changeFocusInterruption: { method: "POST", path: "/protected-focus/interruption", call: (s, _p, _q, b) => {
    const { reason } = (b ?? {}) as Record<string, unknown>;
    if (reason !== null && typeof reason !== "string") throw new OperatorError("invalid", "Correct the reason or hold the interruption.");
    if (!s.changeFocusInterruption) throw new OperatorError("unavailable", "This host can't change interruption reasons yet.");
    return s.changeFocusInterruption({ since: str(b, "since", 40), id: str(b, "id", 40), cardId: str(b, "cardId", 200), reason });
  } },
  endFocus: { method: "POST", path: "/protected-focus/end", call: (s, _p, _q, b) => {
    const { since, id } = (b ?? {}) as Record<string, unknown>;
    if (typeof since !== "string" || !Number.isFinite(Date.parse(since)) || (id !== undefined && typeof id !== "string")) {
      throw new OperatorError("invalid", "The focus start time is required.");
    }
    if (!s.endFocus) throw new OperatorError("unavailable", "This host can't end focus yet.");
    return id === undefined ? s.endFocus(since) : s.endFocus(since, id);
  } },
  triage: {
    method: "GET",
    path: "/triage",
    call: (s, _pr, q) => {
      const since = q.get("since") || undefined;
      if (since !== undefined && !Number.isFinite(Date.parse(since))) throw new OperatorError("invalid", "since must be a date and time.");
      return s.triage?.(since) ?? Promise.resolve(null);
    }
  },
  addTask: { method: "POST", path: "/projects/:slug/tasks", call: (s, pr, _q, b) => s.addTask(p(pr, "slug"), str(b, "oneLine", 300)) },
  addProposal: {
    method: "POST",
    path: "/projects/:slug/proposals",
    call: (s, pr, _q, b) =>
      s.addProposal(p(pr, "slug"), { moduleId: optStr(b, "moduleId", 128) ?? null, title: str(b, "title", 200), body: optStr(b, "body") ?? "" })
  },
  promoteProposal: {
    method: "POST",
    path: "/projects/:slug/proposals/:id/promote",
    call: (s, pr) => s.promoteProposal(p(pr, "slug"), p(pr, "id"))
  },
  approvePlan: {
    method: "POST",
    path: "/projects/:slug/plans/:id/approve",
    call: (s, pr) => s.approvePlan(p(pr, "slug"), p(pr, "id"))
  },
  draftPlan: {
    method: "POST",
    path: "/projects/:slug/plans",
    call: (s, pr, _q, b) => {
      if (!s.draftPlan) throw new OperatorError("unavailable", "This host can't draft plans yet.");
      const body = (b ?? {}) as Record<string, unknown>;
      const L = PLAN_DRAFT_LIMITS;
      const lines = (v: unknown, what: string, max: number): string[] => {
        const ok = (x: unknown) => typeof x === "string" && x.trim() !== "" && x.length <= L.line;
        if (!Array.isArray(v) || v.length === 0 || v.length > max || !v.every(ok)) throw new OperatorError("invalid", `${what} must be 1 to ${max} lines, none blank, of ${L.line} characters or fewer`);
        return v as string[];
      };
      const steps = body.steps;
      if (!Array.isArray(steps) || steps.length === 0 || steps.length > L.steps) throw new OperatorError("invalid", `steps must be 1 to ${L.steps} { title, acceptance, persona? }`);
      const parsed = steps.map((raw: unknown) => {
        const step = (raw ?? {}) as Record<string, unknown>;
        const persona = step.persona;
        if (persona != null && (typeof persona !== "string" || !(TASK_WORKERS as readonly string[]).includes(persona))) throw new OperatorError("invalid", "persona must be a worker");
        return { title: str(step, "title", L.title), acceptance: lines(step.acceptance, "acceptance", L.criteria), persona: (persona as PersonaId | undefined) ?? null };
      });
      if (body.inOrder != null && typeof body.inOrder !== "boolean") throw new OperatorError("invalid", "inOrder must be true or false");
      return s.draftPlan(p(pr, "slug"), { title: str(b, "title", L.title), outcome: str(b, "outcome", L.outcome), acceptance: lines(body.acceptance, "acceptance", L.checks), steps: parsed, inOrder: body.inOrder as boolean | undefined });
    }
  },
  revisePlan: {
    method: "POST",
    path: "/projects/:slug/plans/:id/revise",
    call: (s, pr, _q, b) => {
      if (!s.revisePlan) throw new OperatorError("unavailable", "This loop can't revise plans yet; update the Arcadia checkout.");
      const body = (b ?? {}) as Record<string, unknown>;
      const L = PLAN_DRAFT_LIMITS;
      // Blank lines are the editor's leftovers, not a refusal: the loop drops them. Its own checks (counts, lengths) still run.
      const lines = (v: unknown, what: string): string[] => {
        if (!Array.isArray(v) || v.length > 50 || !v.every((x) => typeof x === "string" && x.length <= L.line)) throw new OperatorError("invalid", `${what} must be a list of lines of ${L.line} characters or fewer`);
        return v as string[];
      };
      const steps = body.steps;
      if (!Array.isArray(steps) || steps.length === 0 || steps.length > L.steps) throw new OperatorError("invalid", `steps must be 1 to ${L.steps} { id, title, acceptance }`);
      const parsed = steps.map((raw: unknown) => {
        const step = (raw ?? {}) as Record<string, unknown>;
        if (typeof step.id !== "string" || !step.id || step.id.length > 200) throw new OperatorError("invalid", "each step needs its id");
        if (typeof step.title !== "string" || step.title.length > L.title) throw new OperatorError("invalid", `a step's title must be text of ${L.title} characters or fewer`);
        return { id: step.id, title: step.title, acceptance: lines(step.acceptance, "a step's acceptance") };
      });
      return s.revisePlan(p(pr, "slug"), p(pr, "id"), { acceptance: lines(body.acceptance, "acceptance"), steps: parsed });
    }
  },
  designs: { method: "GET", path: "/projects/:slug/designs", call: (s, pr) => s.designs(p(pr, "slug")) },
  allSessions: {
    method: "GET",
    path: "/sessions/all",
    call: (s, _pr, q) => {
      if (!s.allSessions) throw new OperatorError("unavailable", "This host doesn't read every session. Update Arcadia to see them.");
      const hours = q.get("hours") ?? "24";
      if (hours !== "24" && hours !== "168") throw new OperatorError("invalid", "hours must be 24 or 168");
      return s.allSessions(hours === "24" ? 24 : 168);
    }
  },
  sessionsNow: {
    method: "GET",
    path: "/sessions/now",
    call: (s) => {
      // Not found, as an older host says: the page leaves it out, rather than say a look failed.
      if (!s.sessionsNow) throw new OperatorError("not_found", "This host doesn't read every session. Update Arcadia to see them.");
      return s.sessionsNow();
    }
  },
  directSessions: {
    method: "GET",
    path: "/sessions",
    call: (s) => {
      if (!s.directSessions) throw new OperatorError("unavailable", SESSIONS_OFF);
      return s.directSessions();
    }
  },
  watchSessions: {
    method: "POST",
    path: "/sessions/watch",
    call: (s, _pr, _q, b) => {
      if (!s.watchSessions) throw new OperatorError("unavailable", SESSIONS_OFF);
      const body = (b ?? {}) as Record<string, unknown>;
      if (!(SESSION_AGENTS as readonly unknown[]).includes(body.agent)) throw new OperatorError("invalid", `agent must be one of ${SESSION_AGENTS.join(", ")}`);
      if (typeof body.on !== "boolean") throw new OperatorError("invalid", "on must be true or false");
      return s.watchSessions(body.agent as (typeof SESSION_AGENTS)[number], body.on);
    }
  },
  linkSession: {
    method: "POST",
    path: "/sessions/link",
    call: (s, _pr, _q, b) => {
      if (!s.linkSession) throw new OperatorError("unavailable", SESSIONS_OFF);
      return s.linkSession({ key: str(b, "key", 300), project: str(b, "project", 100), taskId: optStr(b, "taskId", 100) ?? null });
    }
  },
  velocity: {
    method: "GET",
    path: "/projects/:slug/velocity",
    call: (s, pr) => {
      if (!s.velocity) throw new OperatorError("unavailable", VELOCITY_OFF);
      return s.velocity(p(pr, "slug"));
    }
  },
  usage: {
    method: "GET",
    path: "/projects/:slug/usage",
    call: (s, pr) => {
      if (!s.usage) throw new OperatorError("unavailable", USAGE_OFF);
      return s.usage(p(pr, "slug"));
    }
  },
  siteCounting: {
    method: "GET",
    path: "/counting",
    call: (s) => {
      if (!s.siteCounting) throw new OperatorError("unavailable", USAGE_OFF);
      return s.siteCounting();
    }
  },
  scheduledWork: {
    method: "GET", path: "/scheduled",
    call: (s) => {
      if (!s.scheduledWork) throw new OperatorError("unavailable", "Scheduled work needs a connected host.");
      return s.scheduledWork();
    }
  },
  changeSchedule: {
    method: "POST", path: "/projects/:slug/scheduled/:id/change",
    call: (s, pr, _q, input) => {
      if (!s.changeSchedule) throw new OperatorError("unavailable", "Scheduled work needs a connected host.");
      const { action, revision } = (input ?? {}) as Record<string, unknown>;
      if (typeof revision !== "number" || !Number.isSafeInteger(revision) || (action !== "pause" && action !== "resume" && action !== "change")) {
        throw new OperatorError("invalid", "Invalid schedule change.");
      }
      return s.changeSchedule(p(pr, "slug"), p(pr, "id"), action === "change"
        ? { action, revision, day: str(input, "day", 10), clock: str(input, "clock", 5) }
        : { action, revision }).then(() => ({ changed: true }));
    }
  },
  stopSchedule: {
    method: "POST", path: "/projects/:slug/scheduled/:id/stop",
    call: (s, pr) => {
      if (!s.stopSchedule) throw new OperatorError("unavailable", "Scheduled work needs a connected host.");
      return s.stopSchedule(p(pr, "slug"), p(pr, "id")).then(() => ({ stopped: true }));
    }
  },
  releases: {
    method: "GET",
    path: "/releases",
    call: (s) => {
      if (!s.releases) throw new OperatorError("unavailable", RELEASES_OFF);
      return s.releases();
    }
  },
  portfolioVelocity: {
    method: "GET",
    path: "/velocity",
    call: (s) => {
      if (!s.portfolioVelocity) throw new OperatorError("unavailable", VELOCITY_OFF);
      return s.portfolioVelocity();
    }
  },
  startPlan: {
    method: "POST",
    path: "/projects/:slug/plans/:id/start",
    call: (s, pr) => s.startPlan(p(pr, "slug"), p(pr, "id"))
  },
  movePlan: {
    method: "POST",
    path: "/projects/:slug/plans/:id/move",
    call: (s, pr, _q, b) => {
      const body = (b ?? {}) as Record<string, unknown>;
      const to = body.to;
      if (typeof to !== "string" || !(PLAN_MOVES as readonly string[]).includes(to)) throw new OperatorError("invalid", `to must be one of ${PLAN_MOVES.join(", ")}`);
      if (body.past != null && (typeof body.past !== "string" || body.past.length > 200)) throw new OperatorError("invalid", "past must be a plan id");
      return s.movePlan(p(pr, "slug"), p(pr, "id"), to as PlanMove, typeof body.past === "string" ? body.past : null);
    }
  },
  pausePlan: {
    method: "POST",
    path: "/projects/:slug/plans/:id/pause",
    call: (s, pr) => s.pausePlan(p(pr, "slug"), p(pr, "id"))
  },
  setPaused: {
    method: "POST",
    path: "/projects/:slug/paused",
    call: (s, pr, _q, b) => {
      const paused = (b as Record<string, unknown> | null)?.paused;
      if (typeof paused !== "boolean") throw new OperatorError("invalid", "paused must be true or false");
      return s.setPaused(p(pr, "slug"), paused);
    }
  },
  setAutoMode: {
    method: "POST",
    path: "/projects/:slug/auto-mode",
    call: (s, pr, _q, b) => {
      const on = (b as Record<string, unknown> | null)?.on;
      if (typeof on !== "boolean") throw new OperatorError("invalid", "on must be true or false");
      return s.setAutoMode(p(pr, "slug"), on);
    }
  },
  renameProject: {
    method: "POST",
    path: "/projects/:slug/rename",
    call: (s, pr, _q, b) => {
      const title = (b as Record<string, unknown> | null)?.title;
      if (typeof title !== "string" || !title.trim()) throw new OperatorError("invalid", "title must be a name");
      return s.renameProject(p(pr, "slug"), title);
    }
  },
  updateSettings: {
    method: "POST",
    path: "/projects/:slug/settings",
    call: (s, pr, _q, b) => {
      if (!s.updateSettings) throw new OperatorError("unavailable", SETTINGS_OFF);
      return s.updateSettings(p(pr, "slug"), checkSettingsPatch(b));
    }
  },
  moveProject: {
    method: "POST",
    path: "/projects/:slug/folder",
    call: (s, pr, _q, b) => {
      if (!s.moveProject) throw new OperatorError("unavailable", SETTINGS_OFF);
      const body = (b ?? {}) as Record<string, unknown>;
      const input: { repoPath?: string; memoryIndex?: string } = {};
      for (const key of ["repoPath", "memoryIndex"] as const) {
        const value = body[key];
        if (value === undefined) continue;
        if (typeof value !== "string" || !value.trim() || value.length > 1000) throw new OperatorError("invalid", `${key} must be a path`);
        input[key] = value;
      }
      if (!input.repoPath && !input.memoryIndex) throw new OperatorError("invalid", "Give repoPath or memoryIndex");
      return s.moveProject(p(pr, "slug"), input);
    }
  },
  projectIcons: {
    method: "GET",
    path: "/projects/:slug/icons",
    call: (s, pr) => {
      if (!s.projectIcons) throw new OperatorError("unavailable", SETTINGS_OFF);
      return s.projectIcons(p(pr, "slug"));
    }
  },
  setTheme: {
    method: "POST",
    path: "/projects/:slug/theme",
    call: (s, pr, _q, b) => {
      if (!s.setTheme) throw new OperatorError("unavailable", SETTINGS_OFF);
      const body = (b ?? {}) as Record<string, unknown>;
      const { accent, mark } = body;
      if (typeof accent !== "string" || !/^#[0-9a-f]{6}$/i.test(accent)) throw new OperatorError("invalid", "accent must be a #rrggbb colour");
      if (typeof mark !== "string" || mark.length > 32 || (mark !== DRAWN_MARK && markIssue(mark) !== null)) throw new OperatorError("invalid", `mark must be one emoji, empty, or "${DRAWN_MARK}"`);
      return s.setTheme(p(pr, "slug"), { accent, mark });
    }
  },
  folders: {
    method: "GET",
    path: "/folders",
    call: (s, _pr, q) => {
      if (!s.folders) throw new OperatorError("unavailable", "Making projects is off on this host.");
      const at = q.get("path") ?? undefined;
      if (at && at.length > 1000) throw new OperatorError("invalid", "path is too long");
      return s.folders(at);
    }
  },
  createProject: {
    method: "POST",
    path: "/projects",
    call: (s, _pr, _q, b) => {
      if (!s.createProject) throw new OperatorError("unavailable", "Making projects is off on this host.");
      const body = (b ?? {}) as Record<string, unknown>;
      if (typeof body.startGit !== "boolean") throw new OperatorError("invalid", "startGit must be true or false");
      return s.createProject({
        path: str(b, "path", 1000),
        makeFolder: optStr(b, "makeFolder", 100) ?? null,
        title: str(b, "title", 80),
        slug: str(b, "slug", 63),
        accent: str(b, "accent", 7),
        mark: optStr(b, "mark", 64) ?? "",
        goal: optStr(b, "goal", 500) ?? "",
        startGit: body.startGit,
        github: optStr(b, "github", 200) ?? null
      });
    }
  },
  digest: {
    method: "GET",
    path: "/digest",
    call: (s) => {
      if (!s.digest) throw new OperatorError("unavailable", DIGEST_OFF);
      return s.digest();
    }
  },
  brief: {
    method: "GET",
    path: "/brief",
    call: (s, _pr, q) => {
      if (!s.brief) throw new OperatorError("unavailable", BRIEF_OFF);
      const timeZone = q.get("tz") || undefined;
      if (timeZone !== undefined && !validTimeZone(timeZone)) throw new OperatorError("invalid", "tz must be an IANA time zone");
      return s.brief({ timeZone });
    }
  },
  seen: {
    method: "POST",
    path: "/seen",
    call: (s, _pr, _q, b) => {
      if (!s.seen) throw new OperatorError("unavailable", DIGEST_OFF);
      const ack = (b as Record<string, unknown> | null)?.ack;
      if (ack !== undefined && typeof ack !== "boolean") throw new OperatorError("invalid", "ack must be true or false");
      const through = (b as Record<string, unknown> | null)?.through;
      if (through !== undefined && (typeof through !== "string" || Number.isNaN(Date.parse(through)))) throw new OperatorError("invalid", "through must be a time");
      return s.seen({ ack: ack === true, ...(typeof through === "string" ? { through } : {}) });
    }
  },
  board: { method: "GET", path: "/board", call: (s) => s.board() },
  refreshBoard: { method: "POST", path: "/board/refresh", call: (s) => s.refreshBoard() },
  standingAllows: {
    method: "GET",
    path: "/standing-allows",
    call: (s) => {
      if (!s.standingAllows) throw new OperatorError("unavailable", PORTFOLIO_OFF);
      return s.standingAllows();
    }
  },
  removeStandingAllow: {
    method: "POST",
    path: "/standing-allows/:id/remove",
    call: (s, pr) => {
      if (!s.removeStandingAllow) throw new OperatorError("unavailable", PORTFOLIO_OFF);
      return s.removeStandingAllow(p(pr, "id"));
    }
  },
  portfolioSettings: {
    method: "GET",
    path: "/settings",
    call: (s) => {
      if (!s.portfolioSettings) throw new OperatorError("unavailable", PORTFOLIO_OFF);
      return s.portfolioSettings();
    }
  },
  updatePortfolioSettings: {
    method: "POST",
    path: "/settings",
    call: (s, _pr, _q, b) => {
      if (!s.updatePortfolioSettings) throw new OperatorError("unavailable", PORTFOLIO_OFF);
      return s.updatePortfolioSettings(checkPortfolioPatch(b));
    }
  },
  filingTest: { method: "GET", path: "/filing-test", call: (s) => {
    if (!s.filingTest) throw new OperatorError("unavailable", FILING_TEST_OFF);
    return s.filingTest();
  } },
  startFilingTest: { method: "POST", path: "/filing-test", call: (s) => {
    if (!s.startFilingTest) throw new OperatorError("unavailable", FILING_TEST_OFF);
    return s.startFilingTest();
  } },
  way: {
    method: "GET",
    path: "/way",
    call: (s) => {
      if (!s.way) throw new OperatorError("unavailable", WAY_OFF);
      return s.way();
    }
  },
  loopSwitch: { method: "GET", path: "/loop", call: (s) => s.loopSwitch() },
  setLoop: {
    method: "POST",
    path: "/loop",
    call: (s, _pr, _q, b) => {
      const on = (b as Record<string, unknown> | null)?.on;
      if (typeof on !== "boolean") throw new OperatorError("invalid", "on must be true or false");
      return s.setLoop(on);
    }
  },
  launchStep: { method: "POST", path: "/board/:code/launch", call: (s, pr, _q, b) => {
    const key = optStr(b, "requestKey", 64);
    return key === undefined ? s.launchStep(p(pr, "code"), optStr(b, "expectedRevision", 64)) : s.launchStep(p(pr, "code"), optStr(b, "expectedRevision", 64), key);
  } },
  addOwnStep: {
    method: "POST",
    path: "/board/own",
    call: (s, _pr, _q, b) => {
      if (!s.addOwnStep) throw new OperatorError("unavailable", "This host can't add to your list; update Arcadia.");
      const body = (b ?? {}) as Record<string, unknown>;
      const [id, project, title] = [optStr(body, "id", 16), optStr(body, "project", 80), optStr(body, "title", MAX_OWN_TITLE)];
      if (!id || !project || !title?.trim()) throw new OperatorError("invalid", "id, project and title are needed");
      if (body.minutes !== undefined && typeof body.minutes !== "number") throw new OperatorError("invalid", "minutes must be a number");
      return s.addOwnStep({ id, project, title: title.trim(), ...(body.minutes !== undefined ? { minutes: body.minutes } : {}) });
    }
  },
  setAsideSteps: {
    method: "POST",
    path: "/board/aside",
    call: (s, _pr, _q, b) => {
      if (!s.setAsideSteps) throw new OperatorError("unavailable", "This host can't set steps aside; update Arcadia.");
      const body = (b ?? {}) as Record<string, unknown>;
      if (typeof body.project !== "string" || !body.project || body.project.length > 80) throw new OperatorError("invalid", "project must name a project");
      const wrong = asideScopeRefusal(body.scope);
      if (wrong) throw new OperatorError("invalid", wrong);
      if (!ASIDE_REASONS.includes(body.reason as AsideReason)) throw new OperatorError("invalid", `reason must be one of ${ASIDE_REASONS.join(", ")}`);
      if (body.why !== undefined && (typeof body.why !== "string" || body.why.length > MAX_PARK_WHY)) throw new OperatorError("invalid", `why must be text of at most ${MAX_PARK_WHY} characters`);
      const scope = body.scope as Record<string, string>;
      const clean: AsideScope = scope.kind === "plan" ? { kind: "plan", plan: scope.plan } : scope.kind === "launch" ? { kind: "launch", group: scope.group } : { kind: "project" };
      return s.setAsideSteps({ project: body.project, scope: clean, reason: body.reason as AsideReason, ...(typeof body.why === "string" ? { why: body.why } : {}) });
    }
  },
  bringBackSteps: {
    method: "POST",
    path: "/board/aside/back",
    call: (s, _pr, _q, b) => {
      if (!s.bringBackSteps) throw new OperatorError("unavailable", "This host can't bring set-aside steps back; update Arcadia.");
      const key = (b as Record<string, unknown> | null)?.key;
      if (typeof key !== "string" || !key || key.length > 400) throw new OperatorError("invalid", "key must name the set-aside group");
      return s.bringBackSteps(key);
    }
  },
  answerAsideAsk: {
    method: "POST",
    path: "/board/aside/answer",
    call: (s, _pr, _q, b) => {
      if (!s.answerAsideAsk) throw new OperatorError("unavailable", "This host can't answer that question; update Arcadia.");
      const body = (b ?? {}) as Record<string, unknown>;
      if (typeof body.key !== "string" || !body.key || body.key.length > 400) throw new OperatorError("invalid", "key must name the question's group");
      if (body.answer !== "set-aside" && body.answer !== "keep") throw new OperatorError("invalid", "answer must be set-aside or keep");
      return s.answerAsideAsk(body.key, body.answer);
    }
  },
  setUpProject: {
    method: "POST",
    path: "/board/projects/:slug/set-up",
    call: (s, pr, _q, b) => {
      const folder = (b as Record<string, unknown> | null)?.folder;
      if (folder !== undefined && folder !== null && (typeof folder !== "string" || folder.length > 1000)) throw new OperatorError("invalid", "folder must be a path");
      return s.setUpProject(p(pr, "slug"), folder ?? null);
    }
  },
  markStep: {
    method: "POST",
    path: "/board/:code/mark",
    call: (s, pr, _q, b) => {
      const body = (b ?? {}) as Record<string, unknown>;
      const patch: StepPatch = {};
      if (body.expectedRevision !== undefined) patch.expectedRevision = optStr(body, "expectedRevision", 64);
      if (body.park !== undefined) {
        if (body.park === null) patch.park = null;
        else {
          const park = body.park as Record<string, unknown>;
          if (typeof park !== "object" || Array.isArray(park)) throw new OperatorError("invalid", "park must be an object or null");
          const wrong = wakeRefusal(park.wake);
          if (wrong) throw new OperatorError("invalid", wrong);
          if (park.why !== undefined && (typeof park.why !== "string" || park.why.length > MAX_PARK_WHY)) throw new OperatorError("invalid", `why must be text of at most ${MAX_PARK_WHY} characters`);
          if (park.group !== undefined && typeof park.group !== "boolean") throw new OperatorError("invalid", "group must be true or false");
          if (park.sentPart !== undefined && (!Number.isInteger(park.sentPart) || (park.sentPart as number) < 0 || (park.sentPart as number) >= 100)) throw new OperatorError("invalid", "sentPart must be a part number");
          patch.park = { wake: park.wake as ParkWake, ...(typeof park.why === "string" ? { why: park.why } : {}), ...(park.group === true ? { group: true } : {}), ...(park.sentPart !== undefined ? { sentPart: park.sentPart as number } : {}) };
        }
      }
      if (body.letGo !== undefined) {
        const go = body.letGo as Record<string, unknown> | null;
        if (typeof go !== "object" || go === null || Array.isArray(go)) throw new OperatorError("invalid", "letGo must be an object");
        if (go.why !== undefined && (typeof go.why !== "string" || go.why.length > MAX_PARK_WHY)) throw new OperatorError("invalid", `why must be text of at most ${MAX_PARK_WHY} characters`);
        patch.letGo = typeof go.why === "string" ? { why: go.why } : {};
      }
      if (body.done !== undefined) {
        if (typeof body.done !== "boolean") throw new OperatorError("invalid", "done must be true or false");
        patch.done = body.done;
      }
      if (body.checked !== undefined) {
        if (!Array.isArray(body.checked) || body.checked.length > 100 || !body.checked.every((n) => Number.isInteger(n) && n >= 0 && n < 100)) {
          throw new OperatorError("invalid", "checked must be a list of step numbers");
        }
        patch.checked = body.checked as number[];
      }
      if (body.tick !== undefined && body.checked !== undefined) throw new OperatorError("invalid", "Send either checked or tick, not both");
      if (body.tick !== undefined) {
        const tick = body.tick as Record<string, unknown> | null;
        if (!tick || typeof tick !== "object" || !Number.isInteger(tick.index) || (tick.index as number) < 0 || (tick.index as number) >= 100 || typeof tick.checked !== "boolean") {
          throw new OperatorError("invalid", "tick must be { index, checked }");
        }
        patch.tick = { index: tick.index as number, checked: tick.checked };
      }
      if (body.restoreWording !== undefined) {
        if (body.restoreWording !== true) throw new OperatorError("invalid", "restoreWording must be true");
        patch.restoreWording = true;
      }
      if (patch.done === undefined && patch.checked === undefined && patch.tick === undefined && patch.park === undefined && patch.letGo === undefined && !patch.restoreWording) throw new OperatorError("invalid", "Nothing to change");
      return s.markStep(p(pr, "code"), patch);
    }
  },
  taskSession: {
    method: "GET",
    path: "/projects/:slug/tasks/:id/session",
    call: (s, pr, q) => s.taskSession(p(pr, "slug"), p(pr, "id"), q.get("attempt") || undefined)
  },
  startTask: {
    method: "POST",
    path: "/projects/:slug/tasks/start",
    call: (s, pr, _q, b) => {
      const body = (b ?? {}) as Record<string, unknown>;
      const acceptance = body.acceptance;
      if (!Array.isArray(acceptance) || acceptance.length === 0 || acceptance.length > 8 || !acceptance.every((a) => typeof a === "string" && a.trim() && a.length <= 500)) {
        throw new OperatorError("invalid", "acceptance must be 1 to 8 short lines");
      }
      const persona = optStr(b, "persona", 20);
      const worker = TASK_WORKERS.find((id) => id === persona) ?? null;
      if (persona && !worker) throw new OperatorError("invalid", `persona must be one of ${TASK_WORKERS.join(", ")}`);
      return s.startTask(p(pr, "slug"), { title: str(b, "title", 200), acceptance: acceptance as string[], persona: worker, ask: str(b, "ask", 4000) });
    }
  },
  raiseCard: {
    method: "POST",
    path: "/projects/:slug/cards",
    call: (s, pr, _q, b) => {
      const body = (b ?? {}) as Record<string, unknown>;
      const options = body.options;
      if (!Array.isArray(options) || options.length < 2 || options.length > 4) throw new OperatorError("invalid", "options must be 2 to 4 { label, consequence }");
      const parsed = options.map((o: unknown) => {
        const opt = (o ?? {}) as Record<string, unknown>;
        if (typeof opt.label !== "string" || typeof opt.consequence !== "string" || opt.label.length > 40 || opt.consequence.length > 200) throw new OperatorError("invalid", "each option needs a label (40) and a consequence (200)");
        return { label: opt.label, consequence: opt.consequence };
      });
      const rec = body.recommended;
      if (rec != null && (typeof rec !== "number" || !Number.isInteger(rec))) throw new OperatorError("invalid", "recommended must be an option's index");
      return s.raiseCard(p(pr, "slug"), { question: str(b, "question", 200), body: optStr(b, "body", 1000) ?? "", options: parsed, recommended: (rec) ?? null });
    }
  },
  stopTask: { method: "POST", path: "/projects/:slug/tasks/:id/stop", call: (s, pr) => s.stopTask(p(pr, "slug"), p(pr, "id")) },
  restartTask: { method: "POST", path: "/projects/:slug/tasks/:id/restart", call: (s, pr) => s.restartTask(p(pr, "slug"), p(pr, "id")) },
  retryTask: {
    method: "POST",
    path: "/projects/:slug/tasks/:id/retry",
    call: (s, pr) => {
      if (!s.retryTask) throw new OperatorError("unavailable", "This host's loop can't try stopped work again from here yet; update the Arcadia checkout.");
      return s.retryTask(p(pr, "slug"), p(pr, "id"));
    }
  },
  detectServices: {
    method: "POST",
    path: "/projects/:slug/places/detect",
    call: (s, pr) => {
      if (!s.detectServices) throw new OperatorError("unavailable", "This host's loop can't detect services yet; update the Arcadia checkout.");
      return s.detectServices(p(pr, "slug"));
    }
  },
  // A tap is a JSON POST (the handler refuses any other write), so a link prefetch, always a GET, can't start a service.
  openDevService: {
    method: "POST",
    path: "/projects/:slug/services/:service/open",
    call: (s, pr) => {
      if (!s.openDevService) throw new OperatorError("unavailable", DEV_SERVICES_OFF);
      return s.openDevService(p(pr, "slug"), p(pr, "service"));
    }
  },
  devServiceStatus: {
    method: "GET",
    path: "/projects/:slug/services/:service",
    call: (s, pr) => {
      if (!s.devServiceStatus) throw new OperatorError("unavailable", DEV_SERVICES_OFF);
      return s.devServiceStatus(p(pr, "slug"), p(pr, "service"));
    }
  },
  resumeTask: {
    method: "POST",
    path: "/projects/:slug/tasks/:id/resume",
    call: (s, pr, _q, b) => s.resumeTask(p(pr, "slug"), p(pr, "id"), str(b, "message", 4000))
  },
  changeTaskNote: {
    method: "POST",
    path: "/projects/:slug/tasks/:id/notes/:note",
    // { text } edits the queued note; { text: null } deletes it.
    call: (s, pr, _q, b) => s.changeTaskNote(p(pr, "slug"), p(pr, "id"), p(pr, "note"), (b as { text?: unknown } | null)?.text === null ? null : str(b, "text", 4000))
  },
  docs: { method: "GET", path: "/projects/:slug/docs", call: (s, pr) => s.docs(p(pr, "slug")) },
  doc: {
    method: "GET",
    path: "/projects/:slug/doc",
    call: (s, pr, q) => {
      const path = q.get("path");
      if (!path) throw new OperatorError("invalid", "path is required");
      return s.doc(p(pr, "slug"), path);
    }
  }
} satisfies Record<string, RouteDef>;

export type RouteName = keyof typeof ROUTES;

export function matchRoute(method: string, path: string): { name: RouteName; params: Params } | null {
  const parts = path.split("/").filter(Boolean);
  for (const [name, def] of Object.entries(ROUTES) as [RouteName, RouteDef][]) {
    if (def.method !== method) continue;
    const pattern = def.path.split("/").filter(Boolean);
    if (pattern.length !== parts.length) continue;
    const params: Params = {};
    let ok = true;
    for (let i = 0; i < pattern.length; i += 1) {
      const seg = pattern[i];
      const actual = parts[i];
      if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(actual);
      else if (seg !== actual) {
        ok = false;
        break;
      }
    }
    if (ok) return { name, params };
  }
  return null;
}

export function fillPath(path: string, params: Params): string {
  return path.replace(/:([a-zA-Z]+)/g, (_m, key: string) => encodeURIComponent(params[key] ?? ""));
}
