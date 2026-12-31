/**
 * The build Publish will send, and Preview of it (docs/design/lab-site/README.md, sections 5 and 6).
 *
 * makeBuild runs Arcadia's own copy of the builder (templates/lab/scripts/build-site.mjs in this checkout,
 * never the Lab's scripts/) into the host's state folder, writes a Wrangler config beside the output (never
 * the Lab's wrangler.jsonc), checks the output's file list against the pieces site.json shows, and says what
 * will change against what is live. One unexpected file stops it, named. Nothing here sends or publishes.
 *
 * Preview serves that same build under its own token, /lab/_/s<id>.<token>/: every answer is sandboxed (an
 * opaque origin, which the operator API refuses), so a shell there keeps saves only in the page and says so.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { OperatorError } from "../src/contract/operator.ts";
import { PAGE_ID, SITE_RESERVED, type SiteChanges, type SitePlayCount } from "../src/contract/labSite.ts";
import { pagesOf, writeWhole, type Doc } from "./labSite.ts";
import { versionMarker, type SiteWorker } from "./publishing/site.ts";
import { fetchPublic, type FetchOptions } from "./publicFetch.ts";

/** The little of templates/lab/scripts/build-site.mjs and serve-site.mjs used here. */
interface Builder {
  buildSite: (lab: string, opts: { out: string }) => { files: string[]; shown: string[]; left: string[] };
  readSite: (lab: string) => { site: Record<string, unknown>; pieces: { id: string; kind: string; shown: boolean; embed: boolean; type: string; title?: string }[] };
  listFiles: (dir: string) => string[];
  WEB_TYPES: Set<string>;
  PIECE_SANDBOX: string;
}
interface Pages { readPages: (site: unknown, shown: unknown[], taken: Set<string>) => { pages: { folder: string }[] } }
interface Headers { readHeaders: (text: string) => unknown[]; headersFor: (rules: unknown[], path: string) => Record<string, string> }

const load = async <T,>(templateDir: string, file: string): Promise<T> => (await import(/* @vite-ignore */ pathToFileURL(join(templateDir, file)).href)) as T;

export const BUILDS = "lab-site-builds";
export const OUT = "public-site";

/** Build just the pieces, using the shipped builder and the same file allowlist as the Lab. */
export async function buildSitePieces(repo: string, out: string, templateDir: string) {
  const builder = await load<Builder>(templateDir, "scripts/build-site.mjs");
  const report = builder.buildSite(repo, { out });
  const files = builder.listFiles(out);
  const bad = unexpected(files, await expected(repo, templateDir), builder.WEB_TYPES);
  if (bad.length) throw new OperatorError("conflict", `The build held ${bad.length === 1 ? "a file" : "files"} no shown piece accounts for, so nothing can be sent: ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? ` and ${bad.length - 5} more` : ""}.`);
  return { report, files };
}

export function parsePlayCounts(body: string): SitePlayCount[] | null {
  const rows: unknown = JSON.parse(body);
  if (!Array.isArray(rows)) return null;
  const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  const clean: SitePlayCount[] = [];
  for (const row of rows) {
    if (!row || typeof row.piece !== "string" || !PAGE_ID.test(row.piece) ||
        typeof row.host !== "string" || row.host.length > 253 ||
        (row.host !== "unknown" && !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(row.host)) ||
        !count(row.plays) || !count(row.seconds) || !count(row.newcomers ?? 0)) return null;
    clean.push({ piece: row.piece, host: row.host, plays: row.plays, seconds: row.seconds, newcomers: row.newcomers ?? 0 });
  }
  return clean;
}
/** A build's id: what its Preview token is made from. */
export const BUILD_ID = /^[0-9a-f]{12}$/;
const COVERS = [".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"];
/** Folders and files the builder never copies; finding one means the output isn't the builder's. */
const KEPT_FOLDERS = new Set(["notes", "tests", "test", "__tests__", "node_modules"]);
/** The four sizes the builder makes for a piece others may embed (scripts/site/pages.mjs EMBED_SHOWS). */
const EMBED_SHOWS = ["player", "card", "banner", "button"];
const KEPT_FILE = /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|deno\.json|jsconfig\.json|composer\.json|tsconfig(?:\..*)?\.json|.*\.(?:test|spec)\.[a-z]+|check(?:[.-].*)?\.[a-z]+)$/i;

/** What a build holds, kept beside it as build.json for Preview and Publish. */
export interface Build { id: string; dir: string; files: string[]; hashes: Record<string, string>; shown: string[]; left: string[]; changes: SiteChanges }

