// Each public piece in its own sandbox, with saves kept in the visitor's
// browser: the shell page and its headers (templates/lab/scripts/build-site.mjs,
// served by the Cloudflare stand-in scripts/serve-site.mjs), the shell's
// message rules (scripts/site/shell.js) and the site's lab.js
// (scripts/site/lab.js). tests/e2e/lab-site-sandbox.spec.ts plays it in a real browser.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { buildSite, listFiles, PIECE_SANDBOX, siteHeaders } from "../templates/lab/scripts/build-site.mjs";
import { headersFor, readHeaders, siteServer } from "../templates/lab/scripts/serve-site.mjs";
import worker from "../templates/lab/worker/index.js";
import { labPieceScenario, labPieceScenarioSeen } from "./fixtures/labPieceScenario.mjs";

const TEMPLATE = path.resolve(import.meta.dirname, "../templates/lab");
const SHELL = readFileSync(path.join(TEMPLATE, "scripts/site/shell.js"), "utf8");
const SITE_LAB = readFileSync(path.join(TEMPLATE, "scripts/site/lab.js"), "utf8");

function lab(): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-shell-")), "lab");
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  put("site/site.json", JSON.stringify({ version: 1, name: "Lab", pieces: [{ id: "game", shown: true }, { id: "quiet", shown: true, embed: false }] }));
  put("experiments/_lab/lab.js", "OPERATOR-APP-STORE fetch('../_lab/kv/')");
  for (const id of ["game", "quiet"]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title: id === "game" ? 'Star "Catcher"' : "Quiet" }));
    put(`experiments/${id}/index.html`, '<script src="../_lab/lab.js"></script><script type="module" src="./part.mjs"></script>');
    put(`experiments/${id}/part.mjs`, "export const a = 1;");
    put(`experiments/${id}/f.woff2`, "w");
  }
  return dir;
}

