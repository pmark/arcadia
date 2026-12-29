// Builds the Lab's public site into a fresh public-site/ from only the pieces
// switched on in site/site.json. It is the only source of what is published:
// wrangler.jsonc serves public-site/, never experiments/. Building publishes
// nothing. The format it reads is described in site/FORMAT.md. The pages,
// feed and look are drawn by scripts/site/pages.mjs.
//
// Every shown experiment's files are under /pieces/<name>/ (its own page is
// /<name>/), and it plays from /play/<name>/, a shell that runs it in a
// sandboxed frame and keeps what it saves in the visitor's own browser
// (scripts/site/shell.js); its pieces/_lab/lab.js is the site's (scripts/site/lab.js),
// which asks that shell instead of a server. public-site/_headers gives the
// piece's raw files a sandbox CSP and CORS, so opened directly they are still
// opaque. The site has no server store.
//
//   node scripts/build-site.mjs           build, and say what was left out
//   node scripts/build-site.mjs --json    the same, as one JSON report
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBED_SHOWS, EMBED_SIZES, atomFeed, embedPage, escape, readLook, readPages, renderPages, siteCss } from "./site/pages.mjs";

export const SITE_VERSION = 1;
export const OUT = "public-site";
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KINDS = new Set(["experiment", "link", "post", "borrowed"]);
const TYPES = new Set(["game", "puzzle", "music", "art", "tool", "other"]);
/** Names the site keeps for itself. */
export const RESERVED = new Set(["_lab", "play", "pieces", "posts", "covers", "fonts", "embed", "embed.js", "site.js", "lab-site.json", "hot.json", "feed.xml", "index.html"]);
const HERE = (file) => readFileSync(new URL(`./site/${file}`, import.meta.url), "utf8");
/** A piece's picture, site/covers/<id>.<one of these>. SVG stays home: opened directly it could run on the site. */
const COVER_TYPES = [".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"];
/** What the site adds beside the pieces that isn't a web file type of its own. */
const SITE_FILES = new Set(["_headers", "feed.xml", "fonts/OFL.txt"]);

/** The sandbox a piece runs in, as frame attribute and as CSP: scripts, forms, popups (sandboxed too), dialogs, downloads, pointer lock; never same-origin. */
export const PIECE_SANDBOX = "allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock";
/** Cloudflare reads at most this many rules from _headers. */
export const MAX_HEADER_RULES = 100;

/**
 * public-site/_headers for the shown experiments ({ id, embed }). Every page answers frame-ancestors 'self' unless
 * a rule below detaches that: a piece with embedding off needs no rule of its own, so any number of them hold.
 * A piece's raw files (/pieces/<id>/*, and the shared /pieces/_lab/*) are sandboxed by CSP and readable from the
 * frame's opaque origin, so module scripts and fonts load. Its shell (/play/<id>/*) may frame only this site's files.
 * Only a piece whose embedding is on gets the two rules that let any page frame its shell and raw files
 * (frame-ancestors checks every page above). /embed/* holds only such pieces, so any page may frame it. Those rules
 * leave frame-ancestors out: its `*` still refuses a sandboxed page, such as another operator's Preview.
 * Cloudflare applies rules in the byte order of their paths, so they are written in that order, and each rule
 * that sets a policy first detaches the one an earlier rule set (`! Name`): two policies never join.
 */
