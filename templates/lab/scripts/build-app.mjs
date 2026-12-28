// Builds a phone app's web files from the Lab's site: the same shown pieces, on one
// arcade screen, packaged with Capacitor. It writes app/www/ and app/capacitor.config.json,
// and a package.json the first time; Capacitor makes the Xcode and Android Studio
// projects beside them. Building sends nothing to anyone. site/app.json is
// described in site/FORMAT.md.
//
// Which files of a piece may leave is build-site.mjs's rule, not a second one here. Three
// things differ from the public site. Everything is inside the app: a piece that loads
// code or styles from the internet is left out, named, and every piece's page carries a
// policy that lets it reach only the app's own files. A piece isn't in an opaque frame:
// a phone's web view sends no CORS headers for the app's files, so module scripts and
// fonts would fail there, and best scores in localStorage would be lost. And every page is
// named in full (pieces/<id>/index.html), because the web view answers a folder's address
// with the app's first page.
//
//   node scripts/build-app.mjs [lab-folder]
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite, listFiles, plainFile } from "./build-site.mjs";
import { escape, readLook, siteCss } from "./site/pages.mjs";

const HERE = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** Letters and numbers only, so the same id is accepted by both the App Store and Google Play. */
const APP_ID = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){1,}$/i;
/** Java's own words, which Android refuses as a part of the id. */
const JAVA = new Set("abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while".split(" "));

/**
 * What a page of the app may reach: its own files and what it makes itself, never the internet. The wall has it too,
 * since a piece in a frame of the same origin could ask through the page around it.
 */
export const APP_POLICY =
  "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data: blob:; base-uri 'self'; form-action 'none'";

const PACKAGE = {
  private: true,
  type: "module",
  scripts: {
    ios: "cap sync ios && cap open ios",
    android: "cap sync android && cap open android",
    icons: "capacitor-assets generate --ios --android"
  },
  engines: { node: ">=24" },
  dependencies: {
    "@capacitor/android": "^9.2.1",
    "@capacitor/app": "^9.0.2",
    "@capacitor/core": "^9.2.1",
    "@capacitor/ios": "^9.2.1",
    "@capacitor/preferences": "^9.0.2"
  },
  devDependencies: { "@capacitor/assets": "^4.0.0", "@capacitor/cli": "^9.2.1" }
};

/** site/app.json, or a plain reason it can't be used. */
export function readApp(lab) {
  const file = join(lab, "site", "app.json");
  if (!existsSync(file)) throw new Error('There is no site/app.json yet. Start with { "version": 1, "name": "My Arcade", "id": "com.example.arcade" }; the id can never change once the app is in a store');
  if (!plainFile(lab, "site", "app.json")) throw new Error("site/app.json is a link; put the file itself there");
  let app;
  try {
    app = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`site/app.json isn't JSON (${error.message})`, { cause: error });
  }
  if (!app || typeof app !== "object" || Array.isArray(app)) throw new Error("site/app.json isn't an object");
  if ((app.version ?? 1) !== 1) throw new Error(`site/app.json is version ${app.version}; this builder reads 1`);
  if (!text(app.name)) throw new Error('site/app.json needs a "name", the one under the app\'s icon');
  if (typeof app.id !== "string" || !APP_ID.test(app.id)) throw new Error('site/app.json needs an "id" such as com.example.arcade: letters and numbers between dots');
  const word = app.id.split(".").find((part) => JAVA.has(part));
  if (word) throw new Error(`site/app.json's "id" can't have "${word}" between its dots: Android refuses it`);
  if (app.pieces !== undefined && !(Array.isArray(app.pieces) && app.pieces.every((p) => typeof p === "string"))) throw new Error('site/app.json "pieces" is a list of experiment names, in the order the app shows them');
  return { ...app, name: text(app.name), line: text(app.line) };
}

