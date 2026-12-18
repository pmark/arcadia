/** Browser OperatorSource over the host's operator API. */
import { OPERATOR_API_PREFIX, OperatorError, artifactPath, type OperatorSource } from "../contract/operator.ts";
import { ROUTES, fillPath, type RouteName } from "../contract/routes.ts";

type Query = Record<string, string | number | boolean | undefined>;

/** This device's IANA time zone, or none when the runtime can't say. */
function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

export function createHttpSource(base = ""): OperatorSource {
  async function call<T>(name: RouteName, params: Record<string, string> = {}, query: Query = {}, body?: unknown): Promise<T> {
    const def = ROUTES[name];
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined) qs.set(k, String(v));
    const url = `${base}${OPERATOR_API_PREFIX}${fillPath(def.path, params)}${qs.toString() ? `?${qs.toString()}` : ""}`;
    const signal = name === "activity" ? AbortSignal.timeout(10_000) : undefined;
    const res = await fetch(url, {
      method: def.method,
      // Every write is JSON, even with no fields: the server refuses other writes (CSRF guard).
      headers: def.method !== "GET" ? { "content-type": "application/json" } : undefined,
      body: def.method !== "GET" ? JSON.stringify(body ?? {}) : undefined,
      signal,
      // A card answer is small and may be sent as the page goes away (client/answerSoon.ts): let it outlive the page.
      keepalive: name === "answerCard"
    }).catch((error: unknown) => {
      if (signal?.aborted) throw new OperatorError("unavailable", "Activity history took too long to load.");
      throw error;
    });
    let json: { error?: string; message?: string };
    try {
      json = (await res.json()) as { error?: string; message?: string };
    } catch {
      // A success with an unreadable body is a failure, never an empty answer.
      if (res.ok) throw new OperatorError("unavailable", `Unreadable reply from ${def.path}`);
      json = {};
    }
    if (!res.ok) {
      const code = (["not_found", "invalid", "conflict", "unavailable"] as const).find((c) => c === json.error) ?? "unavailable";
      throw new OperatorError(code, json.message ?? res.statusText);
    }
    return json as T;
  }

  return {
    vision: (project) => call("vision", {}, { project }),
    saveVision: (project, input) => call("saveVision", {}, { project }, input),
    reviewSuggestion: (input) => call("reviewSuggestion", {}, {}, input),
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
    say: (slug, text) => call("say", { slug }, {}, { text }),
    cards: (opts) => call("cards", {}, { project: opts?.project, open: opts?.open }),
    answerCard: (id, input) => call("answerCard", { id }, {}, input),
    addTask: (slug, oneLine) => call("addTask", { slug }, {}, { oneLine }),
    addProposal: (slug, draft) => call("addProposal", { slug }, {}, draft),
    promoteProposal: (slug, id) => call("promoteProposal", { slug, id }),
    approvePlan: (slug, id) => call("approvePlan", { slug, id }),
    startPlan: (slug, id) => call("startPlan", { slug, id }),
    movePlan: (slug, id, to, past) => call("movePlan", { slug, id }, {}, { to, past: past ?? null }),
    pausePlan: (slug, id) => call("pausePlan", { slug, id }),
    designs: (slug) => call("designs", { slug }),
    directSessions: () => call("directSessions"),
    watchSessions: (agent, on) => call("watchSessions", {}, {}, { agent, on }),
    linkSession: (input) => call("linkSession", {}, {}, input),
    velocity: (slug) => call("velocity", { slug }),
    portfolioVelocity: () => call("portfolioVelocity"),
    draftPlan: (slug, draft) => call("draftPlan", { slug }, {}, draft),
    revisePlan: (slug, id, revision) => call("revisePlan", { slug, id }, {}, revision),
    setPaused: (slug, paused) => call("setPaused", { slug }, {}, { paused }),
    setAutoMode: (slug, on) => call("setAutoMode", { slug }, {}, { on }),
    renameProject: (slug, title) => call("renameProject", { slug }, {}, { title }),
    updateSettings: (slug, patch) => call("updateSettings", { slug }, {}, patch),
    moveProject: (slug, input) => call("moveProject", { slug }, {}, input),
    setTheme: (slug, input) => call("setTheme", { slug }, {}, input),
    standingAllows: () => call("standingAllows"),
    removeStandingAllow: (id) => call("removeStandingAllow", { id }),
    portfolioSettings: () => call("portfolioSettings"),
    updatePortfolioSettings: (patch) => call("updatePortfolioSettings", {}, {}, patch),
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
    launchStep: (code) => call("launchStep", { code }),
    markStep: (code, patch) => call("markStep", { code }, {}, patch),
    setUpProject: (slug, folder) => call("setUpProject", { slug }, {}, { folder: folder ?? null }),
    artifactUrl: (cardId, file) => `${base}${artifactPath(cardId, file)}`,
    taskSession: (slug, id, attempt) => call("taskSession", { slug, id }, { attempt }),
    startTask: (slug, input) => call("startTask", { slug }, {}, input),
    stopTask: (slug, id) => call("stopTask", { slug, id }),
    raiseCard: (slug, input) => call("raiseCard", { slug }, {}, input),
    restartTask: (slug, id) => call("restartTask", { slug, id }),
    detectServices: (slug) => call("detectServices", { slug }),
    openDevService: (slug, service) => call("openDevService", { slug, service }),
    devServiceStatus: (slug, service) => call("devServiceStatus", { slug, service }),
    resumeTask: (slug, id, message) => call("resumeTask", { slug, id }, {}, { message }),
    changeTaskNote: (slug, id, note, text) => call("changeTaskNote", { slug, id, note }, {}, { text }),
    folders: (path) => call("folders", {}, { path }),
    createProject: (input) => call("createProject", {}, {}, input)
  };
}