export function siteHeaders(experiments) {
  const ancestors = (embed) => (embed ? "" : "; frame-ancestors 'self'");
  const csp = (policy) => ["! Content-Security-Policy", `Content-Security-Policy: ${policy}`];
  // A piece's own rules change only the policy; the rest comes once from /pieces/* or /play/*.
  const raw = (embed) => csp(`sandbox ${PIECE_SANDBOX}${ancestors(embed)}`);
  const shell = (embed) => csp(`default-src 'none'; script-src 'self'; style-src 'self'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'${ancestors(embed)}`);
  const referrer = "Referrer-Policy: no-referrer";
  const anywhere = ["Access-Control-Allow-Origin: *", "Cross-Origin-Resource-Policy: cross-origin"];
  const rules = [
    ["/*", ["X-Content-Type-Options: nosniff", "Content-Security-Policy: frame-ancestors 'self'"]],
    ["/embed.js", anywhere],
    ["/embed/*", [...csp("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; frame-src 'self'; base-uri 'self'; form-action 'none'"), referrer]],
    ["/lab-site.json", anywhere],
    ["/pieces/*", [...raw(false), ...anywhere, referrer]],
    ["/pieces/_lab/*", raw(true)],
    ["/play/*", [...shell(false), referrer]]
  ];
  for (const p of experiments) if (p.embed) rules.push([`/pieces/${p.id}/*`, raw(true)], [`/play/${p.id}/*`, shell(true)]);
  if (rules.length > MAX_HEADER_RULES) throw new Error(`The site can let others embed up to ${(MAX_HEADER_RULES - 7) >> 1} experiments at once; turn embedding off for some, or switch some off, and build again`);
  rules.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return `# Made by scripts/build-site.mjs: each shown piece's raw files are sandboxed, its shell is /play/<piece>/, and only pieces others may embed can be framed elsewhere.\n${rules.map(([path, lines]) => `${path}\n${lines.map((l) => `  ${l}`).join("\n")}`).join("\n")}\n`;
}

/**
 * /lab-site.json: the shown pieces others may embed, readable from any site, with every address relative to this
 * file. A piece with embedding off, a hidden one or a borrowed one is never in it.
 */
export function siteList(site, shown) {
  const address = typeof site.address === "string" && /^https:\/\/[^/\s]+/.test(site.address) ? new URL("./", site.address).href : undefined;
  const pieces = shown
    .filter((p) => p.embed && p.kind !== "borrowed")
    .map((p) => ({ id: p.id, kind: p.kind, type: p.type, title: p.title, line: p.line, date: p.date, page: p.page, picture: p.cover, embed: Object.fromEntries(EMBED_SHOWS.map((show) => [show, `embed/${p.id}/${show}/`])) }));
  return `${JSON.stringify({ version: SITE_VERSION, name: text(site.name) ?? "Lab", maker: text(site.maker), address, script: "embed.js", pieces }, null, 2)}\n`;
}

/** /play/<id>/: the piece in a sandboxed frame without allow-same-origin, and the shell that keeps its saves. */
export function shellPage(piece) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="lab-piece" content="${escape(piece.id)}" />
    <title>${escape(piece.title ?? piece.id)}</title>
    <link rel="stylesheet" href="../shell.css" />
    <script src="../shell.js"></script>
  </head>
  <body>
    <iframe src="../../pieces/${escape(piece.id)}/" data-piece="${escape(piece.id)}" title="${escape(piece.title ?? piece.id)}" sandbox="${PIECE_SANDBOX}" allow="autoplay; fullscreen" referrerpolicy="no-referrer"></iframe>
  </body>
