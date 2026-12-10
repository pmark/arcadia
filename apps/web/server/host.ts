/**
 * What the Arcadia host mounts: the operator API plus the built app, as one
 * node:http handler. The host passes its own LoopApi; nothing here starts the
 * loop, changes its gate or touches the existing dashboard.
 *
 *   import { LoopApi } from "../../src/loop/index.ts";
 *   const handler = operatorAppHandler({ source: createLoopSource(new LoopApi(stateDir), { conversationsDir }) });
 *   http.createServer(handler).listen(3031, "127.0.0.1");
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { OperatorSource } from "../src/contract/operator.ts";
import { createOperatorHandler } from "./handler.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json"
};

export function operatorAppHandler(opts: { source: OperatorSource; distDir?: string }) {
  const dist = opts.distDir ?? fileURLToPath(new URL("../dist/", import.meta.url));
  const api = createOperatorHandler(opts.source);
  return (req: IncomingMessage, res: ServerResponse): void => {
    void api(req, res, () => void serveStatic(dist, req, res));
  };
}

async function serveStatic(dist: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const rel = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://l").pathname)).replace(/^([/\\])+/, "");
  const file = rel === "" || rel.split(/[/\\]/).includes("..") ? "index.html" : rel;
  try {
    const body = await readFile(join(dist, file));
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    if (file.startsWith("assets/")) res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.end(body);
  } catch {
    try {
      res.setHeader("content-type", TYPES[".html"]);
      res.end(await readFile(join(dist, "index.html")));
    } catch {
      res.statusCode = 503;
      res.end("The operator app isn't built. Run: pnpm --filter arcadia-web build");
    }
  }
}
