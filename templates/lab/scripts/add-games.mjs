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
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as builder from "./build-site.mjs";

const { RESERVED, isPublished, listFiles, plainFile } = builder;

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
    if (!/\s(?:name|property)\s*=\s*(["']?)(?:og:)?description\1(?=[\s/>])/i.test(tag)) continue;
    const content = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    about = plain(content?.[1] ?? content?.[2] ?? "") || about;
  }
  return { title: plain(/<title\b[^>]*>([^<]*)</i.exec(html)?.[1] ?? ""), about };
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
/** Hidden files and installed packages are no part of a built game, so they are never copied in. */
const isPart = (file) => !file.split("/").some((part) => part.startsWith(".") || part === "node_modules");

/**
 * One value for all in a game's folder but experiment.json, the operator's to reword, and what Finder leaves by opening
 * it. None when something in it can't be read, such as a link to nowhere: this command makes no folder like that.
 */
function fingerprint(folder) {
  const hash = createHash("sha256");
  try {
    for (const file of listFiles(folder)) if (file !== "experiment.json" && !/(^|\/)\.DS_Store$/.test(file)) hash.update(`${file}\0`).update(readFileSync(join(folder, file))).update("\0");
  } catch {
    return undefined;
  }
  return hash.digest("hex").slice(0, 16);
}

const hasPage = (from, name) => existsSync(join(from, name, "index.html")) && !statSync(join(from, name, "index.html")).isDirectory();

/** Why a folder can't be added as a game, if it can't. */
function problemWith(from, name) {
  const folder = join(from, name);
  if (!NAME.test(name) || RESERVED.has(name)) return "isn't a name an experiment can have";
  if (!existsSync(folder) || !lstatSync(folder).isDirectory() || !hasPage(from, name)) return `has no ${name}/index.html there`;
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

/** Where a game's last copy waits during a swap. */
const replaced = (to) => join(dirname(to), `.replaced-${basename(to)}`);

/** Puts back the copies that a run stopped midway had moved aside, with the operator's words in them. */
function recover(experiments) {
  for (const name of readdirSync(experiments).filter((entry) => entry.startsWith(".replaced-"))) {
    const to = join(experiments, name.slice(".replaced-".length));
    if (!existsSync(to)) renameSync(replaced(to), to);
    else if (readJson(join(to, "experiment.json"))?.added) rmSync(replaced(to), { recursive: true });
  }
}

/** Whether a game's own page, code or styles use its picture.jpg; the tags for link previews don't count. */
const drawsPicture = (folder) =>
  listFiles(folder).some((file) => /\.(html?|m?js|css|json)$/i.test(file) && readFileSync(join(folder, file), "utf8").replace(/<meta\b[^>]*>/gi, "").includes("picture.jpg"));

/** Copies one game over its experiment: a complete new folder, then its cover, then a swap. */
function copyGame(from, to, meta, imported, putCover) {
  const next = mkdtempSync(join(dirname(to), ".adding-"));
  try {
    cpSync(from, next, { recursive: true, filter: (file) => isPart(relative(from, file).split(sep).join("/")) });
    // The picture is the site's cover, not a file of the game, unless the game draws it too.
    if (!drawsPicture(next)) rmSync(join(next, "picture.jpg"), { force: true });
    writeFileSync(join(next, "experiment.json"), `${JSON.stringify({ ...meta, added: { ...imported, files: fingerprint(next) } }, null, 2)}\n`);
    chmodSync(next, 0o755); // a temporary folder starts out closed to everyone else
    putCover();
    if (existsSync(to)) renameSync(to, replaced(to));
    renameSync(next, to);
    rmSync(replaced(to), { recursive: true, force: true });
  } finally {
    rmSync(next, { recursive: true, force: true });
  }
}

/** Why the site would not show a game of this name, if it wouldn't: its address is already something else's. */
function takenOnSite(doc, name) {
  const piece = doc?.pieces?.find((p) => p?.id === name);
  if (piece && (piece.kind ?? "experiment") !== "experiment") return `has the name of a ${piece.kind} on your site`;
  if (Array.isArray(doc?.pages) && doc.pages.some((p) => p?.id === name)) return "has the name of a page on your site";
  return undefined;
}

/** The picture to put on the site for a game, unless the operator chose another cover or took ours away. */
function newCover(lab, folder, name, last) {
  const covers = join(lab, "site", "covers");
  const cover = join(covers, `${name}.jpg`);
  const has = PICTURES.map((type) => join(covers, `${name}.${type}`)).filter((file) => existsSync(file));
  const picture = existsSync(join(folder, "picture.jpg")) ? readFileSync(join(folder, "picture.jpg")) : undefined;
  if (!picture) return undefined;
  // Already this picture: a run stopped after placing it.
  const ours = has.length ? has.length === 1 && has[0] === cover && [last, sha(picture)].includes(sha(readFileSync(cover))) : !last;
  return ours ? picture : undefined;
}

/**
 * Adds the named games (or all of them) from `from`. `kept` says which were left alone and why, `lists` which folders
 * were taken for lists of games, `on` which of the added games the site shows, and `unpublished` which files of them neither
 * the site nor the phone app will take.
 */
export function addGames(lab, from, names = [], { show = false } = {}) {
  // A Lab whose builder was changed by hand keeps its own, which can be older than this command.
  if (!RESERVED || !isPublished || !plainFile) throw new Error("This Lab's scripts/build-site.mjs was changed by hand and is older than this command needs. Bring in Arcadia's current one first");
  if (!existsSync(from) || !lstatSync(realpathSync(from)).isDirectory()) throw new Error(`${from} isn't a folder`);
  const site = join(lab, "site", "site.json");
  const doc = readJson(site);
  if (existsSync(site) && (!doc || (doc.pieces !== undefined && !Array.isArray(doc.pieces)))) throw new Error("site/site.json can't be read, so nothing was added");
  if (show && !doc) throw new Error("There is no site/site.json yet, so nothing can be switched on. Open Lab, Your site once to make it");
  const folders = readdirSync(from).filter((name) => hasPage(from, name)).sort();
  const lists = names.length ? [] : folders.filter((name) => isList(from, name));
  const wanted = names.length ? [...new Set(names)] : folders.filter((name) => !lists.includes(name));
  if (!wanted.length) throw new Error(`${from} has no games in it: one folder per game, each with an index.html`);

  const experiments = join(lab, "experiments");
  mkdirSync(experiments, { recursive: true });
  recover(experiments);

  const added = [];
  const kept = [];
  const unpublished = [];
  /** Adds one game, or says why it was left alone. */
  const add = (name) => {
    const problem = problemWith(from, name) ?? takenOnSite(doc, name);
    if (problem) return problem;
    const folder = join(from, name);
    const to = join(experiments, name);
    const page = describe(readFileSync(join(folder, "index.html"), "utf8"));
    let meta = page;
    let last;
    if (existsSync(to)) {
      const before = lstatSync(to).isDirectory() ? readJson(join(to, "experiment.json")) : undefined;
      last = before?.added;
      if (!last?.files) return "is already an experiment here that this command didn't add";
      if (last.files !== fingerprint(to)) return "was changed here since it was added";
      meta = { ...before };
      for (const field of ["title", "about"]) if (before[field] === last[field]) meta[field] = page[field];
    }
    const cover = newCover(lab, folder, name, last?.cover);
    copyGame(folder, to, meta, { ...page, cover: cover ? sha(cover) : last?.cover }, () => {
      if (!cover) return;
      mkdirSync(join(lab, "site", "covers"), { recursive: true });
      writeFileSync(join(lab, "site", "covers", `${name}.jpg`), cover);
    });
    const stays = listFiles(to).filter((file) => !isPublished(file) && !/\.(md|map|txt)$/i.test(file));
    if (stays.length) unpublished.push(`${name}: ${stays.join(", ")}`);
    added.push(name);
    return undefined;
  };
  for (const name of wanted) {
    let why;
    try {
      why = add(name);
    } catch (error) {
      why = `couldn't be copied (${error instanceof Error ? error.message : error})`;
    }
    if (why) kept.push(`${name} ${why}`);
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
  return { added, kept, lists, unpublished, on: added.filter((id) => doc?.pieces?.some((p) => p?.id === id && p.shown === true)) };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const show = args.includes("--show");
  const [from, ...names] = args.filter((arg) => arg !== "--show");
  try {
    if (!from || args.some((arg) => arg.startsWith("--") && arg !== "--show")) throw new Error("Use: node scripts/add-games.mjs <folder-of-games> [name ...] [--show]");
    const { added, kept, lists, unpublished, on } = addGames(fileURLToPath(new URL("../", import.meta.url)), resolve(from), names, { show });
    console.log(added.length ? `Added or brought up to date: ${added.join(", ")}.` : "No games were added.");
    if (on.length) console.log(`Switched on for your site, public when you next publish: ${on.length === added.length ? "all of them" : on.join(", ")}.`);
    if (on.length < added.length) console.log(`${on.length ? "The others are hidden" : "Hidden"} from your site until you switch them on in Lab, Your site.`);
    if (lists.length) console.log(`Not taken for games, because they link to the folders beside them: ${lists.join(", ")}. Name one to add it anyway.`);
    for (const line of unpublished) console.log(`Your site and app won't take these files, so check that the game plays without them. ${line}`);
    for (const line of kept) console.log(`Left alone: ${line}`);
    if (!added.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