</html>
`;
}

const SHELL_CSS = `html, body { margin: 0; height: 100%; background: Canvas; color-scheme: light dark; }
body { display: flex; flex-direction: column; }
iframe { display: block; border: 0; width: 100%; flex: 1; min-height: 0; }
.lab-in-page { margin: 0; padding: 0.5rem 0.75rem; font: 0.9rem/1.3 system-ui, sans-serif; border-bottom: 1px solid; }
`;

/** File types a shown piece may publish. Anything else (Markdown, patches, scripts in other languages, source maps) stays home. */
export const WEB_TYPES = new Set([
  ".html", ".htm", ".css", ".js", ".mjs", ".json", ".webmanifest", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".ico",
  ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".ogg", ".oga", ".opus", ".wav", ".m4a", ".aac", ".mp4", ".webm", ".ogv", ".wasm", ".glb", ".gltf", ".vtt"
]);
/** Folders that never leave, at any depth. */
const KEPT_FOLDERS = new Set(["notes", "tests", "test", "__tests__", "node_modules"]);
/** Files that never leave, whatever their type. */
const KEPT_FILES = new Set([
  "package.json", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "yarn.lock", "bun.lock", "bun.lockb",
  "deno.json", "deno.lock", "jsconfig.json", "composer.json"
]);
const kept = (name) =>
  name.startsWith(".") ||
  KEPT_FILES.has(name.toLowerCase()) ||
  /^tsconfig(\..*)?\.json$/i.test(name) ||
  /\.(test|spec)\.[a-z]+$/i.test(name) ||
  /^check([.-].*)?\.[a-z]+$/i.test(name);
/** Whether a file, by its path in its folder, is of a kind and place that the site publishes. */
export const isPublished = (file) => {
  const parts = file.split("/");
  return !parts.some((s) => s.startsWith(".") || KEPT_FOLDERS.has(s.toLowerCase())) && WEB_TYPES.has(extname(file).toLowerCase()) && !kept(parts.at(-1));
};

// ---- reading, tolerantly ----

const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const https = (v) => {
  if (typeof v !== "string") return undefined;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/** One piece entry, or the reason it is skipped. Unknown fields are kept on the entry as they were. */
export function readPiece(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { problem: "isn't an object" };
  const id = raw.id;
  if (typeof id !== "string" || !NAME.test(id)) return { problem: "has no id of small letters, numbers and dashes" };
  if (RESERVED.has(id)) return { id, problem: `"${id}" is a name the site keeps for itself` };
  const kind = raw.kind ?? "experiment";
  if (!KINDS.has(kind)) return { id, problem: `kind "${kind}" isn't experiment, link, post or borrowed` };
  if ((kind === "link" || kind === "borrowed") && !https(raw.address)) return { id, problem: "needs an https: address" };
  // A borrowed piece runs only from its maker's site: its page and its list on one https: site, and the maker's name for it.
  // One written before borrowing by address (no `site` and no `from`) stays the plain card it always was: picture, maker and link.
  const live = kind === "borrowed" && (raw.site !== undefined || raw.from !== undefined);
  const site = live ? https(raw.site) : undefined;
  if (live && (!site || new URL(site).origin !== new URL(raw.address).origin || typeof raw.from !== "string" || !NAME.test(raw.from))) return { id, problem: "needs its maker's site address and its name there, on the site of its address" };
  return {
    piece: {
      ...raw,
      id,
      kind,
      shown: raw.shown === true,
      embed: raw.embed !== false,
      title: text(raw.title),
      line: text(raw.line),
      type: TYPES.has(raw.type) ? raw.type : "other",
      address: kind === "link" || kind === "borrowed" ? https(raw.address) : undefined,
      ...(live ? { site: new URL("./", site).href, show: raw.show === "card" ? "card" : "player" } : { site: undefined, from: undefined, show: undefined })
    }
  };
}

/** site/site.json, read tolerantly: every unknown field kept, each broken piece skipped and named. A missing file is an empty site. */
export function readSite(lab) {
  const file = join(lab, "site", "site.json");
  const problems = [];
  if (!existsSync(file)) return { site: { version: SITE_VERSION, pieces: [] }, pieces: [], problems: ["site/site.json is missing, so nothing is shown"] };
  let doc;
  try {
    if (!plainFile(lab, "site", "site.json")) throw new Error("use a regular site settings file inside the Lab");
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { site: { version: SITE_VERSION, pieces: [] }, pieces: [], problems: [`site/site.json isn't JSON (${error.message}), so nothing is shown`] };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { site: { version: SITE_VERSION, pieces: [] }, pieces: [], problems: ["site/site.json isn't an object, so nothing is shown"] };
  const version = doc.version ?? 1;
  if (!Number.isInteger(version) || version < 1) return { site: doc, pieces: [], problems: ["site/site.json has no version this builder reads, so nothing is shown"] };
  if (version > SITE_VERSION) return { site: doc, pieces: [], problems: [`site/site.json is version ${version}; this builder reads ${SITE_VERSION}. Update the builder; nothing is shown`] };
  const pieces = [];
  const seen = new Set();
  for (const [i, raw] of (Array.isArray(doc.pieces) ? doc.pieces : []).entries()) {
    const read = readPiece(raw);
    const id = read.id ?? read.piece?.id;
    const who = `site.json piece ${i + 1}${id ? ` (${id})` : ""}`;
    if (read.problem) problems.push(`${who} ${read.problem}; skipped`);
    else if (seen.has(read.piece.id)) problems.push(`${who} repeats an id; skipped`);
    else {
      seen.add(read.piece.id);
      pieces.push(read.piece);
    }
  }
  if (doc.pieces !== undefined && !Array.isArray(doc.pieces)) problems.push("site.json pieces isn't a list, so nothing is shown");
  return { site: doc, pieces, problems };
}

/** One site/posts/<id>.md: front matter (date required; title and version optional; unknown fields kept), then words. */
export function readPost(source) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) return { problem: "has no front matter between --- lines" };
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) return { problem: `has a front-matter line that isn't "name: value": ${line.slice(0, 40)}` };
    fields[kv[1]] = kv[2].replace(/^"(.*)"$/, "$1");
  }
  const version = fields.version === undefined ? 1 : Number(fields.version);
  if (!Number.isInteger(version) || version < 1 || version > SITE_VERSION) return { problem: `is post version ${fields.version}; this builder reads ${SITE_VERSION}` };
  if (!isDate(fields.date)) return { problem: "has no date as YYYY-MM-DD" };
  const words = match[2].trim();
  if (!words) return { problem: "has no words" };
  return { post: { ...fields, title: text(fields.title), date: fields.date, words } };
}

