// Builds the Lab's public site into a fresh public-site/ from only the pieces
// switched on in site/site.json. It is the only source of what is published:
// wrangler.jsonc serves public-site/, never experiments/. Building publishes
// nothing. The format it reads is described in site/FORMAT.md.
//
// Every shown experiment plays from /play/<name>/, a shell that runs it in a
// sandboxed frame and keeps what it saves in the visitor's own browser
// (scripts/site/shell.js); its _lab/lab.js is the site's (scripts/site/lab.js),
// which asks that shell instead of a server. public-site/_headers gives the
// piece's raw files a sandbox CSP and CORS, so opened directly they are still
// opaque. The site has no server store.
//
//   node scripts/build-site.mjs           build, and say what was left out
//   node scripts/build-site.mjs --json    the same, as one JSON report
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const SITE_VERSION = 1;
export const OUT = "public-site";
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KINDS = new Set(["experiment", "link", "post", "borrowed"]);
const TYPES = new Set(["game", "puzzle", "music", "art", "tool", "other"]);
const RESERVED = new Set(["_lab", "play", "posts", "embed.js", "lab-site.json", "feed.xml", "index.html"]);
const HERE = (file) => readFileSync(new URL(`./site/${file}`, import.meta.url), "utf8");

/** The sandbox a piece runs in, as frame attribute and as CSP: scripts, forms, popups (sandboxed too), dialogs, downloads, pointer lock; never same-origin. */
export const PIECE_SANDBOX = "allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock";
/** Cloudflare reads at most this many rules from _headers. */
export const MAX_HEADER_RULES = 100;

/**
 * public-site/_headers for the shown experiments ({ id, embed }). A piece's raw
 * files (/<id>/*, and the shared /_lab/*) are sandboxed by CSP and readable
 * from the frame's opaque origin, so module scripts and fonts load. Its shell
 * (/play/<id>/*) may frame only this site's files. Both may sit on any other
 * site's page unless the piece's embedding is off: frame-ancestors checks
 * every page above, so the raw files allow what their shell allows.
 */
export function siteHeaders(experiments) {
  const ancestors = (embed) => (embed ? "*" : "'self'");
  const raw = (embed) => [`Content-Security-Policy: sandbox ${PIECE_SANDBOX}; frame-ancestors ${ancestors(embed)}`, "Access-Control-Allow-Origin: *", "Cross-Origin-Resource-Policy: cross-origin", "Referrer-Policy: no-referrer"];
  const shell = (embed) => [
    `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors(embed)}`,
    "Referrer-Policy: no-referrer"
  ];
  const rules = [
    ["/*", ["X-Content-Type-Options: nosniff"]],
    ["/_lab/*", raw(true)]
  ];
  for (const p of experiments) rules.push([`/${p.id}/*`, raw(p.embed)], [`/play/${p.id}/*`, shell(p.embed)]);
  if (rules.length > MAX_HEADER_RULES) throw new Error(`The site can show up to ${(MAX_HEADER_RULES - 2) / 2} experiments at once; switch some off and build again`);
  return `# Made by scripts/build-site.mjs: each shown piece's raw files are sandboxed, and its shell is /play/<piece>/.\n${rules.map(([path, lines]) => `${path}\n${lines.map((l) => `  ${l}`).join("\n")}`).join("\n")}\n`;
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
    <iframe src="../../${escape(piece.id)}/" data-piece="${escape(piece.id)}" title="${escape(piece.title ?? piece.id)}" sandbox="${PIECE_SANDBOX}" allow="autoplay; fullscreen" referrerpolicy="no-referrer"></iframe>
  </body>
</html>
`;
}

const SHELL_CSS = `html, body { margin: 0; height: 100%; background: Canvas; color-scheme: light dark; }
iframe { display: block; border: 0; width: 100%; height: 100dvh; }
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

// ---- reading, tolerantly ----

const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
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
      address: kind === "link" || kind === "borrowed" ? https(raw.address) : undefined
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.date ?? "") || Number.isNaN(Date.parse(fields.date))) return { problem: "has no date as YYYY-MM-DD" };
  const words = match[2].trim();
  if (!words) return { problem: "has no words" };
  return { post: { ...fields, title: text(fields.title), date: fields.date, words } };
}

// ---- building ----

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const inside = (root, full) => full === root || full.startsWith(root + sep);