async function serve(dir: string) {
  const server = siteServer(path.join(dir, "public-site"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}

describe("a piece's shell and its raw files", () => {
  it("plays /play/<name>/ in a sandboxed frame without allow-same-origin, and the raw files carry a sandbox CSP and CORS", async () => {
    const dir = lab();
    buildSite(dir);
    const s = await serve(dir);
    try {
      const shell = await fetch(`${s.url}/play/game/`);
      expect(shell.status).toBe(200);
      const html = await shell.text();
      const frame = /<iframe [^>]*>/.exec(html)?.[0] ?? "";
      expect(frame).toContain('src="../../pieces/game/"');
      expect(frame).toContain(`sandbox="${PIECE_SANDBOX}"`);
      expect(frame).not.toContain("allow-same-origin");
      expect(html).toContain('<meta name="lab-piece" content="game" />');
      expect(html).toContain("<title>Star &quot;Catcher&quot;</title>");
      expect(html).toContain('<script src="../shell.js"></script>');
      expect(html).not.toMatch(/(href|src)="\/|(href|src)="[a-z]+:/);
      // The shell itself isn't sandboxed (it keeps the saves), runs only the site's own script, and frames only the site's files.
      const shellCsp = shell.headers.get("content-security-policy") ?? "";
      expect(shellCsp).not.toMatch(/sandbox/);
      expect(shellCsp).toContain("script-src 'self'");
      expect(shellCsp).toContain("frame-src 'self'");
      expect((await fetch(`${s.url}/play/shell.js`)).headers.get("content-type")).toMatch(/javascript/);

      // Opened directly, every raw file is still opaque (sandbox CSP, no same-origin) and readable from the frame's "null" origin.
      for (const file of ["/pieces/game/", "/pieces/game/index.html", "/pieces/game/part.mjs", "/pieces/game/f.woff2", "/pieces/_lab/lab.js"]) {
        const res = await fetch(`${s.url}${file}`, { headers: { origin: "null" } });
        expect(res.status, file).toBe(200);
        const csp = res.headers.get("content-security-policy") ?? "";
        expect(csp, file).toBe(`sandbox ${PIECE_SANDBOX}; frame-ancestors *`);
        expect(csp, file).not.toContain("allow-same-origin");
        expect(res.headers.get("access-control-allow-origin"), file).toBe("*");
        expect(res.headers.get("x-content-type-options"), file).toBe("nosniff");
      }
      expect((await fetch(`${s.url}/pieces/game/part.mjs`)).headers.get("content-type")).toMatch(/javascript/);
      expect((await fetch(`${s.url}/pieces/game/f.woff2`)).headers.get("content-type")).toBe("font/woff2");
      // The site's pages aren't sandboxed: a sandboxed page would sandbox the shells it frames.
      // They may only sit on the site's own pages.
      expect((await fetch(`${s.url}/`)).headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
      expect(await (await fetch(`${s.url}/`)).text()).toContain('href="play/game/"');
      expect((await fetch(`${s.url}/_headers`)).status).toBe(404);
    } finally {
      s.close();
    }
  });

  it("lets another site embed a shell and its piece, unless the piece's embedding is off", async () => {
    const dir = lab();
    buildSite(dir);
    const s = await serve(dir);
    try {
      for (const file of ["/play/game/", "/pieces/game/", "/pieces/game/part.mjs"]) expect((await fetch(`${s.url}${file}`)).headers.get("content-security-policy"), file).toMatch(/frame-ancestors \*$/);
      for (const file of ["/play/quiet/", "/pieces/quiet/", "/pieces/quiet/part.mjs"]) expect((await fetch(`${s.url}${file}`)).headers.get("content-security-policy"), file).toMatch(/frame-ancestors 'self'$/);
      // Nothing else on the way says no to a frame.
      for (const file of ["/play/game/", "/pieces/game/"]) expect((await fetch(`${s.url}${file}`)).headers.get("x-frame-options")).toBeNull();
    } finally {
      s.close();
    }
  });

  it("writes one rule per header and path, so no two policies join, and refuses a site Cloudflare couldn't read whole", () => {
    const rules = readHeaders(siteHeaders([{ id: "game", embed: true }]));
    expect(rules.map((r: { pattern: string }) => r.pattern)).toEqual(["/*", "/embed.js", "/embed/*", "/lab-site.json", "/pieces/*", "/pieces/_lab/*", "/pieces/game/*", "/play/*", "/play/game/*"]);
    // A piece with embedding off needs no rule of its own.
    expect(readHeaders(siteHeaders([{ id: "game", embed: true }, { id: "quiet", embed: false }])).length).toBe(rules.length);
    for (const p of ["/play/game/", "/pieces/game/a.js", "/pieces/_lab/lab.js", "/embed/game/card/", "/game/"]) for (const value of Object.values(headersFor(rules, p))) expect(value, p).not.toContain(", ");
    expect(() => siteHeaders(Array.from({ length: 47 }, (_, i) => ({ id: `p${i}`, embed: true })))).toThrow(/let others embed up to 46 experiments/);
    expect(() => siteHeaders(Array.from({ length: 46 }, (_, i) => ({ id: `p${i}`, embed: true })))).not.toThrow();
  });
});

describe("no server store", () => {
  it("builds a site whose only lab.js asks the shell, with no route that reads or writes pieces' data on a server", async () => {
    const dir = lab();
    buildSite(dir);
    const out = path.join(dir, "public-site");
    // The Lab's own lab.js (the Operator app's store) never leaves; the site's has no network call at all.
    const built = listFiles(out).filter((f) => !f.startsWith("fonts/")).map((f) => readFileSync(path.join(out, f), "utf8")).join("\n");
    expect(built).not.toContain("OPERATOR-APP-STORE");
    expect(readFileSync(path.join(out, "pieces/_lab/lab.js"), "utf8")).toBe(SITE_LAB);
    for (const code of [SITE_LAB, SHELL]) expect(code).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|_lab\/kv/);
    const s = await serve(dir);
    try {
      for (const method of ["GET", "POST"]) expect((await fetch(`${s.url}/_lab/kv/game/count`, { method, body: method === "POST" ? '{"value":1}' : undefined })).status).toBe(404);
    } finally {
      s.close();
    }
    // The Worker has no store and no route of its own: everything goes to the static files.
    const asked: string[] = [];
    const env = { ASSETS: { fetch: async (r: Request) => (asked.push(`${r.method} ${new URL(r.url).pathname}`), new Response("Not found", { status: 404 })) } };
    expect((await worker.fetch(new Request("https://lab.example/_lab/kv/game/count", { method: "POST", body: '{"value":1}' }), env)).status).toBe(404);
    expect(asked).toEqual(["POST /_lab/kv/game/count"]);
    const config = JSON.parse(readFileSync(path.join(TEMPLATE, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
    expect(config.durable_objects).toBeUndefined();
    expect(config.assets.run_worker_first).toBeUndefined();
    expect(readFileSync(path.join(TEMPLATE, "worker/index.js"), "utf8")).not.toMatch(/DurableObject|storage|STORE/);
  });
});

/** The shell (its own window) and a piece in its frame (another), passing messages as a browser does: later, cloned, with event.source. */
function shellAndPiece(opts: { store?: "memory" | "full" | "blocked"; framed?: boolean } = {}) {
  const shellCtx = vm.createContext({ TextEncoder, Promise, console });
  vm.runInContext(SHELL, shellCtx);
  const { createShell, NO_ROOM, NO_STORE } = shellCtx.LabShell;
  const saved = new Map<string, string>();
  // As a browser throws it: a DOMException whose code is a number.
  const quota = Object.assign(new Error("full"), { name: "QuotaExceededError", code: 22 });
  const store = {
    get: async (k: string) => (opts.store === "blocked" ? Promise.reject(new Error("SecurityError")) : (saved.get(k) ?? null)),
    set: async (k: string, v: string) => {
      if (opts.store === "full") throw quota;
      if (opts.store === "blocked") throw Object.assign(new Error("blocked"), { name: "SecurityError" });
      saved.set(k, v);
    },
    remove: async (k: string) => void saved.delete(k),
    keys: async () => [...saved.keys()]
  };
  const later = (f: () => void) => setTimeout(f, 0);
  const listeners: ((e: unknown) => void)[] = [];
  const pieceWindow: Record<string, unknown> = {
    addEventListener: (type: string, f: (e: unknown) => void) => type === "message" && listeners.push(f),
    postMessage: (data: unknown) => later(() => listeners.forEach((f) => f({ source: shellWindow, data: structuredClone(data) })))
  };
  const replies: unknown[] = [];
  const onMessage = createShell("game", () => ({ contentWindow: pieceWindow }), store);
  const shellWindow = {
    postMessage: (data: unknown) => later(() => onMessage({ source: pieceWindow, origin: "null", data: structuredClone(data) }))
  };
  const pieceCtx = vm.createContext({ URL, setTimeout, clearTimeout, Object, Error, JSON, Promise, console });
  const seenAs = new Proxy(pieceWindow, { get: (t, k) => (k === "lab" ? pieceCtx.lab : t[k as string]), set: (_t, k, v) => ((pieceCtx[k as string] = v), true) });
  Object.assign(pieceWindow, { location: new URL("https://site.example/game/index.html"), parent: opts.framed === false ? seenAs : shellWindow });
  pieceCtx.window = seenAs;
  pieceCtx.document = { currentScript: { src: "https://site.example/_lab/lab.js" } };
  vm.runInContext(SITE_LAB, pieceCtx);
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  return { lab: pieceCtx.lab, onMessage, pieceWindow, saved, replies, plain, NO_ROOM, NO_STORE };
}

describe("the shell and the site's lab.js", () => {
  it("runs the same lab.get, set, remove and keys calls as the Operator app, kept apart for the piece", async () => {
    const { lab, saved, plain } = shellAndPiece();
    expect(lab.name).toBe("game");
    expect(plain(await labPieceScenario(lab))).toEqual(labPieceScenarioSeen);
    await lab.set("level", { n: 3 });
    expect([...saved]).toEqual([["level", '{"n":3}']]);
    expect(plain(await lab.get("level"))).toEqual({ n: 3 });
  });

  it("says so when the browser has no room left, or keeps nothing, and still reads", async () => {
    const full = shellAndPiece({ store: "full" });
    await expect(full.lab.set("count", 1)).rejects.toThrow(full.NO_ROOM);
    const blocked = shellAndPiece({ store: "blocked" });
    await expect(blocked.lab.set("count", 1)).rejects.toThrow(blocked.NO_STORE);
    expect(await blocked.lab.get("count")).toBeNull();
    const alone = shellAndPiece({ framed: false });
    await expect(alone.lab.set("count", 1)).rejects.toThrow(/plays from its page on the site \(play\/game\/\)/);
    expect(await alone.lab.get("count")).toBeNull();
    const big = shellAndPiece();
    await expect(big.lab.set("big", "x".repeat(70_000))).rejects.toThrow(/up to 64 KB/);
  });

  it("answers only its own frame, and refuses a piece that names another piece's data", async () => {
    const { onMessage, pieceWindow, saved } = shellAndPiece();
    saved.set("count", "5");
    const heard: unknown[] = [];
    const stranger = { postMessage: (d: unknown) => heard.push(d) };
    // The page around the shell (or any other window) asks: no answer at all, nothing read or changed.
    for (const op of ["get", "set", "remove", "keys"]) expect(onMessage({ source: stranger, origin: "https://evil.example", data: { lab: 1, id: 1, op, key: "count", value: "9" } })).toBeNull();
    expect(onMessage({ source: null, data: { lab: 1, id: 1, op: "get", key: "count" } })).toBeNull();
    expect(heard).toEqual([]);
    expect(saved.get("count")).toBe("5");
    // The piece's own frame naming another piece is refused, for reads and writes alike.
    const sent: { ok?: boolean; code?: string }[] = [];
    pieceWindow.postMessage = (d: { ok?: boolean; code?: string }) => sent.push(d);
    await onMessage({ source: pieceWindow, origin: "null", data: { lab: 1, id: 7, op: "get", key: "count", piece: "other" } });
    await onMessage({ source: pieceWindow, origin: "null", data: { lab: 1, id: 8, op: "set", key: "count", value: "1", piece: "other" } });
    expect(sent.map((r) => [r.ok, r.code])).toEqual([
      [false, "not-yours"],
      [false, "not-yours"]
    ]);
    expect(saved.get("count")).toBe("5");
  });
});
