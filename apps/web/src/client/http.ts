/** Browser OperatorSource over the host's operator API. */
import { PROJECT_SITES_WAITING_PATH, type SiteWaiting } from "../contract/projectSite.ts";
import { OPERATOR_API_PREFIX, OperatorError, artifactPath, type OperatorSource } from "../contract/operator.ts";
import { ROUTES, fillPath, type RouteName } from "../contract/routes.ts";
import { MOMENT_CLAIM_PATH, type MomentClaimAnswer } from "../contract/moments.ts";
import { homeReadGeneration, recordHomeRead } from "./network.ts";

type Query = Record<string, string | number | boolean | undefined>;

/** This device's IANA time zone, or none when the runtime can't say. */
function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the app last read at each address: the body's tag, its text and the
 * object made from it. Most polls find nothing changed, so a read asks with
 * the tag and the host answers 304 with no body; either way an unchanged
 * body hands back the very same object, so views that drew it skip drawing
 * it again (client/data.tsx). The same read asked twice at once (several
 * views want the portfolio) goes over the wire once.
 */
export interface ReadCache {
  get(url: string): ReadEntry | undefined;
  set(url: string, entry: ReadEntry): void;
}

/** One read as it was last seen: its tag, or (from a host that sends none) its text, and the object made from it. */
export interface ReadEntry {
  /** Which read put it here (they count up), so a slow older read never replaces a newer one. */
  seq?: number;
  tag: string | null;
  text: string | null;
  value: unknown;
}

/** A small store of the newest reads, least recently used out first. */
export function readCache(max = 32): ReadCache {
  const entries = new Map<string, ReadEntry>();
  return {
    get(url) {
      const e = entries.get(url);
      if (e) {
        entries.delete(url);
        entries.set(url, e);
      }
      return e;
    },
    set(url, entry) {
      entries.delete(url);
      entries.set(url, entry);
      while (entries.size > max) entries.delete(entries.keys().next().value!);
    }
  };
}

/**
 * Views share what a read hands back, so none may change it in place. In
 * development and tests it is frozen, so a view that tries fails at once.
 */
const DEV = !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Reads of one address asked within this long of each other go over the wire once. */
const SHARE_MS = 250;