function experimentMeta(experiments, id) {
  const folder = join(experiments, id);
  try {
    // The folder itself, never a link (in or out of experiments/), and experiments/ inside the Lab.
    if (lstatSync(folder).isSymbolicLink() || !inside(realpathSync(dirname(experiments)), realpathSync(experiments))) return { problem: "is a link, not a folder of experiments/" };
    if (!statSync(folder).isDirectory()) return { problem: "isn't a folder" };
    if (!lstatSync(join(folder, "index.html")).isFile()) return { problem: "has no index.html" };
  } catch {
    return { problem: "isn't in experiments/" };
  }
  try {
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

function page(title, body, up = "") {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(title)}</title>
    <link rel="stylesheet" href="${up}site.css" />
  </head>
  <body>
${body}
  </body>
</html>
`;
}

const CSS = `:root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
body { margin: 0 auto; max-width: 48rem; padding: 1.5rem 1rem; }
ul { list-style: none; padding: 0; display: grid; gap: 0.75rem; }
li a { display: block; padding: 0.75rem 1rem; border: 1px solid; border-radius: 0.75rem; color: inherit; text-decoration: none; min-height: 44px; }
li span { display: block; opacity: 0.7; }
`;

/** Builds `lab`'s public site into `lab/public-site`, fresh. Returns what it built and every piece or file it left out, named. */
export function buildSite(lab) {
  const experiments = join(lab, "experiments");
  const { site, pieces, problems } = readSite(lab);
  const left = [...problems];
  const out = join(lab, OUT);
  if (existsSync(out) && lstatSync(out).isSymbolicLink()) throw new Error(`${OUT} is a link; take it away and build again`);
  const work = join(lab, `.${OUT}-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work);
  const shown = [];
  const lab_ = new Set();
  for (const piece of pieces) {
    if (!piece.shown) continue;
    if (piece.kind === "experiment") {
      const { meta, problem } = experimentMeta(experiments, piece.id);
      if (problem) {
        left.push(`${piece.id} ${problem}; hidden`);
        continue;
      }
      const uses = new Set();
      const skipped = [];
      try {
        copyExperiment(join(experiments, piece.id), join(work, piece.id), skipped, uses);
      } catch {
        rmSync(join(work, piece.id), { recursive: true, force: true });
        left.push(`${piece.id} couldn't be read whole; hidden`);
        continue;
      }
      left.push(...skipped.map((s) => `${piece.id}/${s}`));
      for (const u of uses) lab_.add(u);
      const played = { ...piece, title: piece.title ?? text(meta.title), line: piece.line ?? text(meta.about), href: `play/${piece.id}/` };
      mkdirSync(join(work, "play", piece.id), { recursive: true });
      writeFileSync(join(work, "play", piece.id, "index.html"), shellPage(played));
      shown.push(played);
    } else if (piece.kind === "post") {
      const file = join(lab, "site", "posts", `${piece.id}.md`);
      let read;
      try {
        read = lstatSync(file).isFile() ? readPost(readFileSync(file, "utf8")) : { problem: "is a link" };
      } catch {
        read = { problem: "has no file in site/posts/" };
      }
      if (read.problem) {
        left.push(`post ${piece.id} ${read.problem}; hidden`);
        continue;
      }
      const { post } = read;
      const title = piece.title ?? post.title ?? post.date;
      const words = post.words.split(/\r?\n\s*\r?\n/).map((p) => `      <p>${escape(p.trim())}</p>`).join("\n");
      mkdirSync(join(work, "posts", piece.id), { recursive: true });
      writeFileSync(join(work, "posts", piece.id, "index.html"), page(title, `    <main>\n      <p><a href="../../">${escape(text(site.name) ?? "Home")}</a></p>\n      <h1>${escape(title)}</h1>\n      <p><time datetime="${post.date}">${post.date}</time></p>\n${words}\n    </main>`, "../../"));
      shown.push({ ...piece, title, line: piece.line ?? post.date, href: `posts/${piece.id}/` });
    } else {
      shown.push({ ...piece, title: piece.title ?? piece.address, href: piece.address });
    }
  }
  const played = shown.filter((p) => p.kind === "experiment");
  if (played.length) {
    writeFileSync(join(work, "play", "shell.js"), HERE("shell.js"));
    writeFileSync(join(work, "play", "shell.css"), SHELL_CSS);
  }
  // On the site, lab.js asks the piece's shell; the Lab's own (which asks the Operator app's store) never leaves.
  if (lab_.delete("lab.js")) {
    mkdirSync(join(work, "_lab"), { recursive: true });
    writeFileSync(join(work, "_lab", "lab.js"), HERE("lab.js"));
  }
  for (const file of [...lab_].sort()) {
    const src = join(experiments, "_lab", ...file.split("/"));
    const parts = file.split("/");
    let ok;
    try {
      // A real path equal to the plain one: no link anywhere on the way, and no hard link.
      ok =
        !parts.some((s) => s === ".." || s.startsWith(".")) &&
        WEB_TYPES.has(extname(file).toLowerCase()) &&
        !kept(parts.at(-1)) &&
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
    mkdirSync(dirname(join(work, "_lab", file)), { recursive: true });
    copyFileSync(src, join(work, "_lab", file));
  }
  const name = text(site.name) ?? "Lab";
  const items = shown
    .map((p) => `      <li><a href="${escape(p.href)}">${escape(p.title ?? p.id)}${p.line ? `<span>${escape(p.line)}</span>` : ""}</a></li>`)
    .join("\n");
  writeFileSync(join(work, "index.html"), page(name, `    <main>\n      <h1>${escape(name)}</h1>\n      <ul>\n${items}\n      </ul>\n    </main>`));
  writeFileSync(join(work, "site.css"), CSS);
  try {
    writeFileSync(join(work, "_headers"), siteHeaders(played));
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
  const files = listFiles(work);
  const bad = files.filter((f) => f !== "_headers" && (f.split("/").some((s) => s.startsWith(".")) || !WEB_TYPES.has(extname(f).toLowerCase())));
  if (bad.length) {
    rmSync(work, { recursive: true, force: true });
    throw new Error(`The build held files that must not leave: ${bad.join(", ")}`);
  }
  rmSync(out, { recursive: true, force: true });
  renameSync(work, out);
  return { out, files, shown: shown.map((p) => p.id), left };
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
    if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
    else {
      for (const line of report.left) console.log(`Left out: ${line}`);
      console.log(`Built ${OUT}/: ${report.shown.length} shown piece(s), ${report.files.length} file(s). Nothing was published.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