/** Pin both the asset names and bytes reviewed, and refuse links in the retained build. */
export function buildDigest(dir: string): string {
  const hash = createHash("sha256");
  const walk = (root: string, prefix = "") => {
    for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(root, entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(path, name + "/");
      else if (entry.isFile()) hash.update(JSON.stringify([name, createHash("sha256").update(readFileSync(path)).digest("hex")]));
      else throw new OperatorError("conflict", "The saved preview contains a link or special file; open a fresh preview.");
    }
  };
  walk(join(dir, OUT));
  hash.update(readFileSync(join(dir, "worker.mjs")));
  return hash.digest("hex");
}

/** What the output may hold, from site.json as Arcadia's builder reads it: the shown pieces and the pages' folders. */
/** `embeds`: own pieces others may embed, each with /embed/<piece>/<size>/. */
export interface Expected { experiments: Set<string>; own: Set<string>; embeds: Set<string>; pages: Set<string> }

export async function expected(lab: string, templateDir: string): Promise<Expected> {
  const builder = await load<Builder>(templateDir, "scripts/build-site.mjs");
  const { readPages } = await load<Pages>(templateDir, "scripts/site/pages.mjs");
  const { site, pieces } = builder.readSite(lab);
  const shown = pieces.filter((p) => p.shown);
  let folders: string[] = [];
  try {
    folders = readdirSync(join(lab, "experiments"));
  } catch {
    // A site without experiments.
  }
  const taken = new Set([...SITE_RESERVED, ...pieces.map((p) => p.id), ...folders]);
  return {
    experiments: new Set(shown.filter((p) => p.kind === "experiment").map((p) => p.id)),
    own: new Set(shown.filter((p) => p.kind !== "borrowed").map((p) => p.id)),
    embeds: new Set(shown.filter((p) => p.kind !== "borrowed" && p.embed).map((p) => p.id)),
    pages: new Set(readPages(site, shown, taken).pages.map((p) => p.folder.replace(/\/$/, "")))
  };
}

/** The files in `files` the shown pieces don't account for, in order. Empty: the output may be sent. */
export function unexpected(files: string[], want: Expected, webTypes: Set<string>): string[] {
  const played = want.experiments.size > 0;
  const ok = (file: string): boolean => {
    const parts = file.split("/");
    if (parts.some((s) => !s || s.startsWith(".") || KEPT_FOLDERS.has(s.toLowerCase())) || KEPT_FILE.test(parts.at(-1)!)) return false;
    const [top, second] = parts;
    if (parts.length === 1) return ["index.html", "site.css", "site.js", "embed.js", "lab-site.json", "hot.json", "feed.xml", "_headers"].includes(top);
    if (top === "fonts") return file === "fonts/public-sans.woff2" || file === "fonts/OFL.txt";
    if (!webTypes.has(extname(file).toLowerCase())) return false;
    if (top === "play") return played && (parts.length === 2 ? ["shell.js", "shell.css"].includes(second) : parts.length === 3 && want.experiments.has(second) && parts[2] === "index.html");
    if (top === "pieces") return parts.length > 2 && (second === "_lab" ? played : want.experiments.has(second));
    if (top === "embed") return parts.length === 4 && want.embeds.has(second) && EMBED_SHOWS.includes(parts[2]) && parts[3] === "index.html";
    if (top === "covers") return parts.length === 2 && COVERS.some((ext) => want.own.has(second.slice(0, -ext.length)) && second.endsWith(ext));
    if (parts.at(-1) !== "index.html") return false;
    return (parts.length === 2 && want.own.has(top)) || (parts.length <= 3 && want.pages.has(top));
  };
  return files.filter((f) => !ok(f));
}

const shownIn = (doc: Doc | null) => new Map((Array.isArray(doc?.pieces) ? (doc.pieces as Record<string, unknown>[]) : []).filter((p) => p && typeof p.id === "string" && p.shown === true).map((p) => [p.id as string, p]));
const title = (p: Record<string, unknown> | undefined, id: string) => (typeof p?.title === "string" && p.title.trim() ? p.title.trim() : id);