export function createHttpSource(base = "", cache: ReadCache = readCache()): OperatorSource {
  /** Reads in flight, with when each was asked. */
  const reading = new Map<string, { run: Promise<unknown>; at: number }>();
  /** Moves on as each write starts and ends: a read begun before a write never answers one asked after it. */
  let writes = 0;
  /** Counts reads asked (ReadEntry.seq). */
  let asked = 0;

  /** A GET: shared while in flight, conditional on the tag held, the same object when nothing changed. */
  function read<T>(url: string, signal?: AbortSignal): Promise<T> {
    const shared = !signal;
    const epoch = homeReadGeneration();
    const startedAt = Date.now();
    const key = `${writes}|${epoch}|${url}`;
    const going = shared ? reading.get(key) : undefined;
    // Only reads asked together share (one refresh drawing several views): a read asked later may follow a change
    // made outside this source (a coordinator turn), so it goes to the host itself.
    if (going && Date.now() - going.at < SHARE_MS) return going.run as Promise<T>;
    const mine = ++asked;
    const run = (async () => {
      const held = cache.get(url);
      const res = await fetch(url, { method: "GET", headers: held?.tag ? { "if-none-match": held.tag } : undefined, signal, cache: "no-store" });
      if (res.status === 304 && held) {
        recordHomeRead(url, res, epoch, startedAt);
        return held.value as T;
      }
      const text = await res.text();
      if (!res.ok) throw failure(res, parse(text));
      if (held && held.text !== null && held.text === text) {
        recordHomeRead(url, res, epoch, startedAt);
        return held.value as T;
      }
      const value = parse(text);
      // A success with an unreadable body is a failure, never an empty answer.
      if (value === undefined) throw new OperatorError("unavailable", `Unreadable reply from ${url}`);
      recordHomeRead(url, res, epoch, startedAt);
      const tag = res.headers.get("etag");
      // With a tag the host says what changed; the text (megabytes for a Project) is kept only where there is none.
      const newest = cache.get(url);
      if (!newest || (newest.seq ?? 0) < mine) cache.set(url, { seq: mine, tag, text: tag ? null : text, value: DEV ? deepFreeze(value) : value });
      return value as T;
    })();
    if (shared) {
      reading.set(key, { run, at: startedAt });
      const done = () => {
        if (reading.get(key)?.run === run) reading.delete(key);
      };
      run.then(done, done);
    }
    return run;
  }

  async function call<T>(name: RouteName, params: Record<string, string> = {}, query: Query = {}, body?: unknown): Promise<T> {
    const def = ROUTES[name];
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined) qs.set(k, String(v));
    const url = `${base}${OPERATOR_API_PREFIX}${fillPath(def.path, params)}${qs.toString() ? `?${qs.toString()}` : ""}`;
    if (def.method === "GET") {
      const signal = name === "activity" ? AbortSignal.timeout(10_000) : name === "sessionsNow" ? AbortSignal.timeout(30_000) : undefined;
      return read<T>(url, signal).catch((error: unknown) => {
        if (signal?.aborted && name === "activity") throw new OperatorError("unavailable", "Activity history took too long to load.");
        throw error;
      });
    }
    writes += 1;
    const res = await fetch(url, {
      method: def.method,
      // Every write is JSON, even with no fields: the server refuses other writes (CSRF guard).
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      // A card answer or step opening can be in flight when the page goes away.
      keepalive: name === "answerCard" || name === "rememberStep" || name === "keepLook"
    }).finally(() => {
      writes += 1;
    });
    let json: { error?: string; message?: string };
    try {
      json = (await res.json()) as { error?: string; message?: string };
    } catch {
      // A success with an unreadable body is a failure, never an empty answer.
      if (res.ok) throw new OperatorError("unavailable", `Unreadable reply from ${def.path}`, false);
      json = {};
    }
    if (!res.ok) throw failure(res, json);
    return json as T;
  }

  return {
    // REQ-11: a claim is never cached or shared; the host adds pairing and presence itself.
    claimMoment: async (input) => {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${MOMENT_CLAIM_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ project: input.project, win: input.win, device: input.device, eligible: input.eligible })
      });
      if (!res.ok) throw new OperatorError("unavailable", "The host could not answer the claim.", false);
      return (await res.json()) as MomentClaimAnswer;
    },
    vision: (project) => call("vision", {}, { project }),
    saveVision: (project, input) => call("saveVision", {}, { project }, input),
    changeTradeOffs: (project, change) => call("changeTradeOffs", {}, { project }, change),
    reviewSuggestion: (input) => call("reviewSuggestion", {}, {}, input),
    answerMilestone: (input) => call("answerMilestone", {}, {}, input),
    weather: () => call("weather"),
    portfolio: () => call("portfolio"),
    activity: (query) => call("activity", {}, { ...query }),
    personas: () => call("personas"),
    project: (slug) => call("project", { slug }),
    conversation: (slug, opts) => call("conversation", { slug }, { before: opts?.before, limit: opts?.limit, about: opts?.about }),
    threads: (slug, opts) => call("threads", { slug }, { limit: opts?.limit, cursor: opts?.cursor, all: opts?.all ? 1 : undefined }),
    markThreadSeen: (slug, key, input) => call("markThreadSeen", { slug, key }, {}, input ?? {}),
    unmarkThreadSeen: (slug, key) => call("unmarkThreadSeen", { slug, key }),
    addThread: (slug, input) => call("addThread", { slug }, {}, input),
    moveMessage: (slug, id, input) => call("moveMessage", { slug, id }, {}, input),
    say: (slug, text) => call("say", { slug }, {}, { text }),
    cards: (opts) => call("cards", {}, { project: opts?.project, open: opts?.open }),
    answerCard: (id, input) => call("answerCard", { id }, {}, input),
    // Keep saved rankings made with answer delays out of the updated app's offline reads.
    workPriority: () => call("workPriority", {}, { v: 3 }),
    setFocusChoice: (id) => call("setFocusChoice", {}, {}, { id }),
    protectedFocus: () => call("protectedFocus"),
    changeFocusInterruption: (change) => call("changeFocusInterruption", {}, {}, change),
    dailyGoal: () => call("dailyGoal"),
    decisionBreak: () => call("decisionBreak"),
    changeDecisionBreak: (change) => call("changeDecisionBreak", {}, {}, change),
    offDuty: () => call("offDuty"),
    changeOffDuty: (change) => call("changeOffDuty", {}, {}, change),
    resumeStep: () => call("resumeStep"),
    rememberStep: (code, project) => call("rememberStep", {}, {}, { code, project }),
    lastLook: ({ kind, id, project }) => call("lastLook", {}, { kind, id, project }),
    keepLook: (look) => call("keepLook", {}, {}, look),
    changeDailyGoal: (change) => call("changeDailyGoal", {}, {}, change),
    dayFit: (asked) => call("dayFit", {}, { minutes: asked?.minutes, device: asked?.device, energy: asked?.energy }),
    changeDayFit: (change) => call("changeDayFit", {}, {}, change),
    sideWork: () => call("sideWork", {}),
    changeSideWork: (change) => call("changeSideWork", {}, {}, change),
    beginFocus: (input) => call("beginFocus", {}, {}, input),
    endFocus: (since, id) => call("endFocus", {}, {}, { since, id }),
    sitesWaiting: () => read<SiteWaiting[]>(`${base}${OPERATOR_API_PREFIX}${PROJECT_SITES_WAITING_PATH}`).catch((error: unknown) => {
      // An older host has no such list.
      if (error instanceof OperatorError && error.code === "not_found") return [];
      throw error;
    }),
    triage: (since) => call("triage", {}, { since }),
    addTask: (slug, oneLine) => call("addTask", { slug }, {}, { oneLine }),
    addProposal: (slug, draft) => call("addProposal", { slug }, {}, draft),
    promoteProposal: (slug, id) => call("promoteProposal", { slug, id }),
    approvePlan: (slug, id) => call("approvePlan", { slug, id }),
    startPlan: (slug, id) => call("startPlan", { slug, id }),
    movePlan: (slug, id, to, past) => call("movePlan", { slug, id }, {}, { to, past: past ?? null }),
    pausePlan: (slug, id) => call("pausePlan", { slug, id }),
    designs: (slug) => call("designs", { slug }),
    sessionsNow: () => call("sessionsNow", {}),
    allSessions: (hours) => call("allSessions", {}, { hours }),
    directSessions: () => call("directSessions"),
    watchSessions: (agent, on) => call("watchSessions", {}, {}, { agent, on }),
    linkSession: (input) => call("linkSession", {}, {}, input),
    velocity: (slug) => call("velocity", { slug }),
    portfolioVelocity: () => call("portfolioVelocity"),
    scheduledWork: () => call("scheduledWork"),
    changeSchedule: (slug, id, change) => call("changeSchedule", { slug, id }, {}, change).then(() => undefined),
    stopSchedule: (slug, id) => call("stopSchedule", { slug, id }).then(() => undefined),
    releases: () => call("releases"),
    usage: (slug) => call("usage", { slug }),
    siteCounting: () => call("siteCounting"),
    draftPlan: (slug, draft) => call("draftPlan", { slug }, {}, draft),
    revisePlan: (slug, id, revision) => call("revisePlan", { slug, id }, {}, revision),
    setPaused: (slug, paused) => call("setPaused", { slug }, {}, { paused }),
    setAutoMode: (slug, on) => call("setAutoMode", { slug }, {}, { on }),
    renameProject: (slug, title) => call("renameProject", { slug }, {}, { title }),
    updateSettings: (slug, patch) => call("updateSettings", { slug }, {}, patch),
    moveProject: (slug, input) => call("moveProject", { slug }, {}, input),
    setTheme: (slug, input) => call("setTheme", { slug }, {}, input),
    projectIcons: (slug) => call("projectIcons", { slug }),
    standingAllows: () => call("standingAllows"),
    removeStandingAllow: (id) => call("removeStandingAllow", { id }),
    portfolioSettings: () => call("portfolioSettings"),
    updatePortfolioSettings: (patch) => call("updatePortfolioSettings", {}, {}, patch),
    filingTest: () => call("filingTest"),
    startFilingTest: () => call("startFilingTest"),
    way: () => call("way"),
    loopSwitch: () => call("loopSwitch"),
    setLoop: (on) => call("setLoop", {}, {}, { on }),
    docs: (slug) => call("docs", { slug }),
    doc: (slug, path) => call("doc", { slug }, { path }),
    digest: () => call("digest"),
    // The device's own zone goes with the request: the host may keep another clock.
    brief: (opts) => call("brief", {}, { tz: opts?.timeZone ?? deviceTimeZone() }),
    seen: (input) => call("seen", {}, {}, input ?? {}),
    board: () => call("board"),
    refreshBoard: () => call("refreshBoard"),
    launchStep: (code, expectedRevision, requestKey) =>
      call("launchStep", { code }, {}, expectedRevision || requestKey ? { ...(expectedRevision ? { expectedRevision } : {}), ...(requestKey ? { requestKey } : {}) } : undefined),
    markStep: (code, patch) => call("markStep", { code }, {}, patch),
    addOwnStep: (input) => call("addOwnStep", {}, {}, input),
    setAsideSteps: (input) => call("setAsideSteps", {}, {}, input),
    bringBackSteps: (key) => call("bringBackSteps", {}, {}, { key }),
    answerAsideAsk: (key, answer) => call("answerAsideAsk", {}, {}, { key, answer }),
    setUpProject: (slug, folder) => call("setUpProject", { slug }, {}, { folder: folder ?? null }),
    artifactUrl: (cardId, file) => `${base}${artifactPath(cardId, file)}`,
    taskSession: (slug, id, attempt) => call("taskSession", { slug, id }, { attempt }),
    startTask: (slug, input) => call("startTask", { slug }, {}, input),
    stopTask: (slug, id) => call("stopTask", { slug, id }),
    raiseCard: (slug, input) => call("raiseCard", { slug }, {}, input),
    restartTask: (slug, id) => call("restartTask", { slug, id }),
    retryTask: (slug, id) => call("retryTask", { slug, id }),
    detectServices: (slug) => call("detectServices", { slug }),
    openDevService: (slug, service) => call("openDevService", { slug, service }),
    devServiceStatus: (slug, service) => call("devServiceStatus", { slug, service }),
    resumeTask: (slug, id, message) => call("resumeTask", { slug, id }, {}, { message }),
    changeTaskNote: (slug, id, note, text) => call("changeTaskNote", { slug, id, note }, {}, { text }),
    folders: (path) => call("folders", {}, { path }),
    createProject: (input) => call("createProject", {}, {}, input)
  };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function failure(res: Response, json: unknown): OperatorError {
  const body = (json && typeof json === "object" ? json : {}) as { error?: string; message?: string; launch?: OperatorError["launch"] };
  const code = (["not_found", "invalid", "conflict", "unavailable"] as const).find((c) => c === body.error);
  const launch = body.launch && (body.launch.outcome === "claimed" || body.launch.outcome === "busy") ? body.launch : undefined;
  // No error the host names (a proxy's 502, say): the host's answer was never read.
  return new OperatorError(code ?? "unavailable", body.message ?? res.statusText, code !== undefined, launch);
}