// ---- building ----

const inside = (root, full) => full === root || full.startsWith(root + sep);

/** Public inputs must be regular files with no links at any level below the Lab. */
export function plainFile(lab, ...parts) {
  const root = realpathSync(lab);
  const path = join(root, ...parts);
  const st = lstatSync(path);
  return inside(root, path) && st.isFile() && st.nlink === 1 && realpathSync(path) === path;
}

function experimentMeta(experiments, id) {
  const folder = join(experiments, id);
  try {
    // The folder itself, never a link (in or out of experiments/), and experiments/ inside the Lab.
    if (lstatSync(folder).isSymbolicLink() || !inside(realpathSync(dirname(experiments)), realpathSync(experiments))) return { problem: "is a link, not a folder of experiments/" };
    if (!statSync(folder).isDirectory()) return { problem: "isn't a folder" };
    if (!plainFile(dirname(experiments), "experiments", id, "index.html")) return { problem: "has no regular index.html" };
  } catch {
    return { problem: "isn't in experiments/" };
  }
  try {
    if (!plainFile(dirname(experiments), "experiments", id, "experiment.json")) return { problem: "has no regular experiment.json" };
    const meta = JSON.parse(readFileSync(join(folder, "experiment.json"), "utf8"));
    if (!text(meta?.title)) return { problem: "has no title in experiment.json" };
    return { meta };
  } catch {
    return { problem: "has no readable experiment.json" };
  }
}

/** Copies a shown experiment's web files, regular files only, and returns the _lab files its pages and scripts name. */
function copyExperiment(from, to, left, uses, at = "") {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const path = at ? `${at}/${entry.name}` : entry.name;
    const src = join(from, entry.name);
    const st = lstatSync(src);
    if (st.isSymbolicLink()) {
      left.push(`${path}: a link, so left out`);
      continue;
    }
    if (st.isDirectory()) {
      if (entry.name.startsWith(".") || KEPT_FOLDERS.has(entry.name.toLowerCase())) continue;
      copyExperiment(src, join(to, entry.name), left, uses, path);
      continue;
    }
    if (!st.isFile() || kept(entry.name) || !WEB_TYPES.has(extname(entry.name).toLowerCase())) continue;
    if (st.nlink > 1) {
      left.push(`${path}: a hard link, so left out`);
      continue;
    }
    mkdirSync(to, { recursive: true });
    copyFileSync(src, join(to, entry.name));
    // Any relative address into the shared folder, from any depth (a page and its modules resolve from different places).
    if (/\.(html?|m?js|css)$/i.test(entry.name)) for (const m of readFileSync(src, "utf8").matchAll(/(?:\.\.\/)+_lab\/([A-Za-z0-9_][A-Za-z0-9._/-]*)/g)) uses.add(m[1]);
  }
}

/** site/covers/<id>.*, when it is a plain picture file: copied to covers/, else the piece gets a drawn title card. */
function copyCover(lab, work, id) {
  for (const ext of COVER_TYPES) {
    const src = join(lab, "site", "covers", `${id}${ext}`);
    try {
      if (!plainFile(lab, "site", "covers", `${id}${ext}`)) continue;
      mkdirSync(join(work, "covers"), { recursive: true });
      copyFileSync(src, join(work, "covers", `${id}${ext}`));
      return `covers/${id}${ext}`;
    } catch {
      // Try the next extension if this cover is missing or unreadable.
    }
  }
  return undefined;
}

