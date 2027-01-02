/**
 * The operator API as one node:http request handler, so the Arcadia host can
 * mount it in its own process (no framework, no extra dependency). The route
 * table is the only place the HTTP shape of OperatorSource is written; the
 * browser client in src/client/http.ts reads the same table.
 */
import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { HEALTH_PATH, type HealthCheck } from "../src/contract/health.ts";
import { cachedHostHealth } from "./hostHealth.ts";
import { ARTIFACT_PATH, OPERATOR_API_PREFIX, OperatorError, USAGE_REPORT_PATH, type OperatorSource } from "../src/contract/operator.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import { COORDINATOR_STATUS_PATH, COORDINATOR_STREAM_PATH, START_IDEA_PATH, type CoordinatorStatus } from "../src/contract/coordinator.ts";
import type { CoordinatorChat } from "./coordinator.ts";
import {
  PAIR_ACCEPT_PATH,
  PAIR_OFFER_PATH,
  PAIR_PATH,
  PAIR_RESTORE_PATH,
  SESSION_EVENTS_PATH,
  SESSION_STATUS_PATH,
  SESSION_STREAM_PATH,
  checkPairAccept,
  checkPairForget,
  checkPairOffer,
  checkPairRestore,
  checkSessionInput,
  type PairList,
  type SessionStatus
} from "../src/contract/session.ts";
import type { SessionHub } from "./session.ts";
import { MOMENT_CLAIM_PATH } from "../src/contract/moments.ts";
import { checkMomentClaim } from "../../../src/loop/milestoneMoments.ts";
import { PR_FLOW_ACT_PATH, PR_FLOW_OFF, PR_FLOW_PATH, checkPrAct } from "../src/contract/prFlow.ts";
import type { PrFlow } from "./prFlow.ts";
import { APP_UPDATE_OFF, APP_UPDATE_PATH } from "../src/contract/appUpdate.ts";
import type { SelfRestart } from "./selfRestart.ts";
import { ASSET_ROUTE, type AssetReader } from "./workspaceAssets.ts";
import { PROJECT_ICON_PATH } from "./projectIcon.ts";
import { ASK_ROUTE_PATH, MAX_PICTURES, MAX_PICTURE_BYTES, PICTURES_PATH, checkTurnInput } from "../src/contract/ask.ts";
import type { PictureStore } from "./pictures.ts";
import type { AskRouter } from "./askRoute.ts";
import { LEARNED_ACT_PATH, LEARNED_PATH, appliesIn, checkLearnedAct, type LearnedView } from "../src/contract/learned.ts";
import type { LearnedStore } from "./learned.ts";
import { PLUGINS_PATH, PLUGINS_START_PATH, checkPluginChange, checkPluginStart, type PluginChange, type PluginStarted, type PluginStartRequest, type PluginsView, type PluginView } from "../src/contract/plugins.ts";
import { LAB_ASK_PATH, LAB_EXPERIMENTS_ON_PATH, LAB_EXPERIMENTS_PATH, LAB_GRADUATE_PATH, LAB_KEEP_PATH, LAB_ON_PATH, LAB_PATH, LAB_PREVIEW_PATH, LAB_SET_UP_PATH, checkExperimentsSwitch, checkGraduate, checkKeep, checkLabAsk, checkNewExperiment, checkPreview, checkSetUp } from "../src/contract/lab.ts";
import type { Lab } from "./lab.ts";
import { PROJECT_SITE_COVER_PREFIX, PROJECT_SITE_PATH, PROJECT_SITES_WAITING_PATH } from "../src/contract/projectSite.ts";
import type { ProjectSites } from "./publishing/projectSite.ts";
import { LAB_SITE_COVER_PREFIX, LAB_SITE_PATH, LAB_SITE_PREVIEW_PATH, LAB_SITE_PUBLISH_PATH, PAGE_ID, checkSiteChange } from "../src/contract/labSite.ts";
import type { LabIdeas } from "./labIdeas.ts";
import { LAB_IDEAS_ACT_PATH, LAB_IDEAS_PATH, LAB_IDEAS_PIC_PREFIX, LAB_IDEAS_SETTINGS_PATH, checkAddIdea, checkIdeaAct, checkIdeaName, checkIdeaSettings } from "../src/contract/labIdeas.ts";
import { LIBRARY_ROUTE, newestFirst, type LibraryView } from "../src/contract/outputs.ts";
import type { OutputLedger } from "./library.ts";
import { DRAFTS_CONSENT_PATH, DRAFTS_PATH, DRAFTS_STREAM_PATH, DRAFTS_SUBMIT_PATH, DRAFTS_WHY_PATH, checkDraftConsent, checkDraftSubmit } from "../src/contract/drafts.ts";
import { DraftRefusal, type ProjectDrafts } from "../../../src/loop/drafts.ts";
import { createDraftStreams, draftWhy, type DraftStreams } from "./draftStream.ts";

import { ACTIVATION_IDENTITY_HINT, ACTIVATIONS_PATH } from "../src/contract/governedActivation.ts";
import type { GovernedActivations } from "./governedActivation.ts";
import { HEAR_PATH, MAX_HEAR_BYTES, MAX_SPEECH_CHARS, SPEECH_PATH } from "../src/contract/speech.ts";
import type { LocalSpeech } from "./speech.ts";
import type { HostEars } from "./hear.ts";

