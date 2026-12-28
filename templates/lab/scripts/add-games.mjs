// Copies built games into the Lab, each as an experiment: its page and files, its title and
// line, and its picture as the site's cover. It reads a folder with one folder per game, such
// as the one Web Game DSL's `npm run site:build -- <folder>` makes. It sends nothing anywhere.
//
//   node scripts/add-games.mjs <folder-of-games> [name ...] [--show]
//
// Without names it takes every game in the folder. A page that links to the folders beside it
// is a list of games, not a game. Running it again brings the games up to date, and keeps a
// title, a line or a cover the operator changed. It never touches an experiment it didn't add,
// or a game whose files were changed since. --show also switches the games on in
// site/site.json; without it that file is only read.
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { RESERVED, listFiles, plainFile } from "./build-site.mjs";

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const PICTURES = ["png", "jpg", "jpeg", "webp", "avif", "gif"];
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const plain = (html) =>
  html
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = Number.parseInt(dec ?? hex, dec ? 10 : 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/\s+/g, " ")
    .trim();

/** A page's title and its one line, from the tags link previews use. */
export function describe(html) {
  let about = "";
  for (const [tag] of html.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    if (!/\s(?:name|property)\s*=\s*["']?(?:og:)?description\b/i.test(tag)) continue;
    const content = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    about = plain(content?.[1] ?? content?.[2] ?? "") || about;
  }
  return { title: plain(/<title\b[^>]*>([^<]*)</i.exec(html)?.[1] ?? ""), about };
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
/** Hidden files and installed packages are no part of a built game, so they are never copied in. */
const isPart = (file) => !file.split("/").some((part) => part.startsWith(".") || part === "node_modules");

/** One value for all in a game's folder but experiment.json, the operator's to reword, and what Finder leaves by opening it. */
function fingerprint(folder) {
  const hash = createHash("sha256");
  for (const file of listFiles(folder)) if (file !== "experiment.json" && !/(^|\/)\.DS_Store$/.test(file)) hash.update(`${file}\0`).update(readFileSync(join(folder, file))).update("\0");
  return hash.digest("hex").slice(0, 16);
}

/** Why a folder can't be added as a game, if it can't. */
function problemWith(from, name) {
  const folder = join(from, name);
  if (!NAME.test(name) || RESERVED.has(name)) return "isn't a name an experiment can have";
  if (!existsSync(folder) || !lstatSync(folder).isDirectory() || !existsSync(join(folder, "index.html"))) return `has no ${name}/index.html there`;
  if (!listFiles(folder).filter(isPart).every((file) => plainFile(folder, file))) return "holds a link to another file";
  if (!describe(readFileSync(join(folder, "index.html"), "utf8")).title) return "has no title on its page";
  return undefined;
}

const isList = (from, name) => /\shref\s*=\s*["']?\.\.\/[a-z0-9]/i.test(readFileSync(join(from, name, "index.html"), "utf8"));

function readJson(file) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Copies one game over its experiment: a complete new folder, then a swap. */
function copyGame(from, to, meta, imported) {
  const next = `${to}.adding`;
  const last = `${to}.replaced`;
  rmSync(next, { recursive: true, force: true });
  cpSync(from, next, { recursive: true, filter: (file) => isPart(relative(from, file).split(sep).join("/")) });
  // The picture is the site's cover, not a file of the game, unless its page draws it too.
  if (!readFileSync(join(next, "index.html"), "utf8").replace(/<meta\b[^>]*>/gi, "").includes("picture.jpg")) rmSync(join(next, "picture.jpg"), { force: true });
  writeFileSync(join(next, "experiment.json"), `${JSON.stringify({ ...meta, added: { ...imported, files: fingerprint(next) } }, null, 2)}\n`);
  if (existsSync(to)) renameSync(to, last);
  renameSync(next, to);
  rmSync(last, { recursive: true, force: true });
}

/** Why the site would not show a game of this name, if it wouldn't: its address is already something else's. */
function takenOnSite(doc, name) {
  const piece = doc?.pieces?.find((p) => p?.id === name);
  if (piece && (piece.kind ?? "experiment") !== "experiment") return `has the name of a ${piece.kind} on your site`;
  if (Array.isArray(doc?.pages) && doc.pages.some((p) => p?.id === name)) return "has the name of a page on your site";
  return undefined;
}

/** Puts a game's picture on the site unless the operator chose another; returns what to remember of it. */
function addCover(lab, folder, name, last) {
  const picture = join(folder, "picture.jpg");
  const covers = join(lab, "site", "covers");
  const cover = join(covers, `${name}.jpg`);
  const has = PICTURES.map((type) => join(covers, `${name}.${type}`)).filter((file) => existsSync(file));
  // Ours, untouched since; or none, and we never put one there (one we did was taken away on purpose).
  const ours = has.length ? has.length === 1 && has[0] === cover && sha(readFileSync(cover)) === last : !last;
  if (!existsSync(picture) || !ours) return last;
  mkdirSync(covers, { recursive: true });
  cpSync(picture, cover);
  return sha(readFileSync(cover));
}

/**
 * Adds the named games (or all of them) from `from`. `kept` says which were left alone and why, `lists` which folders
 * were taken for lists of games, and `on` which of the added games the site shows.
 */
export function addGames(lab, from, names = [], { show = false } = {}) {
  if (!existsSync(from) || !lstatSync(realpathSync(from)).isDirectory()) throw new Error(`${from} isn't a folder`);
  const site = join(lab, "site", "site.json");
  const doc = readJson(site);
  if (existsSync(site) && (!doc || (doc.pieces !== undefined && !Array.isArray(doc.pieces)))) throw new Error("site/site.json can't be read, so nothing was added");
  if (show && !doc) throw new Error("There is no site/site.json yet, so nothing can be switched on. Open Lab, Your site once to make it");
  const folders = readdirSync(from).filter((name) => existsSync(join(from, name, "index.html"))).sort();
  const lists = names.length ? [] : folders.filter((name) => isList(from, name));
  const wanted = names.length ? [...new Set(names)] : folders.filter((name) => !lists.includes(name));
  if (!wanted.length) throw new Error(`${from} has no games in it: one folder per game, each with an index.html`);

  const added = [];
  const kept = [];
  for (const name of wanted) {
    const problem = problemWith(from, name) ?? takenOnSite(doc, name);
    if (problem) {
      kept.push(`${name} ${problem}`);
      continue;
    }
    const folder = join(from, name);
    const to = join(lab, "experiments", name);
    const page = describe(readFileSync(join(folder, "index.html"), "utf8"));
    let meta = page;
    let last;
    if (existsSync(to)) {
      const before = lstatSync(to).isDirectory() ? readJson(join(to, "experiment.json")) : undefined;
      last = before?.added;
      if (!last?.files) {
        kept.push(`${name} is already an experiment here that this command didn't add`);
        continue;
      }
      if (last.files !== fingerprint(to)) {
        kept.push(`${name} was changed here since it was added`);
        continue;
      }
      meta = { ...before };
      for (const field of ["title", "about"]) if (before[field] === last[field]) meta[field] = page[field];
    }
    copyGame(folder, to, meta, { ...page, cover: addCover(lab, folder, name, last?.cover) });
    added.push(name);
  }

  if (show && added.length) {
    doc.pieces ??= [];
    for (const id of added) {
      const piece = doc.pieces.find((p) => p?.id === id);
      if (piece) piece.shown = true;
      else doc.pieces.push({ id, kind: "experiment", shown: true, type: "game" });
    }
    writeFileSync(`${site}.new`, `${JSON.stringify(doc, null, 2)}\n`);
    renameSync(`${site}.new`, site);
  }
  return { added, kept, lists, on: added.filter((id) => doc?.pieces?.some((p) => p?.id === id && p.shown === true)) };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const show = args.includes("--show");
  const [from, ...names] = args.filter((arg) => arg !== "--show");
  try {
    if (!from || args.some((arg) => arg.startsWith("--") && arg !== "--show")) throw new Error("Use: node scripts/add-games.mjs <folder-of-games> [name ...] [--show]");
    const { added, kept, lists, on } = addGames(fileURLToPath(new URL("../", import.meta.url)), resolve(from), names, { show });
    console.log(`${added.length} ${added.length === 1 ? "game is" : "games are"} in the Lab${added.length ? `: ${added.join(", ")}` : ""}.`);
    if (on.length) console.log(`Switched on for your site, public when you next publish: ${on.length === added.length ? "all of them" : on.join(", ")}.`);
    if (on.length < added.length) console.log(`${on.length ? "The others are hidden" : "Hidden"} from your site until you switch them on in Lab, Your site.`);
    if (lists.length) console.log(`Not taken for games, because they link to the folders beside them: ${lists.join(", ")}. Name one to add it anyway.`);
    for (const line of kept) console.log(`Left alone: ${line}`);
    if (!added.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
