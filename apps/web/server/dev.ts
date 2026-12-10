/**
 * Standalone server: the built app plus the operator API on one port. This is
 * the shape the host mounts in-process: pass its own OperatorSource instead of
 * the fixtures. Loopback only.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createOperatorHandler } from "./handler.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json"
};
const api = createOperatorHandler(createFixtureSource());
const port = Number(process.env.PORT ?? 3031);

createServer((req, res) => {
  void api(req, res, () => void serveStatic(req, res));
}).listen(port, "127.0.0.1", () => console.log(`arcadia-web on http://127.0.0.1:${port}`));

async function serveStatic(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse): Promise<void> {
  {
    const rel = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://l").pathname)).replace(/^([/\\])+/, "");
    const file = rel.includes("..") || rel === "" ? "index.html" : rel;
    try {
      const body = await readFile(join(dist, file));
      res.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
      res.end(body);
    } catch {
      res.setHeader("content-type", types[".html"]);
      res.end(await readFile(join(dist, "index.html")));
    }
  }
}