/** What will change against what is live (the last Publish's site.json, or null): pages, pieces that become public, pieces taken down. */
export function changesAgainst(doc: Doc, live: Doc | null, built: string[], titles: Map<string, string>): SiteChanges {
  const was = shownIn(live);
  const now = new Set(built);
  const pageTitle = (p: Record<string, unknown>) => (typeof p.title === "string" && p.title.trim() ? p.title.trim() : String(p.id));
  const pagesNow = new Map(pagesOf(doc).map((p, i) => [p.id, { p, i }]));
  const pagesWas = new Map((live ? pagesOf(live) : []).map((p, i) => [p.id, { p, i }]));
  const pages: string[] = [];
  for (const [id, { p, i }] of pagesNow) {
    const before = pagesWas.get(id);
    if (!before) pages.push(`New page: ${pageTitle(p)}`);
    else if (before.i !== i || JSON.stringify(before.p) !== JSON.stringify(p)) pages.push(`Changed: ${pageTitle(p)}`);
  }
  for (const [id, { p }] of pagesWas) if (!pagesNow.has(id)) pages.push(`Taken off: ${pageTitle(p)}`);
  if (live && JSON.stringify(doc.look ?? "newsprint") !== JSON.stringify(live.look ?? "newsprint")) pages.push("Every page: the look changes");
  if (live && (doc.hot !== false) !== (live.hot !== false)) pages.push(doc.hot !== false ? "Every page: visitors see what's hot" : "Every page: play numbers are hidden from visitors");
  return {
    live: live !== null,
    pages,
    up: built.filter((id) => !was.has(id)).map((id) => titles.get(id) ?? id),
    down: [...was.keys()].filter((id) => !now.has(id)).map((id) => titles.get(id) ?? title(was.get(id), id))
  };
}

/** The Worker name in the Lab's wrangler.jsonc when it is a plain one; nothing else of that file is read. */
export function workerName(lab: string): string {
  const m = /"name"\s*:\s*"([a-z0-9][a-z0-9-]{0,62})"/.exec(existsSync(join(lab, "wrangler.jsonc")) ? readFileSync(join(lab, "wrangler.jsonc"), "utf8") : "");
  return m ? m[1] : "lab";
}

/** The Wrangler config written beside the output: it serves only ./public-site. */
export const wranglerConfig = (name: string) =>
  `${JSON.stringify({ name, compatibility_date: "2025-11-01", assets: { directory: `./${OUT}` } }, null, 2)}\n`;

/**
 * Builds the Lab's site with Arcadia's own builder into <stateDir>/lab-site-builds/<id>/public-site, with
 * wrangler.jsonc beside it, then checks the file list; an unexpected file throws with its name and leaves
 * nothing behind. Earlier builds are removed. Sends nothing.
 */
