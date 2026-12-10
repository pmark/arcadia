/**
 * The operator API as one node:http request handler, so the Arcadia host can
 * mount it in its own process (no framework, no extra dependency). The route
 * table is the only place the HTTP shape of OperatorSource is written; the
 * browser client in src/client/http.ts reads the same table.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { OPERATOR_API_PREFIX, OperatorError, type OperatorSource } from "../src/contract/operator.ts";
import { ROUTES, matchRoute } from "../src/contract/routes.ts";

const MAX_BODY = 64 * 1024;

export function createOperatorHandler(source: OperatorSource) {
  return async function handle(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> {
    const url = new URL(req.url ?? "/", "http://local");
    if (!url.pathname.startsWith(OPERATOR_API_PREFIX + "/")) {
      if (next) return next();
      return send(res, 404, { error: "not_found", message: "Not an operator API path" });
    }
    const path = url.pathname.slice(OPERATOR_API_PREFIX.length);
    const hit = matchRoute(req.method ?? "GET", path);
    if (!hit) return send(res, 404, { error: "not_found", message: `No route for ${req.method} ${path}` });
    try {
      const body = req.method === "POST" ? await readJson(req) : undefined;
      const result = await ROUTES[hit.name].call(source, hit.params, url.searchParams, body);
      send(res, 200, result);
    } catch (error) {
      if (error instanceof OperatorError) {
        const status = { not_found: 404, invalid: 400, conflict: 409, unavailable: 503 }[error.code];
        return send(res, status, { error: error.code, message: error.message });
      }
      send(res, 500, { error: "internal", message: error instanceof Error ? error.message : String(error) });
    }
  };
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