const MAX_BODY = 64 * 1024;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export interface OperatorHandlerOptions {
  /**
   * Host names (without port) the API answers to. Default: loopback only, so a
   * DNS-rebinding page can't reach it. Names given here are added to the
   * loopback names (e.g. the host's tailnet name), compared case-insensitively.
   */
  allowedHosts?: string[];
  governedActivations?: GovernedActivations;
  authenticateActivation?: (req: IncomingMessage) => boolean;
  /** Plain words for why approval can't be pressed on this host at all (e.g. no operator login configured). */
  activationSetup?: string | null;
  /** The live coordinator conversation. Absent (the default), the room uses the plain say verb. */
  coordinator?: CoordinatorChat;
  /** The shared multi-device session. Absent (the default), the session routes answer that it is off. */
  session?: SessionHub;
  /** The PR flow (ARCADIA_PR_FLOW=1). Absent (the default), GET /prs answers that it is off. */
  prFlow?: PrFlow;
  /** The app's Update press; absent unless it runs under the restarting supervisor. */
  appUpdate?: Pick<SelfRestart, "view" | "update">;
  /** Workspace assets (GET /assets/<project>/<key>). Absent, that route answers not found. */
  assets?: AssetReader;
  /** Pictures pasted into a conversation (pictures.ts). Absent, POST /projects/<slug>/pictures answers that they are off. */
  pictures?: PictureStore;
  /** Works out which Project and item a message is about (askRoute.ts). Absent, POST /ask/route answers that it is off. */
  askRouter?: AskRouter;
  /** This host's plugins (src/loop/plugins.ts). Absent, GET /plugins answers that they are off; without start, nothing can be started from one. */
  plugins?: { list(): PluginView[]; change(change: PluginChange): PluginView[]; start?(request: PluginStartRequest): Promise<PluginStarted> };
  /** What Arcadia has learned (learned.ts). Absent, GET /learned answers that it is off. */
  learned?: LearnedStore;
  /** The Lab of quick experiments (lab.ts). Absent, GET /lab answers that it is off. */
  lab?: Lab;
  /** Any Project's site: its settings, Preview and Publish (publishing/projectSite.ts). Absent, the route answers that it is off. */
  sites?: ProjectSites;
  /** The Lab's idea board (labIdeas.ts). */
  labIdeas?: LabIdeas;
  /** The Library ledger in the workspace asset store (library.ts). Absent, GET /projects/<slug>/library answers that it is off. */
  library?: Pick<OutputLedger, "read">;
  /** The workspace backup's line on the Health page. Absent, the page doesn't mention it. */
  backupHealth?: () => HealthCheck;
  /** Each Project's shared draft (src/loop/drafts.ts). Absent, the /drafts routes answer that drafts are off. */
  drafts?: Pick<ProjectDrafts, "context" | "submit" | "setConsent" | "stamp">;
  /** How often a live draft stream looks for a change (draftStream.ts); 100 ms by default. */
  draftStreamIntervalMs?: number;
  /** The Project that is Arcadia itself (its Learned view also shows Arcadia's problems). */
  selfSlug?: string;
  /** Arcadia's own voice (speech.ts). Absent, POST /speech answers that it is off and the app uses the device's voice. */
  speech?: LocalSpeech;
  /** The host's ears for the voice menu (hear.ts). Absent, POST /hear answers that it is off and the app listens only where the browser can. */
  ears?: HostEars;
}

/** One picture, base64 in JSON: about 4/3 of its bytes. */
const MAX_PICTURE_BODY = Math.ceil((MAX_PICTURE_BYTES * 4) / 3) + 1024;

const MAX_SAY = 4000;

/**
 * Never throws and never rejects: an error becomes a response, so a bad
 * request can't take down the host process that mounts this.
 */
