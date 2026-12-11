/**
 * The operator API as one node:http request handler, so the Arcadia host can
 * mount it in its own process (no framework, no extra dependency). The route
 * table is the only place the HTTP shape of OperatorSource is written; the
 * browser client in src/client/http.ts reads the same table.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { ARTIFACT_PATH, OPERATOR_API_PREFIX, OperatorError, type OperatorSource } from "../src/contract/operator.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";
import { COORDINATOR_STATUS_PATH, COORDINATOR_STREAM_PATH, type CoordinatorStatus } from "../src/contract/coordinator.ts";
import type { CoordinatorChat } from "./coordinator.ts";
import { SESSION_EVENTS_PATH, SESSION_STATUS_PATH, SESSION_STREAM_PATH, checkSessionInput, type SessionStatus } from "../src/contract/session.ts";
import type { SessionHub } from "./session.ts";
import { PR_FLOW_ACT_PATH, PR_FLOW_OFF, PR_FLOW_PATH, checkPrAct } from "../src/contract/prFlow.ts";
import type { PrFlow } from "./prFlow.ts";
import { ASSET_ROUTE, type AssetReader } from "./workspaceAssets.ts";

const MAX_BODY = 64 * 1024;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export interface OperatorHandlerOptions {
  /**
   * Host names (without port) the API answers to. Default: loopback only, so a
   * DNS-rebinding page can't reach it. Names given here are added to the
   * loopback names (e.g. the host's tailnet name), compared case-insensitively.
   */
  allowedHosts?: string[];
  /** The live coordinator conversation. Absent (the default), the room uses the plain say verb. */
  coordinator?: CoordinatorChat;
  /** The shared multi-device session. Absent (the default), the session routes answer that it is off. */
  session?: SessionHub;
  /** The PR flow (ARCADIA_PR_FLOW=1). Absent (the default), GET /prs answers that it is off. */
  prFlow?: PrFlow;
  /** Workspace assets (GET /assets/<project>/<key>). Absent, that route answers not found. */
  assets?: AssetReader;
}

const MAX_SAY = 4000;

/**
 * Never throws and never rejects: an error becomes a response, so a bad
 * request can't take down the host process that mounts this.
 */
export function createOperatorHandler(source: OperatorSource, opts: OperatorHandlerOptions = {}) {
  const hosts = new Set([...LOOPBACK, ...(opts.allowedHosts ?? []).map((h) => h.toLowerCase())]);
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
      if (req.method === "GET" && path === COORDINATOR_STATUS_PATH) {
        const status: CoordinatorStatus = opts.coordinator?.status() ?? { live: false, persona: null };
        return send(res, 200, status);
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
      if (req.method === "GET" && path === PR_FLOW_PATH) return send(res, 200, opts.prFlow?.view() ?? PR_FLOW_OFF);
      if (req.method === "POST" && path === PR_FLOW_ACT_PATH) {
        if (!opts.prFlow) return send(res, 503, { error: "unavailable", message: "The PR flow is off on this host" });
        const input = checkPrAct(await readJson(req));
        if (typeof input === "string") throw new OperatorError("invalid", input);
        return send(res, 200, await opts.prFlow.act(input));
      }
      const streamed = req.method === "POST" ? COORDINATOR_STREAM_PATH.exec(path) : null;
      if (streamed) {
        if (!opts.coordinator) return send(res, 503, { error: "unavailable", message: "The live coordinator is off on this host" });
        const body = (await readJson(req)) as Record<string, unknown> | null;
        const text = body?.text;
        if (typeof text !== "string" || !text.trim()) throw new OperatorError("invalid", "text is required");
        if (text.length > MAX_SAY) throw new OperatorError("invalid", "text is too long");
        return await opts.coordinator.stream(decodeURIComponent(streamed[1]), text, req, res);
      }
      const asset = req.method === "GET" ? ASSET_ROUTE.exec(path) : null;
      if (asset) return sendAsset(res, opts.assets, asset[1], decodeURIComponent(asset[2]));
      const picture = req.method === "GET" ? ARTIFACT_PATH.exec(path) : null;
      if (picture) return await sendArtifact(res, source, decodeURIComponent(picture[1]), decodeURIComponent(picture[2]));
      const hit = matchRoute(req.method ?? "GET", path);
      if (!hit) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
      const body = req.method === "POST" ? await readJson(req) : undefined;
      const result = await ROUTES[hit.name].call(source, hit.params, url.searchParams, body);
      send(res, 200, result);
    } catch (error) {
      if (error instanceof URIError) return send(res, 400, { error: "invalid", message: "Malformed URL" });
      if (res.headersSent) return void res.end();
      if (error instanceof OperatorError) {
        const status = { not_found: 404, invalid: 400, conflict: 409, unavailable: 503 }[error.code];
        return send(res, status, { error: error.code, message: error.message });
      }
      send(res, 500, { error: "internal", message: error instanceof Error ? error.message : String(error) });
    }
  }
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
  if (req.method === "POST" && !(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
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

function send(res: ServerResponse, status: number, value: unknown): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(value));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new OperatorError("invalid", "Body too large");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new OperatorError("invalid", "Body is not JSON");
  }
}