/** A borrowed piece's picture only from its maker's own site, so the site asks no other host. */
const makersPicture = (piece) => {
  try {
    const url = new URL(piece.picture);
    return url.protocol === "https:" && url.origin === new URL(piece.site ?? piece.address).origin ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Builds `lab`'s public site into `lab/public-site` (or `out`, as the Operator app's Preview and
 * Publish do, outside the Lab), fresh. Returns what it built (`pieces` as
 * drawn, for build-app.mjs) and every piece or file it left out, named.
 */
export function buildSite(lab, { out = join(lab, OUT) } = {}) {
  const experiments = join(lab, "experiments");
  const { site, pieces, problems } = readSite(lab);
  const left = [...problems];
  if (existsSync(out) && lstatSync(out).isSymbolicLink()) throw new Error(`${basename(out)} is a link; take it away and build again`);
  const work = join(dirname(out), `.${basename(out)}-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work);
  const shown = [];
  const lab_ = new Set();
  for (const raw of pieces) {
    if (!raw.shown) continue;
    const piece = {
      ...raw,
      date: isDate(raw.date) ? raw.date : undefined,
      words: undefined,
      picture: raw.kind === "borrowed" ? makersPicture(raw) : undefined,
      cover: undefined
    };
    if (piece.kind === "experiment") {
      const { meta, problem } = experimentMeta(experiments, piece.id);
      if (problem) {
        left.push(`${piece.id} ${problem}; hidden`);
        continue;
      }
      const uses = new Set();
      const skipped = [];
      try {
        copyExperiment(join(experiments, piece.id), join(work, "pieces", piece.id), skipped, uses);
      } catch {
        rmSync(join(work, "pieces", piece.id), { recursive: true, force: true });
        left.push(`${piece.id} couldn't be read whole; hidden`);
        continue;
      }
      left.push(...skipped.map((s) => `${piece.id}/${s}`));
      for (const u of uses) lab_.add(u);
      const played = { ...piece, title: piece.title ?? text(meta.title), line: piece.line ?? text(meta.about), page: `${piece.id}/`, play: `play/${piece.id}/` };
      mkdirSync(join(work, "play", piece.id), { recursive: true });
      writeFileSync(join(work, "play", piece.id, "index.html"), shellPage(played));
      shown.push(played);
    } else if (piece.kind === "post") {
      const file = join(lab, "site", "posts", `${piece.id}.md`);
      let read;
      try {
        read = plainFile(lab, "site", "posts", `${piece.id}.md`) ? readPost(readFileSync(file, "utf8")) : { problem: "is a link" };
      } catch {
        read = { problem: "has no file in site/posts/" };
      }
      if (read.problem) {
        left.push(`post ${piece.id} ${read.problem}; hidden`);
        continue;
      }
      const { post } = read;
      shown.push({ ...piece, title: piece.title ?? post.title ?? post.date, line: piece.line ?? post.date, date: post.date, words: post.words, page: `${piece.id}/` });
    } else if (piece.kind === "link") {
      shown.push({ ...piece, title: piece.title ?? new URL(piece.address).host, page: `${piece.id}/` });
    } else {
      shown.push({ ...piece, title: piece.title ?? new URL(piece.address).host, maker: text(piece.maker), page: undefined });
    }
  }
  const played = shown.filter((p) => p.kind === "experiment");
  if (played.length) {
    writeFileSync(join(work, "play", "shell.js"), HERE("shell.js"));
    writeFileSync(join(work, "play", "shell.css"), SHELL_CSS);
  }
  // On the site, lab.js asks the piece's shell; the Lab's own (which asks the Operator app's store) never leaves.
  if (lab_.delete("lab.js")) {
    mkdirSync(join(work, "pieces", "_lab"), { recursive: true });
    writeFileSync(join(work, "pieces", "_lab", "lab.js"), HERE("lab.js"));
  }
  for (const file of [...lab_].sort()) {
    const src = join(experiments, "_lab", ...file.split("/"));
    const parts = file.split("/");
    let ok;
    try {
      // A real path equal to the plain one: no link anywhere on the way, and no hard link.
      ok =
        isPublished(file) &&
        realpathSync(src) === join(realpathSync(experiments), "_lab", ...parts) &&
        inside(realpathSync(lab), realpathSync(experiments)) &&
        lstatSync(src).isFile() &&
        lstatSync(src).nlink === 1;
    } catch {
      ok = false;
    }
    if (!ok) {
      left.push(`_lab/${file} is used by a shown piece but isn't a plain web file in experiments/_lab/; missing`);
      continue;
    }
    mkdirSync(dirname(join(work, "pieces", "_lab", file)), { recursive: true });
    copyFileSync(src, join(work, "pieces", "_lab", file));
  }
  for (const p of shown) if (p.kind !== "borrowed") p.cover = copyCover(lab, work, p.id);
  // A page never takes an experiment's name (shown, hidden or unlisted), a piece's, or the site's own.
  let folders = [];
  try {
    folders = readdirSync(experiments);
  } catch {
    // A Lab can have a site without an experiments directory.
  }
  const { pages, problems: pageProblems } = readPages(site, shown, new Set([...RESERVED, ...pieces.map((p) => p.id), ...folders]));
  left.push(...pageProblems);
  const { look, problem: lookProblem } = readLook(site.look);
  if (lookProblem) left.push(lookProblem);
  for (const [file, html] of Object.entries(renderPages(site, shown, pages))) {
    mkdirSync(dirname(join(work, file)), { recursive: true });
    writeFileSync(join(work, file), html);
  }
  writeFileSync(join(work, "feed.xml"), atomFeed(site, shown, pages));
  // The four sizes of every own piece others may embed, the line that makes them, and the public list of them.
  for (const p of shown.filter((s) => s.embed && s.kind !== "borrowed"))
    for (const show of EMBED_SHOWS) {
      mkdirSync(join(work, "embed", p.id, show), { recursive: true });
      writeFileSync(join(work, "embed", p.id, show, "index.html"), embedPage(site, p, show));
    }
  writeFileSync(join(work, "embed.js"), HERE("embed.js").replace("/* SIZES */ {}", JSON.stringify(Object.fromEntries(EMBED_SHOWS.map((show) => [show, { css: EMBED_SIZES[show].css }])))));
  writeFileSync(join(work, "site.js"), HERE("site.js"));
  writeFileSync(join(work, "lab-site.json"), siteList(site, shown));
  // The experiments whose plays visitors may see; the Worker adds the numbers. Off in site.json, there's no file.
  if (site.hot !== false) writeFileSync(join(work, "hot.json"), `${JSON.stringify({ pieces: played.map((p) => ({ id: p.id, title: p.title })) })}\n`);
  writeFileSync(join(work, "site.css"), siteCss(look));
  mkdirSync(join(work, "fonts"));
  for (const font of ["public-sans.woff2", "OFL.txt"]) copyFileSync(new URL(`./site/fonts/${font}`, import.meta.url), join(work, "fonts", font));
  try {
    writeFileSync(join(work, "_headers"), siteHeaders(played));
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
  const files = listFiles(work);
  const bad = files.filter((f) => !SITE_FILES.has(f) && (f.split("/").some((s) => s.startsWith(".")) || !WEB_TYPES.has(extname(f).toLowerCase())));
  if (bad.length) {
    rmSync(work, { recursive: true, force: true });
    throw new Error(`The build held files that must not leave: ${bad.join(", ")}`);
  }
  rmSync(out, { recursive: true, force: true });
  renameSync(work, out);
  return { out, files, shown: shown.map((p) => p.id), left, pieces: shown, look: site.look };
}

/** Every file under `dir`, as sorted relative paths with forward slashes. */
export function listFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else files.push(relative(dir, full).split(sep).join("/"));
    }
  };
  walk(dir);
  return files.sort();
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const lab = fileURLToPath(new URL("../", import.meta.url));
  try {
    const report = buildSite(lab);
    if (process.argv.includes("--json")) console.log(JSON.stringify({ out: report.out, files: report.files, shown: report.shown, left: report.left }, null, 2));
    else {
      for (const line of report.left) console.log(`Left out: ${line}`);
      console.log(`Built ${OUT}/: ${report.shown.length} shown piece(s), ${report.files.length} file(s). Nothing was published.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