export function createOperatorHandler(source: OperatorSource, opts: OperatorHandlerOptions = {}) {
  const hosts = new Set([...LOOPBACK, ...(opts.allowedHosts ?? []).map((h) => h.toLowerCase())]);
  let draftStreams: DraftStreams | null = null;
  return async function handle(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> {
    try {
      await route(req, res, next);
    } catch (error) {
      if (!res.headersSent) send(res, 500, { error: "internal", message: error instanceof Error ? error.message : String(error) });
      else res.end();
    }
  };

  async function route(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://local");
    } catch {
      return send(res, 400, { error: "invalid", message: "Malformed request target" });
    }
    if (!url.pathname.startsWith(OPERATOR_API_PREFIX + "/")) {
      if (next) return next();
      return send(res, 404, { error: "not_found", message: "Not an operator API path" });
    }
    const refusal = crossSite(req, hosts);
    if (refusal) return send(res, 403, { error: "forbidden", message: refusal });
    const path = url.pathname.slice(OPERATOR_API_PREFIX.length);
    try {
      if (req.method === "GET" && path === HEALTH_PATH) {
        const health = await cachedHostHealth();
        return send(res, 200, opts.backupHealth ? { ...health, access: [opts.backupHealth(), ...health.access] } : health);
      }
      if (req.method === "GET" && path === COORDINATOR_STATUS_PATH) {
        const status: CoordinatorStatus = opts.coordinator?.status() ?? { live: false, persona: null };
        return send(res, 200, status.live ? { ...status, ...(opts.pictures ? { pictures: true } : {}), ...(opts.askRouter ? { route: true } : {}) } : status);
      }
      if (path === SESSION_STATUS_PATH || path === SESSION_STREAM_PATH || path === SESSION_EVENTS_PATH) {
        if (req.method === "GET" && path === SESSION_STATUS_PATH) {
          const status: SessionStatus = { live: !!opts.session };
          return send(res, 200, status);
        }
        if (!opts.session) return send(res, 503, { error: "unavailable", message: "The shared session is off on this host" });
        if (req.method === "GET" && path === SESSION_STREAM_PATH) {
          const device = url.searchParams.get("device") ?? "";
          const role = url.searchParams.get("role");
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(device) || (role !== "stage" && role !== "remote")) throw new OperatorError("invalid", "device and role (stage or remote) are required");
          return opts.session.stream(req, res, { device, role });
        }
        if (req.method === "POST" && path === SESSION_EVENTS_PATH) {
          const input = checkSessionInput(await readJson(req));
          if (typeof input === "string") throw new OperatorError("invalid", input);
          return send(res, 200, opts.session.publish(input));
        }
        return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
      }
      if (path === PAIR_PATH || path.startsWith(PAIR_PATH + "/")) {
        // Pairing (docs/design/two-screen/README.md §7): routing between the operator's own devices, never a credential.
        if (!opts.session) return send(res, 503, { error: "unavailable", message: "Pairing needs the shared session, which is off on this host" });
        const hub = opts.session;
        {
          if (req.method === "GET" && path === PAIR_PATH) return send(res, 200, { pairs: hub.pairs() } satisfies PairList);
          if (req.method === "POST" && path === PAIR_OFFER_PATH) {
            const input = checkPairOffer(await readJson(req));
            if (typeof input === "string") throw new OperatorError("invalid", input);
            return send(res, 200, hub.offer(input));
          }
          if (req.method === "POST" && path === PAIR_ACCEPT_PATH) {
            const input = checkPairAccept(await readJson(req));
            if (typeof input === "string") throw new OperatorError("invalid", input);
            return send(res, 200, { pair: hub.accept(input.code, { device: input.device, name: input.name }) });
          }
          if (req.method === "POST" && path === PAIR_RESTORE_PATH) {
            const input = checkPairRestore(await readJson(req));
            if (typeof input === "string") throw new OperatorError("invalid", input);
            return send(res, 200, { pair: hub.restore(input) });
          }
          const one = /^\/pair\/([A-Za-z0-9_-]{1,64})$/.exec(path);
          if (req.method === "DELETE" && one) {
            const input = checkPairForget(await readJson(req));
            if (typeof input === "string") throw new OperatorError("invalid", input);
            return send(res, 200, { pairs: hub.forget(one[1], input.device) } satisfies PairList);
          }
          return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        }
      }
      if (path === MOMENT_CLAIM_PATH) {
        // REQ-11: pairing and presence come from the hub, never from the screen that asks. Presence proves no claim.
        if (req.method !== "POST") return send(res, 405, { error: "invalid", message: "Use POST" });
        const input = checkMomentClaim(await readJson(req));
        if (typeof input === "string") throw new OperatorError("invalid", input);
        const pairs = opts.session?.pairs() ?? [];
        const present = new Set((opts.session?.devices() ?? []).map((d) => d.id));
        const preferred = pairs.some((p) => p.stage.device === input.device);
        const preferredPresent = pairs.some((p) => p.stage.device !== input.device && present.has(p.stage.device));
        if (!source.claimMoment) return send(res, 200, { status: "recap-only", win: input.win, reason: "unavailable" });
        return send(res, 200, await source.claimMoment(input, { preferred, preferredPresent }));
      }
      if (path === ACTIVATIONS_PATH) {
        if (!opts.governedActivations) return send(res, 200, { items: [], canApprove: false, unavailable: "Governed activations are unavailable" });
        const authenticated = opts.authenticateActivation?.(req) === true;
        if (req.method === "GET") return send(res, 200, { ...opts.governedActivations.list(), canApprove: authenticated, unavailable: authenticated ? null : opts.activationSetup || ACTIVATION_IDENTITY_HINT });
        if (req.method === "POST") {
          if (!req.headers.origin) return send(res, 403, { error: "forbidden", message: "An explicit same-origin browser press is required" });
          if (!authenticated) return send(res, 403, { error: "forbidden", message: "Verified operator authentication and same-origin HTTPS press required" });
          return send(res, 200, await opts.governedActivations.approve(await readJson(req)));
        }
        return send(res, 405, { error: "invalid", message: "Use GET or POST" });
      }
      if (path === APP_UPDATE_PATH && (req.method === "GET" || req.method === "POST")) {
        if (!opts.appUpdate) return send(res, 200, APP_UPDATE_OFF);
        return send(res, 200, req.method === "POST" ? await opts.appUpdate.update() : await opts.appUpdate.view());
      }
      if (path === HEAR_PATH) {
        if (req.method !== "POST") return send(res, 405, { error: "invalid", message: "Use POST" });
        if (!opts.ears) return send(res, 503, { error: "unavailable", message: "Listening is off on this host: set ARCADIA_TRANSCRIBE_CMD" });
        // Base64 in JSON is about four thirds of the audio's size.
        const body = (await readJson(req, Math.ceil((MAX_HEAR_BYTES * 4) / 3) + 1024)) as Record<string, unknown> | null;
        const type = typeof body?.type === "string" ? body.type : "";
        const audio = Buffer.from(typeof body?.audio === "string" ? body.audio : "", "base64");
        return send(res, 200, { words: await opts.ears.hear(audio, type) });
      }
      if (path === SPEECH_PATH) {
        if (req.method !== "POST") return send(res, 405, { error: "invalid", message: "Use POST" });
        if (!opts.speech) return send(res, 503, { error: "unavailable", message: "Arcadia's voice is off on this host" });
        const body = (await readJson(req)) as Record<string, unknown> | null;
        const text = typeof body?.text === "string" ? body.text : "";
        if (!text.trim()) throw new OperatorError("invalid", "text is required");
        if (text.length > MAX_SPEECH_CHARS * 2) throw new OperatorError("invalid", "text is too long");
        let audio;
        try {
          audio = await opts.speech.speak(text);
        } catch (error) {
          // 503 means "the voice is off here"; a voice that is on but failed is a 502, so the app can say so.
          if (error instanceof OperatorError && error.code === "unavailable") return send(res, 502, { error: "failed", message: error.message });
          throw error;
        }
        res.statusCode = 200;
        res.setHeader("content-type", audio.type);
        res.setHeader("content-length", String(audio.bytes.byteLength));
        res.setHeader("cache-control", "no-store");
        res.end(audio.bytes);
        return;
      }
      if (req.method === "GET" && path === PR_FLOW_PATH) return send(res, 200, opts.prFlow?.view() ?? PR_FLOW_OFF);
      if (req.method === "POST" && path === PR_FLOW_ACT_PATH) {
        if (!opts.prFlow) return send(res, 503, { error: "unavailable", message: "The PR flow is off on this host" });
        const input = checkPrAct(await readJson(req));
        if (typeof input === "string") throw new OperatorError("invalid", input);
        return send(res, 200, await opts.prFlow.act(input));
      }
      const idea = req.method === "POST" ? START_IDEA_PATH.exec(path) : null;
      if (idea) {
        if (!opts.coordinator?.startIdea) throw new OperatorError("unavailable", "Starting work is off on this host.");
        let slug: string, messageId: string;
        try {
          slug = decodeURIComponent(idea[1]);
          messageId = decodeURIComponent(idea[2]);
        } catch {
          throw new OperatorError("invalid", "This Start link is invalid.");
        }
        return send(res, 200, await opts.coordinator.startIdea(slug, messageId));
      }
      const streamed = req.method === "POST" ? COORDINATOR_STREAM_PATH.exec(path) : null;
      if (streamed) {
        if (!opts.coordinator) return send(res, 503, { error: "unavailable", message: "The live coordinator is off on this host" });
        const input = checkTurnInput(await readJson(req), MAX_SAY);
        if (typeof input === "string") throw new OperatorError("invalid", input);
        return await opts.coordinator.stream(decodeURIComponent(streamed[1]), input, req, res);
      }
      if (req.method === "POST" && path === PICTURES_PATH) {
        if (!opts.pictures) return send(res, 503, { error: "unavailable", message: "Pictures are off on this host: it has no workspace asset store." });
        const body = (await readJson(req, MAX_PICTURE_BODY)) as Record<string, unknown> | null;
        if (typeof body?.type !== "string" || typeof body?.data !== "string") throw new OperatorError("invalid", "type and data (base64) are required");
        return send(res, 200, opts.pictures.hold(body.type, Buffer.from(body.data, "base64")));
      }
      if (req.method === "POST" && path === ASK_ROUTE_PATH) {
        if (!opts.askRouter) return send(res, 503, { error: "unavailable", message: "Working out the Project is off on this host." });
        const body = (await readJson(req)) as Record<string, unknown> | null;
        const text = typeof body?.text === "string" ? body.text : "";
        if (text.length > MAX_SAY) throw new OperatorError("invalid", "text is too long");
        const pictures = Array.isArray(body?.pictures) ? body.pictures.filter((p): p is string => typeof p === "string") : [];
        if (pictures.length > MAX_PICTURES) throw new OperatorError("invalid", `At most ${MAX_PICTURES} pictures`);
        if (!text.trim() && pictures.length === 0) throw new OperatorError("invalid", "Say something or add a picture");
        return send(res, 200, await opts.askRouter.route({ text, pictures }));
      }
      if (path === PLUGINS_PATH || path === PLUGINS_START_PATH) {
        const plugins = opts.plugins;
        if (!plugins) return send(res, 503, { error: "unavailable", message: "This host's loop has no plugins yet; update the Arcadia checkout." });
        const view = (list: PluginView[]): PluginsView => ({ plugins: list, canStart: !!plugins.start, canChange: opts.authenticateActivation?.(req) === true });
        if (req.method === "GET" && path === PLUGINS_PATH) {
          try {
            return send(res, 200, view(plugins.list()));
          } catch (error) {
            throw new OperatorError("conflict", error instanceof Error ? error.message : String(error)); // it says how to put it right
          }
        }
        if (req.method !== "POST") return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        // A press in the app: a page always sends its Origin (crossSite has checked it is this one). A change needs the
        // verified operator too, as Plan approvals do, because it reaches every later worker.
        if (!req.headers.origin) return send(res, 403, { error: "forbidden", message: "Change plugins from the Plugins page, or with arcadia loop plugin in your terminal." });
        const body = await readJson(req);
        const input = path === PLUGINS_PATH ? checkPluginChange(body) : checkPluginStart(body);
        if (typeof input === "string") throw new OperatorError("invalid", input);
        if ("op" in input && opts.authenticateActivation?.(req) !== true) {
          return send(res, 403, { error: "forbidden", message: `Only the verified operator can change plugins. Use the signed-in Tailnet app, or run arcadia loop plugin ${input.op} ${input.op === "add" ? "<folder>" : input.id} in your terminal.` });
        }
        try {
          if ("op" in input) return send(res, 200, view(plugins.change(input)));
          if (!plugins.start) throw new OperatorError("unavailable", "Starting work from the app is off on this host.");
          return send(res, 200, await plugins.start(input));
        } catch (error) {
          // The loop's refusals (a file that isn't a plugin, a rail, a cap) are the operator's to read, word for word.
          throw error instanceof OperatorError ? error : new OperatorError("conflict", error instanceof Error ? error.message : String(error));
        }
      }
      if (path === LEARNED_PATH || path === LEARNED_ACT_PATH) {
        if (!opts.learned) return send(res, 503, { error: "unavailable", message: "Learning is off on this host" });
        if (req.method === "GET" && path === LEARNED_PATH) {
          const project = url.searchParams.get("project");
          const all = opts.learned.all();
          const view: LearnedView = { learnings: project ? all.filter((l) => appliesIn(l, project, opts.selfSlug)) : all, at: new Date().toISOString() };
          return send(res, 200, view);
        }
        if (req.method === "POST" && path === LEARNED_ACT_PATH) {
          const input = checkLearnedAct(await readJson(req));
          if (typeof input === "string") throw new OperatorError("invalid", input);
          try {
            return send(res, 200, opts.learned.act(input, "operator"));
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // A busy or unreadable file is the host's trouble, not a bad request.
            const code = /^No learning/.test(message) ? "not_found" : /locked by another process|isn't a learned file|JSON|EACCES|ENOSPC/.test(message) ? "unavailable" : "invalid";
            throw new OperatorError(code, message);
          }
        }
        return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
      }
      if (path === DRAFTS_PATH || path === DRAFTS_SUBMIT_PATH || path === DRAFTS_CONSENT_PATH || path === DRAFTS_STREAM_PATH || path === DRAFTS_WHY_PATH) {
        if (!opts.drafts) return send(res, 503, { error: "unavailable", message: "Drafts are off on this host" });
        const drafts = opts.drafts;
        try {
          if (req.method === "GET" && path === DRAFTS_STREAM_PATH) {
            const project = url.searchParams.get("project") ?? "";
            const last = req.headers["last-event-id"] ?? url.searchParams.get("since");
            const lastId = typeof last === "string" && /^\d+$/.test(last) ? Number(last) : null;
            draftStreams ??= createDraftStreams(drafts, { intervalMs: opts.draftStreamIntervalMs });
            return draftStreams.serve(project, lastId, req, res);
          }
          if (req.method === "GET" && path === DRAFTS_WHY_PATH) {
            const project = url.searchParams.get("project") ?? "";
            const item = url.searchParams.get("item") ?? "";
            return send(res, 200, await draftWhy(drafts, source, project, item));
          }
          if (req.method === "GET" && path === DRAFTS_PATH) {
            const project = url.searchParams.get("project") ?? "";
            const since = url.searchParams.get("since");
            if (since !== null && !/^\d+$/.test(since)) throw new OperatorError("invalid", "since must be a revision number");
            return send(res, 200, drafts.context(project, since === null ? null : Number(since)));
          }
          if (req.method === "POST" && path === DRAFTS_SUBMIT_PATH) {
            const input = checkDraftSubmit(await readJson(req));
            if (typeof input === "string") throw new OperatorError("invalid", input);
            return send(res, 200, drafts.submit(input.project, input.input));
          }
          if (req.method === "POST" && path === DRAFTS_CONSENT_PATH) {
            if (!req.headers.origin || opts.authenticateActivation?.(req) !== true) {
              return send(res, 403, { error: "forbidden", message: "Only the verified operator can change capture consent. Use the signed-in Tailnet app or your terminal." });
            }
            const input = checkDraftConsent(await readJson(req));
            if (typeof input === "string") throw new OperatorError("invalid", input);
            return send(res, 200, drafts.setConsent(input.project, input.scope, input.state, "operator-app", input.first));
          }
        } catch (error) {
          if (error instanceof DraftRefusal) {
            const code = error.code === "unknown-project" ? "not_found" : error.code === "invalid" || error.code === "ambiguous-project" ? "invalid" : "conflict";
            return send(res, { not_found: 404, invalid: 400, conflict: 409 }[code], { error: code, refusal: error.code, message: error.message });
          }
          if (error instanceof Error && /^Invalid project slug/.test(error.message)) throw new OperatorError("invalid", error.message);
          throw error;
        }
        return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
      }
      if (path === LAB_IDEAS_PATH || path === LAB_IDEAS_ACT_PATH || path === LAB_IDEAS_SETTINGS_PATH || path.startsWith(LAB_IDEAS_PIC_PREFIX)) {
        const ideas = opts.labIdeas;
        if (!ideas) return send(res, 503, { error: "unavailable", message: "The Lab's idea board is off on this host" });
        const check = <T,>(input: T | string): T => {
          if (typeof input === "string") throw new OperatorError("invalid", input);
          return input;
        };
        if (req.method === "GET" && path.startsWith(LAB_IDEAS_PIC_PREFIX)) {
          let picName: string;
          try {
            picName = decodeURIComponent(path.slice(LAB_IDEAS_PIC_PREFIX.length));
          } catch {
            picName = "";
          }
          const pic = picName ? ideas.picture(picName) : null;
          if (!pic) return send(res, 404, { error: "not_found", message: "No such picture on a board" });
          res.statusCode = 200;
          res.setHeader("content-type", pic.type);
          res.setHeader("cache-control", "private, max-age=86400, immutable");
          res.setHeader("x-content-type-options", "nosniff");
          return void res.end(pic.bytes);
        }
        if (req.method === "GET" && path === LAB_IDEAS_PATH) return send(res, 200, await ideas.view(check(checkIdeaName(url.searchParams.get("name"))).name));
        if (req.method === "GET" && path === LAB_IDEAS_SETTINGS_PATH) return send(res, 200, ideas.settings());
        if (req.method !== "POST" || path.startsWith(LAB_IDEAS_PIC_PREFIX)) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        const body = await readJson(req);
        if (path === LAB_IDEAS_PATH) return send(res, 200, await ideas.add(check(checkAddIdea(body))));
        if (path === LAB_IDEAS_ACT_PATH) return send(res, 200, await ideas.act(check(checkIdeaAct(body))));
        return send(res, 200, ideas.settings(check(checkIdeaSettings(body))));
      }
      if (path.startsWith(PROJECT_SITE_COVER_PREFIX) && req.method === "GET") {
        const [slug, piece, extra] = path.slice(PROJECT_SITE_COVER_PREFIX.length).split("/");
        const cover = piece && extra === undefined ? opts.sites?.pieceCover(slug, piece) : null;
        if (!cover) return send(res, 404, { error: "not_found", message: "That piece has no picture." });
        res.setHeader("content-type", cover.type);
        res.setHeader("cache-control", "private, max-age=86400");
        res.setHeader("x-content-type-options", "nosniff");
        return void res.end(cover.bytes);
      }
      if (path === PROJECT_SITES_WAITING_PATH && req.method === "GET") return send(res, 200, opts.sites?.waiting() ?? []);
      if (path === PROJECT_SITE_PATH) {
        if (!opts.sites) return send(res, 503, { error: "unavailable", message: "Site publishing is off on this host" });
        if (req.method !== "POST") return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        const body = (await readJson(req)) as Record<string, unknown> | null;
        const slug = typeof body?.project === "string" ? body.project : "";
        if (!body || !slug) throw new OperatorError("invalid", "Say which project's site.");
        if (body.op === "open") return send(res, 200, await opts.sites.open(slug));
        if (body.op === "open-pieces") return send(res, 200, await opts.sites.openPieces(slug));
        // Saving says what every later merge builds on this host; Preview runs that build now; Publish sends it.
        // All three are the verified operator's own presses in the app, never an agent's or a plan's. A merge only
        // gets its preview built (publishing/projectSite.ts watch); it never publishes.
        if (!req.headers.origin || req.headers["sec-fetch-site"] !== "same-origin" || opts.authenticateActivation?.(req) !== true) {
          return send(res, 403, { error: "forbidden", message: "Open the project's Site over your Operator app's Tailscale address to do this as the verified operator." });
        }
        if (body.op === "save") return send(res, 200, await opts.sites.save(slug, body.settings));
        if (body.op === "change-pieces") {
          const change = checkSiteChange(body.change);
          if (typeof change === "string") throw new OperatorError("invalid", change);
          return send(res, 200, await opts.sites.changePieces(slug, change));
        }
        if (body.op === "reset-pieces") return send(res, 200, await opts.sites.resetPieces(slug));
        if (body.op === "preview") return send(res, 200, await opts.sites.preview(slug));
        if (body.op === "publish" && typeof body.build === "string" && typeof body.press === "string") return send(res, 200, await opts.sites.publish(slug, { build: body.build, press: body.press }));
        throw new OperatorError("invalid", "Unknown request for this project's Site page.");
      }
      if (path === LAB_SITE_PATH || path === LAB_SITE_PREVIEW_PATH || path === LAB_SITE_PUBLISH_PATH || path.startsWith(LAB_SITE_COVER_PREFIX)) {
        if (!opts.lab) return send(res, 503, { error: "unavailable", message: "The Lab is off on this host" });
        if (path === LAB_SITE_PUBLISH_PATH && req.method === "POST") {
          if (!req.headers.origin || req.headers["sec-fetch-site"] !== "same-origin" || opts.authenticateActivation?.(req) !== true) {
            return send(res, 403, { error: "forbidden", message: "Open Your site over your Operator app's Tailscale address to publish as the verified operator." });
          }
          const body = (await readJson(req)) as Record<string, unknown> | null;
          try {
            if (body?.op === "review" && typeof body.address === "string" && (body.preview === undefined || typeof body.preview === "string")) {
              return send(res, 200, await opts.lab.reviewPublish({ address: body.address, preview: body.preview }));
            }
            if (body?.op === "confirm" && typeof body.confirmation === "string") return send(res, 200, await opts.lab.confirmPublish(body.confirmation));
            throw new OperatorError("invalid", "Review your site's changes before confirming Publish.");
          } catch (error) {
            if (error instanceof OperatorError) throw error;
            throw new OperatorError("unavailable", "Publish couldn't read the Lab or its saved preview on this host.");
          }
        }
        if (req.method === "POST" && path === LAB_SITE_PREVIEW_PATH) return send(res, 200, await opts.lab.sitePreview());
        if (req.method === "GET" && path.startsWith(LAB_SITE_COVER_PREFIX)) {
          const piece = path.slice(LAB_SITE_COVER_PREFIX.length);
          const cover = PAGE_ID.test(piece) ? await opts.lab.siteCover(piece) : null;
          if (!cover) return send(res, 404, { error: "not_found", message: "That piece has no picture: it shows its title card." });
          res.setHeader("content-type", cover.type);
          res.setHeader("cache-control", "private, max-age=86400");
          res.setHeader("x-content-type-options", "nosniff");
          return void res.end(cover.bytes);
        }
        if (req.method !== "POST" || path !== LAB_SITE_PATH) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        // An empty body opens Your site (bringing a Lab made earlier up to date); anything else is one change.
        const body = (await readJson(req)) as Record<string, unknown> | null;
        if (!body || body.op === undefined) return send(res, 200, await opts.lab.site());
        const change = checkSiteChange(body);
        if (typeof change === "string") throw new OperatorError("invalid", change);
        return send(res, 200, await opts.lab.changeSite(change));
      }
      if (path === LAB_PATH || path === LAB_ON_PATH || path === LAB_SET_UP_PATH || path === LAB_EXPERIMENTS_PATH || path === LAB_GRADUATE_PATH || path === LAB_PREVIEW_PATH || path === LAB_ASK_PATH || path === LAB_EXPERIMENTS_ON_PATH || path === LAB_KEEP_PATH) {
        if (!opts.lab) return send(res, 503, { error: "unavailable", message: "The Lab is off on this host" });
        // Whether to show the Lab in the app's menus: cheap, with no look at git or GitHub.
        if (req.method === "GET" && path === LAB_ON_PATH) return send(res, 200, { on: true });
        if (req.method === "GET" && path === LAB_PATH) return send(res, 200, await opts.lab.view());
        // A project's experiments, refused while its Experiments are off.
        if (req.method === "GET" && path === LAB_EXPERIMENTS_PATH) return send(res, 200, { experiments: await opts.lab.experiments(url.searchParams.get("project") ?? "") });
        // A project's Experiments switch: what it is, and why it can't be on.
        if (req.method === "GET" && path === LAB_EXPERIMENTS_ON_PATH) return send(res, 200, await opts.lab.experimentsState(url.searchParams.get("project") ?? ""));
        if (path === LAB_ON_PATH) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        if (req.method !== "POST" || path === LAB_PATH) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
        const body = await readJson(req);
        const check = <T,>(input: T | string): T => {
          if (typeof input === "string") throw new OperatorError("invalid", input);
          return input;
        };
        if (path === LAB_SET_UP_PATH) return send(res, 200, await opts.lab.setUp(check(checkSetUp(body))));
        if (path === LAB_EXPERIMENTS_PATH) return send(res, 200, await opts.lab.newExperiment(check(checkNewExperiment(body))));
        if (path === LAB_PREVIEW_PATH) return send(res, 200, await opts.lab.preview(check(checkPreview(body))));
        if (path === LAB_ASK_PATH) return send(res, 200, await opts.lab.ask(check(checkLabAsk(body))));
        if (path === LAB_EXPERIMENTS_ON_PATH) return send(res, 200, await opts.lab.switchExperiments(check(checkExperimentsSwitch(body))));
        if (path === LAB_KEEP_PATH) return send(res, 200, await opts.lab.keep(check(checkKeep(body))));
        return send(res, 200, await opts.lab.graduate(check(checkGraduate(body))));
      }
      const icon = req.method === "GET" ? PROJECT_ICON_PATH.exec(path) : null;
      if (icon) return await sendProjectIcon(res, source, icon[1], url.searchParams.get("path"), url.searchParams.has("v"));
      const usageReport = req.method === "GET" ? USAGE_REPORT_PATH.exec(path) : null;
      if (usageReport) return await sendUsageReport(res, source, usageReport[1]);
      const asset = req.method === "GET" ? ASSET_ROUTE.exec(path) : null;
      if (asset) return sendAsset(res, opts.assets, asset[1], decodeURIComponent(asset[2]));
      const library = req.method === "GET" ? LIBRARY_ROUTE.exec(path) : null;
      if (library) {
        // The workspace asset store only: never git, never a model.
        if (!opts.library) return send(res, 503, { error: "unavailable", message: "The Library is off on this host: it has no workspace asset store." });
        const view: LibraryView = { items: newestFirst(opts.library.read(library[1])), at: new Date().toISOString() };
        return send(res, 200, view);
      }
      const picture = req.method === "GET" ? ARTIFACT_PATH.exec(path) : null;
      if (picture) return await sendArtifact(res, source, decodeURIComponent(picture[1]), decodeURIComponent(picture[2]));
      const hit = matchRoute(req.method ?? "GET", path);
      if (!hit) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
      const body = req.method === "POST" || req.method === "DELETE" ? await readJson(req) : undefined;
      if (hit.name === "addThread" && typeof (body as { messageId?: unknown } | null)?.messageId === "string" && opts.coordinator?.answering?.(hit.params.slug)) {
        throw new OperatorError("conflict", "Wait for the coordinator’s reply, then move the message.");
      }
      if (hit.name === "moveMessage") {
        const to = (body as { to?: unknown } | null)?.to;
        if (opts.coordinator?.answering?.(hit.params.slug) || (typeof to === "string" && opts.coordinator?.answering?.(to))) {
          throw new OperatorError("conflict", "Wait for the coordinator’s reply, then move the message.");
        }
      }
      const result = await ROUTES[hit.name].call(source, hit.params, url.searchParams, body);
      send(res, 200, result);
    } catch (error) {
      if (error instanceof URIError) return send(res, 400, { error: "invalid", message: "Malformed URL" });
      if (res.headersSent) return void res.end();
      if (error instanceof OperatorError) {
        const status = { not_found: 404, invalid: 400, conflict: 409, unavailable: 503 }[error.code];
        return send(res, status, { error: error.code, message: error.message, ...(error.launch ? { launch: error.launch } : {}) });
      }
      send(res, 500, { error: "internal", message: error instanceof Error ? error.message : String(error) });
    }
  }
}

