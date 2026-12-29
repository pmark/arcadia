// Serves a built public-site/ on this machine the way Cloudflare's static
// assets serve it once published: index.html for a folder, a redirect to add a
// folder's slash, and the headers in public-site/_headers (rules with a "*"
// splat, applied in the byte order of their paths; a header set by two rules
// is joined with ", ", and "! Name" detaches one an earlier rule set, before
// the rule's own are set). It is a stand-in for
// trying the site and for tests. It never talks to Cloudflare and publishes
// nothing.
//
//   node scripts/serve-site.mjs [port]
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg",
  ".opus": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".mp4": "video/mp4", ".webm": "video/webm", ".ogv": "video/ogg",
  ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".vtt": "text/vtt", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8"
};

/** The rules of a _headers file, in the order Cloudflare applies them: [{ pattern, detach: [name], set: [[name, value]] }]. */
export function readHeaders(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      const pattern = line.trim();
      // Blocks with the same path are one rule.
      if (!rules.some((r) => r.pattern === pattern)) rules.push({ pattern, detach: [], set: [] });
      rules.push(rules.splice(rules.findIndex((r) => r.pattern === pattern), 1)[0]);
    } else if (/^!\s/.test(line.trim())) {
      if (!rules.length) throw new Error(`_headers line isn't under a path: ${line.trim()}`);
      rules.at(-1).detach.push(line.trim().slice(1).trim().toLowerCase());
    } else {
      const at = line.indexOf(":");
      if (!rules.length || at < 0) throw new Error(`_headers line isn't "Name: value" under a path: ${line.trim()}`);
      rules.at(-1).set.push([line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()]);
    }
  }
  return rules.sort((a, b) => Buffer.compare(Buffer.from(a.pattern), Buffer.from(b.pattern)));
}

const matches = (pattern, path) => new RegExp(`^${pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(path);

/** The headers the rules give `path`, by lower-case name. */
export function headersFor(rules, path) {
  const out = {};
  for (const rule of rules)
    if (matches(rule.pattern, path)) {
      for (const name of rule.detach ?? []) delete out[name];
      for (const [name, value] of rule.set) out[name] = out[name] ? `${out[name]}, ${value}` : value;
    }
  return out;
}

/** Static asset binding stand-in. The _headers file itself is never served. */
export function siteAssets(dir) {
  const root = realpathSync(dir);
  const headersFile = join(root, "_headers");
  const rules = existsSync(headersFile) ? readHeaders(readFileSync(headersFile, "utf8")) : [];
  return { fetch(request) {
    const url = new URL(request.url);
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      path = "";
    }
    const send = (status, headers, body) => new Response(request.method === "HEAD" ? null : body, {
      status, headers: { ...headersFor(rules, url.pathname), ...headers }
    });
    if (!path.startsWith("/") || path.split("/").some((s) => s === ".." || s.startsWith(".")) || path === "/_headers") return send(404, { "content-type": "text/plain" }, "Not found");
    let file = join(root, ...path.split("/").filter(Boolean));
    let real;
    try {
      real = realpathSync(file);
    } catch {
      return send(404, { "content-type": "text/plain" }, "Not found");
    }
    if (real !== root && !real.startsWith(root + sep)) return send(404, { "content-type": "text/plain" }, "Not found");
    if (statSync(real).isDirectory()) {
      if (!url.pathname.endsWith("/")) return send(307, { location: `${url.pathname}/${url.search}` }, "");
      file = join(real, "index.html");
      if (!existsSync(file)) return send(404, { "content-type": "text/plain" }, "Not found");
    } else file = real;
    return send(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" }, readFileSync(file));
  } };
}

/** An HTTP server for trying the static site locally. */
export function siteServer(dir) {
  const assets = siteAssets(dir);
  return createServer(async (req, res) => {
    const response = assets.fetch(new Request(new URL(req.url ?? "/", "http://site"), { method: req.method }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const dir = fileURLToPath(new URL("../public-site/", import.meta.url));
  if (!existsSync(dir)) {
    console.error("There is no public-site/ yet: run node scripts/build-site.mjs first.");
    process.exit(1);
  }
  const port = Number(process.argv[2] ?? 8788);
  siteServer(dir).listen(port, "127.0.0.1", () => console.log(`Serving public-site/ at http://127.0.0.1:${port}/ on this machine only. Nothing was published.`));
}