export async function makeBuild(input: { lab: string; stateDir: string; templateDir: string; doc: Doc; live: Doc | null; titles: Map<string, string> }): Promise<Build> {
  const root = join(input.stateDir, BUILDS);
  mkdirSync(root, { recursive: true });
  const id = randomBytes(6).toString("hex");
  const dir = join(root, id);
  mkdirSync(dir, { mode: 0o700 });
  try {
    const { report, files } = await buildSitePieces(input.lab, join(dir, OUT), input.templateDir);
    const hashes = Object.fromEntries(files.map((file) => [file, createHash("sha256").update(readFileSync(join(dir, OUT, file))).digest("hex")]));
    const changes = changesAgainst(input.doc, input.live, report.shown, input.titles);
    if (input.live?.fileHashes && typeof input.live.fileHashes === "object") {
      const before = input.live.fileHashes as Record<string, unknown>;
      const affected = [...new Set([...Object.keys(before), ...files])].filter((file) => hashes[file] !== before[file]);
      changes.updated = [...new Set(affected.map((file) => {
        const [area, piece] = file.split("/");
        return piece && area === "pieces" ? `${area}/${piece}` : area;
      }))];
    }
    const index = join(dir, OUT, "index.html");
    writeWhole(index, readFileSync(index, "utf8") + versionMarker(id));
    writeWhole(join(dir, "worker.mjs"), readFileSync(join(input.templateDir, "worker/index.js"), "utf8"));
    writeWhole(join(dir, "wrangler.jsonc"), wranglerConfig(workerName(input.lab)));
    const build: Build = { id, dir, files, hashes, shown: report.shown, left: report.left, changes };
    writeWhole(join(dir, "build.json"), `${JSON.stringify({ ...build, dir: undefined }, null, 2)}\n`);
    for (const other of readdirSync(root)) if (other !== id) rmSync(join(root, other), { recursive: true, force: true });
    return build;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    if (error instanceof OperatorError) throw error;
    throw new OperatorError("conflict", `Couldn't build your site: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The Lab's own Worker, sent with its site by core publishing (publishing/site.ts): it keeps saves and play
 * counts. The original Lab Worker already has this migration tag. The counter uses a separate object in the
 * same class, while the old saves remain untouched.
 */
export const labWorker = (readKey: string, project?: { main: string; out: string; site: string }): SiteWorker => ({
  main: project?.main ?? "worker.mjs",
  assets: { directory: `./${project?.out ?? OUT}`, binding: "ASSETS", run_worker_first: ["/_lab/plays", "/hot.json"] },
  vars: { PLAY_READ_KEY: readKey, ...(project ? { PLAY_SITE: project.site } : {}) },
  durable_objects: { bindings: [{ name: "STORE", class_name: "LabStore" }] },
  migrations: [{ tag: "v1", new_sqlite_classes: ["LabStore"] }]
});

/** Said when the Lab's site is already live at another address. */
export const LAB_ADDRESS_HINT = 'put it in the Lab\'s lab.json as "url" first';

/** Only the old Worker served experiment.json directly at the experiment's public address. */
export async function legacyPieces(address: URL, names: string[], network?: FetchOptions): Promise<{ names: string[]; uncertain: boolean }> {
  const shown: string[] = [];
  let uncertain = false;
  for (let i = 0; i < names.length; i += 12) {
    const found = await Promise.all(names.slice(i, i + 12).map(async (name) => {
      try {
        const result = await fetchPublic(new URL(`${name}/experiment.json`, address).href, { ...network, maxRedirects: 0, maxBytes: 32_000, timeoutMs: 2500 });
        return result.type === "application/json" ? name : null;
      } catch (error) {
        if (!/ answered 404\.$/.test(error instanceof Error ? error.message : "")) uncertain = true;
        return null;
      }
    }));
    shown.push(...found.filter((name) => name !== null));
  }
  return { names: shown, uncertain };
}

/** The kept build's folder by id, or null. */
export function buildDir(stateDir: string, id: string): string | null {
  const dir = join(stateDir, BUILDS, id);
  return BUILD_ID.test(id) && existsSync(join(dir, "build.json")) ? dir : null;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
  ".m4a": "audio/mp4", ".mp4": "video/mp4", ".webm": "video/webm", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".vtt": "text/vtt"
};

/**
 * One answer of a Preview: the build's file at `path` (below `base`, the token's address) with the build's own
 * _headers, then sandboxed whatever they say (no allow-same-origin: an opaque origin) and with frame-ancestors
 * dropped, since an opaque page is no 'self' and a piece with embedding off must still show in its shell.
 */
export async function servePreview(res: ServerResponse, input: { dir: string; templateDir: string; base: string; path: string; slashed: boolean; query: string }): Promise<void> {
  const { readHeaders, headersFor } = await load<Headers>(input.templateDir, "scripts/serve-site.mjs");
  const { PIECE_SANDBOX } = await load<Builder>(input.templateDir, "scripts/build-site.mjs");
  const root = realpathSync(join(input.dir, OUT));
  const rules = readHeaders(readFileSync(join(root, "_headers"), "utf8"));
  const site = `/${input.path}${input.slashed && input.path ? "/" : ""}`;
  const send = (status: number, body: Buffer | string, type = "text/plain; charset=utf-8") => {
    const from = headersFor(rules, site);
    const csp = (from["content-security-policy"] ?? "").split(";").map((d) => d.trim()).filter((d) => d && !/^(frame-ancestors|sandbox)\b/.test(d));
    res.statusCode = status;
    for (const [name, value] of Object.entries(from)) if (name !== "content-security-policy") res.setHeader(name, value);
    res.setHeader("content-security-policy", [...csp, `sandbox ${PIECE_SANDBOX}`].join("; "));
    res.setHeader("content-type", type);
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("cache-control", "no-store");
    // The token is in the address: never send it on, and only the preview's own opaque pages may read.
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("access-control-allow-origin", "null");
    res.end(body);
  };
  const parts = input.path ? input.path.split("/") : [];
  if (parts.some((s) => !s || s.startsWith(".") || s === "..") || input.path === "_headers") return send(404, "There's no such page in this preview.");
  try {
    let real = realpathSync(join(root, ...parts));
    if (real !== root && !real.startsWith(root + sep)) return send(404, "There's no such page in this preview.");
    if (statSync(real).isDirectory()) {
      if (!input.slashed) {
        res.setHeader("location", `${input.base}${input.path}/${input.query}`);
        return send(308, "");
      }
      real = realpathSync(join(real, "index.html"));
    }
    send(200, readFileSync(real), TYPES[extname(real).toLowerCase()] ?? "application/octet-stream");
  } catch {
    send(404, "There's no such page in this preview.");
  }
}