/** The Host header names this server (loopback or an allowed name): the DNS-rebinding half of the guard. */
export function hostAllowed(req: IncomingMessage, allowedHosts: string[] = []): boolean {
  const host = (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
  return LOOPBACK.has(host) || allowedHosts.some((h) => h.toLowerCase() === host);
}

/**
 * CSRF and DNS-rebinding guard. A write must be JSON (which a cross-site
 * page can only send after a CORS preflight this server never grants), a
 * browser Origin must be this server's own, and Host must be allowed.
 */
function crossSite(req: IncomingMessage, hosts: Set<string>): string | null {
  const host = (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (!hosts.has(host)) return `Host ${host || "(none)"} is not allowed`;
  const origin = req.headers.origin;
  if (origin) {
    try {
      // Compare canonical authorities: case and the scheme's default port do not matter.
      const o = new URL(origin);
      if (o.host !== new URL(`${o.protocol}//${req.headers.host ?? ""}`).host) return "Cross-origin requests are refused";
    } catch {
      return "Bad Origin";
    }
  }
  if ((req.method === "POST" || req.method === "DELETE") && !(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return "Writes must be application/json";
  }
  return null;
}

/**
 * A card's picture. Only a file the card names is served (the source checks).
 * The sandbox policy keeps an SVG opened on its own from running anything
 * in the app's origin; nosniff keeps the type what the loop said it is.
 */
async function sendArtifact(res: ServerResponse, source: OperatorSource, cardId: string, file: string): Promise<void> {
  const found = source.readArtifact ? await source.readArtifact(cardId, file) : null;
  if (!found) return send(res, 404, { error: "not_found", message: "No such picture on that card" });
  res.statusCode = 200;
  res.setHeader("content-type", found.type);
  res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("cache-control", "private, max-age=300");
  res.end(found.bytes);
}

/**
 * A Project's own icon (projectIcon.ts): an image file inside its folder,
 * never one outside it. Same guards as a card picture, so an SVG opened on
 * its own can't run in the app's origin. An address with `v` names one
 * version of the file, so the browser may keep it for a day.
 */
async function sendProjectIcon(res: ServerResponse, source: OperatorSource, slug: string, path: string | null, versioned: boolean): Promise<void> {
  const found = source.readProjectIcon ? await source.readProjectIcon(slug, path) : null;
  if (!found) return send(res, 404, { error: "not_found", message: "This project has no such icon" });
  res.statusCode = 200;
  res.setHeader("content-type", found.type);
  res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("cache-control", versioned ? "private, max-age=86400" : "private, max-age=300");
  res.end(found.bytes);
}

/**
 * A Project's latest full daily report: the HTML the host's analytics job
 * wrote beside its data. It runs nothing and loads nothing in the app's
 * origin (sandboxed, no scripts, no images or fetches), and is never cached.
 */
async function sendUsageReport(res: ServerResponse, source: OperatorSource, slug: string): Promise<void> {
  const bytes = source.readUsageReport ? await source.readUsageReport(slug) : null;
  if (!bytes) return send(res, 404, { error: "not_found", message: "This product has no full daily report on this host." });
  res.statusCode = 200;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("cache-control", "private, no-store");
  res.end(bytes);
}

/**
 * A workspace asset (docs/assets.md). Same guards as a card picture: an SVG
 * opened on its own can't run in the app's origin, and the type stays what
 * the extension says.
 */
function sendAsset(res: ServerResponse, assets: AssetReader | undefined, project: string, key: string): void {
  const found = assets?.read(project, key) ?? null;
  if (!found) return send(res, 404, { error: "not_found", message: "No such workspace asset" });
  res.statusCode = 200;
  res.setHeader("content-type", found.type);
  res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("cache-control", "private, max-age=300");
  res.end(found.bytes);
}

/** Bodies at least this big go gzipped to a client that takes it: a Project's record is over a megabyte of JSON. */
export const GZIP_MIN_BYTES = 8 * 1024;

/**
 * A JSON answer. A read (GET 200) carries an ETag, the hash of its body, and
 * answers 304 with no body when the app already holds that exact body
 * (If-None-Match): the app polls every read every 15 seconds, and most of
 * the time nothing changed. A big body is gzipped. `no-store` stays: the
 * app keeps its own copy (client/http.ts), so nothing lands in a browser cache.
 */
function send(res: ServerResponse, status: number, value: unknown): void {
  const req = (res as ServerResponse & { req?: IncomingMessage }).req;
  const text = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  if (status === 200 && req?.method === "GET") {
    const tag = `"${createHash("sha1").update(text).digest("base64url")}"`;
    res.setHeader("etag", tag);
    res.setHeader("vary", "accept-encoding");
    if (matchesTag(req.headers["if-none-match"], tag)) {
      res.statusCode = 304;
      res.removeHeader("content-type");
      res.end();
      return;
    }
  }
  if (Buffer.byteLength(text) >= GZIP_MIN_BYTES && takesGzip(req?.headers["accept-encoding"])) {
    res.setHeader("content-encoding", "gzip");
    res.end(gzipSync(text, { level: 1 }));
    return;
  }
  res.end(text);
}

/** If-None-Match holds this tag (one of a list, or *). Weak tags compare by their value; a comma inside quotes is part of a tag. */
export function matchesTag(header: string | string[] | undefined, tag: string): boolean {
  if (!header) return false;
  const list = (Array.isArray(header) ? header.join(",") : header).match(/(?:W\/)?"[^"]*"|\*/g) ?? [];
  return list.some((t) => t === "*" || t.replace(/^W\//, "") === tag);
}

/** Accept-Encoding takes gzip (or any coding), unless it is refused with q=0. */
export function takesGzip(header: string | string[] | undefined): boolean {
  const codings = String(header ?? "").split(",").map((c) => c.trim().toLowerCase().split(/\s*;\s*/));
  const quality = (name: string) => {
    const found = codings.find(([n]) => n === name);
    if (!found) return null;
    const q = found.slice(1).find((p) => p.startsWith("q="));
    return q ? Number(q.slice(2)) : 1;
  };
  const q = quality("gzip") ?? quality("*");
  return q !== null && q > 0;
}

async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new OperatorError("invalid", "Body too large");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new OperatorError("invalid", "Body is not JSON");
  }
}