const REMOTE = String.raw`(?:https?:)?//[^"'\x60\s)]+`;
/** Ways a page asks the internet for code or styles. A plain link to a web page isn't one. */
const LOADS = [
  new RegExp(String.raw`<script\b[^>]*\ssrc\s*=\s*["']?(${REMOTE})`, "i"),
  new RegExp(String.raw`<link\b(?=[^>]*\brel\s*=\s*["']?(?:stylesheet|modulepreload|preload))[^>]*\shref\s*=\s*["']?(${REMOTE})`, "i"),
  new RegExp(String.raw`<script\b[^>]*importmap[^>]*>[^<]*["'](${REMOTE})`, "i"),
  new RegExp(String.raw`\b(?:from|import|importScripts|Worker)\s*\(?\s*["'\x60](${REMOTE})`),
  new RegExp(String.raw`@import\s+(?:url\(\s*)?["']?(${REMOTE})`, "i")
];
const blank = (c) => " ".repeat(c.length);
/** A page's comments blanked, every character in its place. */
const uncommented = (html) => html.replace(/<!--[^]*?-->/g, blank);
/** The same for code, but only comments that start a line: elsewhere the marks may be inside text, as in "image/*". */
const uncommentedCode = (source) => source.replace(/^[ \t]*\/\*[^]*?\*\//gm, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
/** Ways it asks for something a piece may well play without: pictures, sounds, pages, data. */
const ASKS = [
  new RegExp(String.raw`<(?:img|audio|video|source|track|iframe|embed|input)\b[^>]*\s(?:src|srcset|poster)\s*=\s*["']?(${REMOTE})`, "i"),
  new RegExp(String.raw`\burl\(\s*["']?(${REMOTE})`, "i"),
  new RegExp(String.raw`\b(?:fetch|Request|Audio|EventSource|WebSocket|sendBeacon)\(\s*["'\x60]((?:https?:|wss?:)?//[^"'\x60\s)]+)`),
  new RegExp(String.raw`\.open\(\s*["']\w+["']\s*,\s*["'\x60](${REMOTE})`),
  // Phaser's loader, which the Lab's game starter uses.
  new RegExp(String.raw`\bload\.\w+\([^()]*?["'\x60](${REMOTE})`),
  new RegExp(String.raw`\.src\s*=\s*["'\x60](${REMOTE})`)
];
const first = (patterns, source) => {
  const live = uncommentedCode(uncommented(source));
  for (const pattern of patterns) {
    const found = pattern.exec(live);
    if (found) return found[1];
  }
  return undefined;
};
/** The first address `source` loads code or styles from, if any. */
export const loadsFromInternet = (source) => first(LOADS, source);
/** The first address `source` asks for anything else, if any. */
export const asksInternet = (source) => first(ASKS, source);

/**
 * Runs in a piece's page before its own code: `localStorage` becomes the piece's own part of the app's, so two games
 * that both keep "best" don't share it, and one that clears it clears only its own.
 */
function ownStorage(piece) {
  const all = window.localStorage;
  const mine = `${piece}:`;
  const names = () => Object.keys(all).filter((k) => k.startsWith(mine)).map((k) => k.slice(mine.length));
  const api = {
    getItem: (k) => all.getItem(mine + k),
    setItem: (k, v) => all.setItem(mine + k, v),
    removeItem: (k) => all.removeItem(mine + k),
    clear: () => names().forEach((k) => all.removeItem(mine + k)),
    key: (i) => names()[i] ?? null
  };
  const view = new Proxy({}, {
    get: (_, k) => (k === "length" ? names().length : typeof k !== "string" ? undefined : Object.hasOwn(api, k) ? api[k] : (api.getItem(k) ?? Object.prototype[k])),
    set: (_, k, v) => (api.setItem(k, v), true),
    has: (_, k) => Object.hasOwn(api, k) || names().includes(k),
    deleteProperty: (_, k) => (api.removeItem(k), true),
    ownKeys: () => names(),
    getOwnPropertyDescriptor: (_, k) => (names().includes(k) ? { value: api.getItem(k), writable: true, enumerable: true, configurable: true } : undefined)
  });
  Object.defineProperty(window, "localStorage", { value: view, configurable: true });
}

/**
 * A piece's page with the policy and its own storage ahead of everything in it, right after its doctype. A browser
 * makes the head for them there, and takes the page's own <html> and <head> tags as it reads on.
 */
export function pieceInApp(html, id) {
  // The charset goes first: it counts only near the top of a page, and a phone sends none with the file.
  const ours = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${APP_POLICY}"><script>(${ownStorage})(${JSON.stringify(id)})</script>`;
  const end = /^(?:\s|<!--[^]*?-->|<\?[^>]*>)*(?:<!doctype[^>]*>)?/i.exec(html)[0].length;
  return `${html.slice(0, end)}${ours}${html.slice(end)}`;
}

function arcadePage(app, pieces, look) {
  const cards = pieces.map(
    (p) => `        <li><button type="button" class="type-${p.type}" data-piece="${escape(p.id)}" data-title="${escape(p.title)}">
          ${p.cover ? `<img src="${escape(p.cover)}" alt="" loading="lazy" />` : `<span class="drawn" aria-hidden="true">${escape(p.title)}</span>`}
          <strong>${escape(p.title)}</strong>${p.line ? `\n          <span class="line">${escape(p.line)}</span>` : ""}
        </button></li>`
  );
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${APP_POLICY}" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="${escape(look.colors.paper)}" />
    <meta name="lab-arcade" content="1" />
    <title>${escape(app.name)}</title>
    <link rel="stylesheet" href="app.css" />
    <script src="shell.js"></script>
    <script src="app.js" defer></script>
  </head>
  <body>
    <main id="wall">
      <h1>${escape(app.name)}</h1>${app.line ? `\n      <p>${escape(app.line)}</p>` : ""}
      <ul>
${cards.join("\n")}
      </ul>
    </main>
    <section id="playing" hidden aria-labelledby="now">
      <header><button type="button" id="back">Back</button><h2 id="now"></h2></header>
      <div id="stage"></div>
    </section>
  </body>
</html>
`;
}

/** Capacitor writes the id into its projects only when it makes them, so a later change would be missed in silence. */
function checkProjects(folder, id) {
  for (const [file, has] of [
    ["ios/App/App.xcodeproj/project.pbxproj", `PRODUCT_BUNDLE_IDENTIFIER = ${id};`],
    ["android/app/build.gradle", `"${id}"`]
  ]) {
    const path = join(folder, file);
    if (existsSync(path) && !readFileSync(path, "utf8").includes(has)) throw new Error(`app/${file} was made for another id than ${id} in site/app.json. Put the old id back, or change it in that project too`);
  }
}

/** Builds `lab`'s app into `lab`/app. Returns the pieces in it and everything left out, named. */
export function buildApp(lab) {
  const app = readApp(lab);
  const folder = join(lab, "app");
  const www = join(folder, "www");
  const config = join(folder, "capacitor.config.json");
  for (const path of [folder, www, config, ...["package.json", ".gitignore", "assets", "assets/icon.png"].map((f) => join(folder, f))])
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} is a link; take it away and build again`);
  checkProjects(folder, app.id);
  let old = {};
  try {
    if (existsSync(config)) old = JSON.parse(readFileSync(config, "utf8")) ?? {};
  } catch (error) {
    throw new Error(`app/capacitor.config.json isn't JSON (${error.message})`, { cause: error });
  }
  const scratch = mkdtempSync(join(tmpdir(), "lab-app-"));
  const work = join(folder, `.www-${process.pid}`);
  try {
    const site = join(scratch, "site");
    const built = buildSite(lab, { out: site });
    const left = [...built.left];
    const shown = new Map(built.pieces.filter((p) => p.kind === "experiment").map((p) => [p.id, p]));
    const wanted = app.pieces ? [...new Set(app.pieces)] : [...shown.keys()];
    const pieces = [];
    rmSync(work, { recursive: true, force: true });
    mkdirSync(join(work, "pieces"), { recursive: true });
    if (existsSync(join(site, "pieces", "_lab"))) cpSync(join(site, "pieces", "_lab"), join(work, "pieces", "_lab"), { recursive: true });
    const shared = existsSync(join(work, "pieces", "_lab")) ? listFiles(join(work, "pieces", "_lab")) : [];
    // A shared page can carry no one piece's storage or policy, so none is ever in the app, however a piece names it.
    for (const f of shared) if (/\.html?$/i.test(f)) rmSync(join(work, "pieces", "_lab", f));
    for (const id of wanted) {
      const piece = shown.get(id);
      if (!piece) {
        left.push(`${id} is in site/app.json but isn't an experiment shown on the site; left out of the app`);
        continue;
      }
      const from = join(site, "pieces", id);
      const pages = listFiles(from).filter((f) => /\.(html?|m?js|css)$/i.test(f)).map((f) => [f, readFileSync(join(from, f), "utf8")]);
      const sharedPage = shared.find((f) => /\.html?$/i.test(f) && pages.some(([, source]) => source.includes(`_lab/${f}`)));
      if (sharedPage) {
        left.push(`${id} opens the shared page _lab/${sharedPage}, which can't keep one piece's saves apart from another's; keep a copy of it in the experiment's folder. Left out of the app`);
        continue;
      }
      const uses = shared.filter((f) => /\.(m?js|css)$/i.test(f) && pages.some(([, source]) => source.includes(`_lab/${f}`))).map((f) => [`_lab/${f}`, readFileSync(join(work, "pieces", "_lab", f), "utf8")]);
      const remote = [...pages, ...uses].map(([f, source]) => [f, loadsFromInternet(source)]).find(([, address]) => address);
      if (remote) {
        left.push(`${id} loads ${remote[1]} from the internet (in ${remote[0]}), so it can't play inside an app; keep a copy of it in the experiment's folder. Left out of the app`);
        continue;
      }
      const asks = [...pages, ...uses].map(([f, source]) => [f, asksInternet(source)]).find(([, address]) => address);
      if (asks) left.push(`${id} asks the internet for ${asks[1]} (in ${asks[0]}). It is in the app, which never gets that, so check that it plays without it`);
      cpSync(from, join(work, "pieces", id), { recursive: true });
      for (const [f, source] of pages) if (/\.html?$/i.test(f)) writeFileSync(join(work, "pieces", id, f), pieceInApp(source, id));
      if (piece.cover) {
        mkdirSync(join(work, "covers"), { recursive: true });
        copyFileSync(join(site, piece.cover), join(work, piece.cover));
      }
      pieces.push(piece);
    }
    if (!pieces.length) throw new Error(`There is nothing to put in the app: switch on an experiment in site/site.json first${left.length ? `\n${left.join("\n")}` : ""}`);
    const { look } = readLook(built.look);
    cpSync(join(site, "fonts"), join(work, "fonts"), { recursive: true });
    writeFileSync(join(work, "index.html"), arcadePage(app, pieces, look));
    writeFileSync(join(work, "app.css"), siteCss(look, HERE("./app/app.css")));
    writeFileSync(join(work, "app.js"), HERE("./app/app.js"));
    writeFileSync(join(work, "shell.js"), HERE("./site/shell.js"));
    rmSync(www, { recursive: true, force: true });
    renameSync(work, www);
    // Settings added by hand stay; the ones that come from app.json and the look are always the builder's.
    const settings = {
      ...old,
      appId: app.id,
      appName: app.name,
      webDir: "www",
      backgroundColor: look.colors.paper,
      ios: { contentInset: "never", scrollEnabled: false, ...old.ios },
      plugins: { ...old.plugins, SystemBars: { insetsHandling: "css", ...old.plugins?.SystemBars, style: look.scheme === "dark" ? "DARK" : "LIGHT" } }
    };
    writeFileSync(config, `${JSON.stringify(settings, null, 2)}\n`);
    if (!existsSync(join(folder, "package.json"))) writeFileSync(join(folder, "package.json"), `${JSON.stringify({ name: app.id.split(".").at(-1).toLowerCase(), ...PACKAGE }, null, 2)}\n`);
    if (!existsSync(join(folder, ".gitignore"))) writeFileSync(join(folder, ".gitignore"), "node_modules/\n/www/\n/.www-*/\n");
    const icon = join(lab, "site", "app-icon.png");
    if (existsSync(icon) && !plainFile(lab, "site", "app-icon.png")) left.push("site/app-icon.png is a link, so it isn't used; put the picture itself there");
    else if (existsSync(icon)) {
      mkdirSync(join(folder, "assets"), { recursive: true });
      copyFileSync(icon, join(folder, "assets", "icon.png"));
    } else left.push("site/app-icon.png (1024 by 1024) is missing, so the app has Capacitor's own icon, which a store won't take");
    return { folder, pieces: pieces.map((p) => p.id), files: listFiles(www), left };
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { folder, pieces, files, left } = buildApp(process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url)));
    for (const line of left) console.log(`Note: ${line}`);
    const first = !existsSync(join(folder, "node_modules"));
    console.log(`Built ${join(folder, "www")}: ${pieces.length} piece(s), ${files.length} file(s). Nothing was sent anywhere.`);
    console.log(`Next, in ${folder}: ${first ? "npm install, then " : ""}${existsSync(join(folder, "ios")) ? "npm run ios" : "npx cap add ios, then npm run ios"} (or the same with android).`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
