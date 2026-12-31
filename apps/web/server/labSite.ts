/**
 * Your site (src/contract/labSite.ts; docs/design/lab-site/README.md): what the Operator app does to a
 * Lab's site/ files; lab.ts commits each change like a new experiment. Nothing here builds or publishes.
 * bringUpToDate gives a Lab made before sites the template's site files (one the template once shipped
 * is replaced; one changed by hand is left and named; a new site.json lists every experiment hidden).
 * deployRisk names the Lab's own file that could still publish experiments/; applyChange keeps unknown fields.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { OperatorError } from "../src/contract/operator.ts";
import { LAYOUT_NAME, LOOK_COLORS, PAGE_ID, SITE_LAYOUTS, SITE_RESERVED, pageIdFrom, type LabSiteView, type LookColor, type LookSpec, type PieceStatus, type SiteChange, type SiteLook, type SitePage, type SitePiece, type SitePlace } from "../src/contract/labSite.ts";

export const LAB_SITE_ENV = "ARCADIA_LAB_SITE";
/** Your site is available by default. Set ARCADIA_LAB_SITE=0 to turn it off. */
export const labSiteOn = (env: NodeJS.ProcessEnv = process.env) => env[LAB_SITE_ENV] !== "0";

/** The template's site files, by their template path (the Lab's own names: _github is .github, _gitignore is .gitignore). */
const SITE_FILES = ["wrangler.jsonc", "_github/workflows/deploy.yml", "worker/index.js", "_gitignore", "scripts/build-site.mjs", "scripts/serve-site.mjs", "scripts/build-app.mjs", "scripts/add-games.mjs", "site/FORMAT.md"];
/**
 * SHA-256 (first 16 hex) of every version of the template's site files Arcadia shipped, the current one last. A
 * Lab file matching one was never changed by hand, so it is brought up to date. When you change a template file, add
 * its new hash at the end and keep the old ones; labSite.test.ts fails until you do.
 */
export const SHIPPED_FILES: Record<string, string[]> = {
  "wrangler.jsonc": ["1608d3cb2f50494b", "bf08f0e8c77360b4", "319cb0b44dd6bbda", "d9f1ceaed1100c7c", "d6c2bfd729a208a4"],
  "_github/workflows/deploy.yml": ["b62781d3ebfdc1c7", "75d02408ef520fc1"],
  "worker/index.js": ["45d5e2e1a6e94862", "999b46c062ab27b0", "e4a81ddd399aee23", "4331752316730f16", "42d1c92c5cdc4a56", "2e1a2d8d8dce6a13", "b95cc3318f21ff39", "4ed3fd536d38d6cc"],
  _gitignore: ["8fa716dadb80e7e3", "fdd79a313c899d98"],
  "scripts/build-site.mjs": ["62fb4049bd8cf597", "c792cf5928f2fd0c", "fc31c61df7ae12a7", "4037c7851b2bc3f9", "987ec807b02e91c4", "29a5af30f12fc2d7", "27662f432ac3cb1d", "3725ae73614273ed", "763fbe93852b03dd", "32221856bf74ca21", "849129a4dd210726", "c88eb2983b4a821c"],
  "scripts/serve-site.mjs": ["13b7cdd1f19c5f59", "774edf177125e77e", "3b5806ec17e25508", "ad3d1c97ac1aa8fc"],
  "site/FORMAT.md": ["ce9dbc4323969591", "e17e486fe388f29f", "12e5ece80c1cc0c0", "46b2a41dbda67270", "038dc254e2bc01ad", "85d21ff59964ea0a", "2413e35409f6a3a1", "49a6c311f7b992cd", "5cc1c5991fd7fd6e"],
  "scripts/build-app.mjs": ["66c4bf5c1858a62e"],
  "scripts/add-games.mjs": ["cd1b7c045e4afab1"],
  "scripts/app/app.css": ["2e7513327f9efe14"],
  "scripts/app/app.js": ["49e8172daaa61fc4"],
  "scripts/site/embed.js": ["7d82abf450c77d3f", "0e869de233eb61da"],
  "scripts/site/fonts/OFL.txt": ["705a497c781f6463"],
  "scripts/site/fonts/public-sans.woff2": ["5ed4d31c988e73b2"],
  "scripts/site/lab.js": ["c6b40850d2d5a588", "acfc01df896b25ba"],
  "scripts/site/looks/newsprint.json": ["d4cc1b3605ac1fc1"],
  "scripts/site/looks/night.json": ["27b436e2890f9e0c"],
  "scripts/site/pages.mjs": ["a4da67477a781c6e", "56b44dc649807aa6", "26730401545646a2", "65856b2e18a79368", "cd8bd787efead6a0", "48ad853b0c5e7498", "2ec1a55aac986c36"],
  "scripts/site/shell.js": ["b61455ac9fd9f319", "d77a4dff4ea7fa55", "45f3ed64b1ab403a", "442f84c75a49e86f"],
  "scripts/site/site.css": ["14e5353f20c126ae", "993cae689c8e42e7", "cd36acc0ee8f212b", "c87c212f9fb7d1d6", "abd21a4cea851067"],
  "scripts/site/site.js": ["96ac21459a395e04", "f52d5eb5b2e954a2", "85f31418544aace7", "29c8f1eceb8c38aa", "388f853c5c977c99"]
};
export const COVER_TYPES = [".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"];
const PUBLIC = "public-site";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const labName = (t: string) => t.replace(/^_github\//, ".github/").replace(/^_gitignore$/, ".gitignore");

function walk(root: string, dir = ""): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, join(dir, e.name)) : e.isFile() ? [join(dir, e.name).split(sep).join("/")] : []));
}

/** Writes whole, then renames into place. */
export function writeWhole(file: string, bytes: Buffer | string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, file);
}

/** Every template file a Lab's site is kept up to date with. */
export const siteFiles = (templateDir: string) => [...SITE_FILES, ...walk(templateDir, "scripts/site"), ...walk(templateDir, "scripts/app")];

/** Lab paths to write, from the template (null: site/site.json, made here), and those left because they were changed by hand. */
export interface UpToDate { write: { to: string; from: string | null }[]; kept: string[] }

/** What bringing the Lab up to date would do; writes nothing. */
export function upToDatePlan(lab: string, templateDir: string): UpToDate {
  const plan: UpToDate = { write: [], kept: [] };
  for (const t of siteFiles(templateDir)) {
    const to = labName(t);
    const want = readFileSync(join(templateDir, t));
    const at = join(lab, to);
    if (!existsSync(at)) plan.write.push({ to, from: t });
    else {
      const have = readFileSync(at);
      if (have.equals(want)) continue;
      if ((SHIPPED_FILES[t] ?? []).includes(sha(have))) plan.write.push({ to, from: t });
      else plan.kept.push(to);
    }
  }
  if (!existsSync(join(lab, "site", "site.json"))) plan.write.push({ to: "site/site.json", from: null });
  return plan;
}

/** Carries out the plan; site/site.json is made with every experiment hidden. */
export function bringUpToDate(lab: string, templateDir: string, plan: UpToDate, siteName: string, experiments: string[]): void {
  for (const w of plan.write) {
    if (w.from) {
      mkdirSync(dirname(join(lab, w.to)), { recursive: true });
      copyFileSync(join(templateDir, w.from), join(lab, w.to));
    } else writeDoc(lab, { version: 1, name: siteName, pieces: experiments.map((id) => ({ id, kind: "experiment", shown: false })) });
  }
}

/** JSON with // and /* comments, as Wrangler reads it (strings kept). */
export function jsonc(text: string): unknown {
  return JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, s: string | undefined) => s ?? "").replace(/,(\s*[}\]])/g, "$1"));
}

const DEPLOYS = /wrangler(?:@[\w.^~-]+)?[^\n]*\b(?:deploy|publish)\b|cloudflare\/wrangler-action|cloudflare\/pages-action/i;

/** One sentence naming the Lab's file that could still publish experiments/ as it is, or null. */
export function deployRisk(lab: string): string | null {
  const tail = "could still publish every experiment, hidden ones too, so Your site keeps its changes on this computer and won't push them until it stops.";
  for (const other of ["wrangler.toml", "wrangler.json"]) if (existsSync(join(lab, other))) return `${other} ${tail}`;
  let dir: unknown;
  try {
    const config = jsonc(readFileSync(join(lab, "wrangler.jsonc"), "utf8")) as { assets?: { directory?: unknown }; site?: unknown; env?: unknown; main?: unknown; build?: unknown };
    dir = config.site || config.env || config.build || (config.main && config.main !== "worker/index.js") ? null : config.assets?.directory;
  } catch {
    dir = existsSync(join(lab, "wrangler.jsonc")) ? null : PUBLIC;
  }
  if (typeof dir !== "string" || dir.replace(/^\.\//, "").replace(/\/$/, "") !== PUBLIC) return `wrangler.jsonc doesn't serve only ${PUBLIC}/ and ${tail}`;
  const output = join(lab, PUBLIC);
  if (existsSync(output) && realpathSync(output) !== join(realpathSync(lab), PUBLIC)) return `${PUBLIC}/ points outside its own folder and ${tail}`;
  const flows = join(lab, ".github", "workflows");
  for (const f of existsSync(flows) ? readdirSync(flows).filter((n) => /\.ya?ml$/.test(n)).sort() : []) {
    const words = readFileSync(join(flows, f), "utf8").replace(/^\s*#.*$/gm, "");
    if (DEPLOYS.test(words)) return `.github/workflows/${f} deploys the Lab on a push and ${tail}`;
  }
  return null;
}

export type Doc = Record<string, unknown> & { pieces?: unknown; pages?: unknown };
type Entry = Record<string, unknown> & { id: string };

export function readDoc(lab: string): Doc | null {
  try {
    const doc = JSON.parse(readFileSync(join(lab, "site", "site.json"), "utf8")) as unknown;
    return doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Doc) : null;
  } catch {
    return null;
  }
}

export function writeDoc(lab: string, doc: Doc): void {
  writeWhole(join(lab, "site", "site.json"), `${JSON.stringify(doc, null, 2)}\n`);
}

const entries = (v: unknown): Entry[] => (Array.isArray(v) ? v.filter((e): e is Entry => !!e && typeof e === "object" && typeof (e as Entry).id === "string") : []);
const implied = (): Entry[] => [{ id: "front", layout: "front" }];
/** The pages as the builder reads them: a site without any has one front page. */
export const pagesOf = (doc: Doc): Entry[] => (Array.isArray(doc.pages) && doc.pages.length ? entries(doc.pages) : implied());

/** The cover file of a piece, or null. */
export function coverOf(lab: string, id: string): string | null {
  for (const ext of COVER_TYPES) if (existsSync(join(lab, "site", "covers", `${id}${ext}`))) return `site/covers/${id}${ext}`;
  return null;
}

/** Pieces Take off removes from site.json (an experiment is only switched off). */
const TAKEN_OFF = new Set(["link", "post", "borrowed"]);

/** The Lab's experiment folders. */
export interface ChangeContext { experiments: string[] }

/** Applies one change to the site's document in place; returns what it did and, after taking a page off, the change that undoes it. */
export function applyChange(doc: Doc, change: SiteChange, ctx: ChangeContext): { did: string[]; undo?: SiteChange } {
  const pieces = Array.isArray(doc.pieces) ? (doc.pieces as unknown[]) : (doc.pieces = []) as unknown[];
  if (change.op === "show" || change.op === "embed") {
    let entry = entries(pieces).find((p) => p.id === change.piece);
    if (!entry) {
      if (!ctx.experiments.includes(change.piece)) throw new OperatorError("not_found", `There's no piece called ${change.piece}.`);
      pieces.push((entry = { id: change.piece, kind: "experiment" }));
    }
    if (change.op === "show") entry.shown = change.shown;
    else entry.embed = change.embed;
    return { did: [change.op === "show" ? (change.shown ? `${change.piece} goes up when you publish.` : `${change.piece} is only yours again.`) : change.embed ? `Others can put ${change.piece} on their sites.` : `Others can't put ${change.piece} on their sites.`] };
  }
  if (change.op === "hot") {
    doc.hot = change.hot;
    return { did: [change.hot ? "Visitors see what's hot once you publish." : "Visitors stop seeing play numbers once you publish."] };
  }
  if (change.op === "capture" || change.op === "cover" || change.op === "ask" || change.op === "add-link" || change.op === "read-site" || change.op === "borrow" || change.op === "add-post" || change.op === "edit-post") return { did: [] };
  if (change.op === "edit-piece") {
    const entry = entries(pieces).find((p) => p.id === change.piece);
    if (!entry || entry.kind !== "link") throw new OperatorError("not_found", `There's no link called ${change.piece}.`);
    const undo: SiteChange = { op: "edit-piece", piece: entry.id, title: String(entry.title ?? entry.id), line: String(entry.line ?? "") };
    entry.title = change.title;
    if (change.line) entry.line = change.line;
    else delete entry.line;
    return { did: [`${change.title} has its new name and line.`], undo };
  }
  if (change.op === "remove-piece") {
    const at = pieces.findIndex((p) => (p as Entry)?.id === change.piece);
    const entry = at < 0 ? undefined : (pieces[at] as Entry);
    if (!entry || !TAKEN_OFF.has(entry.kind as string)) throw new OperatorError("not_found", `There's no link, post or borrowed piece called ${change.piece}.`);
    pieces.splice(at, 1);
    const placements = pagesOf(doc).flatMap((page) => {
      if (!Array.isArray(page.places)) return [];
      const places = page.places as SitePlace[];
      const index = places.findIndex((p) => p?.piece === entry.id);
      if (index < 0) return [];
      const { size } = places[index];
      page.places = places.filter((p) => p?.piece !== entry.id);
      return [{ page: page.id, at: index, size: size === "medium" || size === "large" ? size : "small" as const }];
    });
    return { did: [`Took ${typeof entry.title === "string" ? entry.title : entry.id} off your site.`], undo: { op: "restore-piece", entry, at, post: null, placements } };
  }
  if (change.op === "restore-piece") {
    const entry = change.entry as Entry;
    if (typeof entry.id !== "string" || !PAGE_ID.test(entry.id) || !TAKEN_OFF.has(entry.kind as string)) throw new OperatorError("invalid", "That isn't a piece this site can bring back.");
    if (entries(pieces).some((p) => p.id === entry.id) || ctx.experiments.includes(entry.id)) throw new OperatorError("conflict", `"${entry.id}" was taken since.`);
    pieces.splice(Math.min(change.at, pieces.length), 0, entry);
    const pages = pagesOf(doc);
    for (const placement of change.placements ?? []) {
      const places = pages.find((page) => page.id === placement.page)?.places as SitePlace[] | undefined;
      if (Array.isArray(places) && !places.some((p) => p?.piece === entry.id)) {
        places.splice(placement.at, 0, { piece: entry.id, size: placement.size });
      }
    }
    return { did: [`Brought ${typeof entry.title === "string" ? entry.title : entry.id} back.`] };
  }
  if (change.op === "arrange") {
    const undo: Extract<SiteChange, { op: "arrange" }> = { op: "arrange" };
    const did: string[] = [];
    if (change.places !== undefined) {
      const page = pagesOf(doc).find((p) => p.id === change.page);
      if (!page) throw new OperatorError("not_found", `There's no page called ${change.page}.`);
      const known = new Set([...ctx.experiments, ...entries(pieces).map((p) => p.id)]);
      const unknown = change.places?.find((p) => !known.has(p.piece));
      if (unknown) throw new OperatorError("not_found", `There's no piece called ${unknown.piece}.`);
      if (change.places && new Set(change.places.map((p) => p.piece)).size !== change.places.length) throw new OperatorError("invalid", "A piece is placed once on a page.");
      doc.pages = pagesOf(doc);
      const real = entries(doc.pages).find((p) => p.id === page.id)!;
      Object.assign(undo, { page: page.id, places: Array.isArray(real.places) ? (real.places as SitePlace[]) : null });
      if (change.places) real.places = change.places;
      else delete real.places;
      did.push(`Arranged ${typeof real.title === "string" ? real.title : LAYOUT_NAME[real.layout as keyof typeof LAYOUT_NAME] ?? real.id}.`);
    }
    if (change.look !== undefined) {
      if (typeof change.look === "string" && !(SHIPPED as readonly string[]).includes(change.look)) throw new OperatorError("invalid", `There's no look called ${change.look}; there are ${SHIPPED.join(" and ")}.`);
      undo.look = (doc.look as string | LookSpec | undefined) ?? null;
      if (change.look === null) delete doc.look;
      else doc.look = change.look;
      did.push(`The look is ${typeof change.look === "object" && change.look ? change.look.label : change.look ?? "newsprint"} now; every piece keeps its place.`);
    }
    return { did, undo };
  }
  // Pages: the implied front page becomes a real one at the first change.
  const pages = pagesOf(doc).map((p) => p as unknown);
  doc.pages = pages;
  const list = entries(pages);
  const named = (id: string) => {
    const page = list.find((p) => p.id === id);
    if (!page) throw new OperatorError("not_found", `There's no page called ${id}.`);
    return page;
  };
  const taken = (id: string) => SITE_RESERVED.includes(id) || ctx.experiments.includes(id) || entries(pieces).some((p) => p.id === id) || list.some((p) => p.id === id);
  const free = (id: string, n = 2): string | null => (!taken(id) ? null : taken(`${id}-${n}`) ? free(id, n + 1) : `${id}-${n}`);
  const titleOf = (p: Entry) => (typeof p.title === "string" && p.title.trim() ? p.title.trim() : LAYOUT_NAME[p.layout as keyof typeof LAYOUT_NAME] ?? p.id);
  switch (change.op) {
    case "add-page": {
      const id = pageIdFrom(change.title);
      const instead = free(id);
      if (instead) throw new OperatorError("conflict", `"${id}" is already ${ctx.experiments.includes(id) ? "an experiment's address" : SITE_RESERVED.includes(id) ? "kept for the site itself" : "taken"}. Try "${instead}".`);
      pages.push({ id, title: change.title, layout: change.layout });
      return { did: [`Added the page ${change.title} at /${id}/.`] };
    }
    case "rename-page": {
      const page = named(change.page);
      page.title = change.title;
      return { did: [`Renamed the page to ${change.title}.`] };
    }
    case "layout": {
      const page = named(change.page);
      page.layout = change.layout;
      return { did: [`${titleOf(page)} is now a ${LAYOUT_NAME[change.layout].toLowerCase()}; every piece keeps its place.`] };
    }
    case "remove-page": {
      const page = named(change.page);
      if (list.length === 1) throw new OperatorError("conflict", "A site keeps at least one page. Change its layout instead.");
      const at = pages.indexOf(page);
      pages.splice(at, 1);
      return { did: [`Took ${titleOf(page)} off.`], undo: { op: "restore-page", page, at } };
    }
    case "restore-page": {
      const page = change.page as Entry;
      if (typeof page.id !== "string" || !PAGE_ID.test(page.id) || !(SITE_LAYOUTS as readonly unknown[]).includes(page.layout)) throw new OperatorError("invalid", "That isn't a page this site can bring back.");
      if (taken(page.id)) throw new OperatorError("conflict", `"${page.id}" was taken since; add the page again with another name.`);
      pages.splice(Math.min(change.at, pages.length), 0, page);
      return { did: [`Brought ${titleOf(page)} back.`] };
    }
  }
}

/** Changes since the last publish (null: never published), which only the operator can see. */
export function pendingChanges(doc: Doc, published: Doc | null): number {
  const was: Doc = published ?? { pieces: [], pages: [] };
  const fields = (p: Entry | undefined) => JSON.stringify(p ? [p.shown === true, p.embed !== false, p.title ?? null, p.line ?? null, p.type ?? null, p.address ?? null] : null);
  const now = new Map(entries(doc.pieces).map((p) => [p.id, p]));
  const before = new Map(entries(was.pieces).map((p) => [p.id, p]));
  let n = 0;
  for (const id of new Set([...now.keys(), ...before.keys()])) {
    const a = now.get(id);
    const b = before.get(id);
    if ((a?.shown === true || b?.shown === true) && fields(a) !== fields(b)) n++;
  }
  const pageMap = (d: Doc) => new Map((Array.isArray(d.pages) ? entries(d.pages) : []).map((p, i) => [p.id, JSON.stringify([i, p])]));
  const pa = pageMap(doc);
  const pb = pageMap(was);
  for (const id of new Set([...pa.keys(), ...pb.keys()])) if (pa.get(id) !== pb.get(id)) n++;
  if (JSON.stringify(doc.look ?? "newsprint") !== JSON.stringify(was.look ?? "newsprint")) n++;
  if ((doc.hot !== false) !== (was.hot !== false)) n++;
  return n;
}

export interface ViewInput { lab: string; doc: Doc; published: Doc | null; experiments: string[]; risk: string | null; did: string[]; coverHref: (id: string, file: string) => string; iris: boolean }

export function siteView(v: ViewInput): LabSiteView {
  const listed = entries(v.doc.pieces);
  const was = new Map(entries(v.published?.pieces).map((p) => [p.id, p.shown === true]));
  const status = (shown: boolean, id: string): PieceStatus => (shown ? (was.get(id) ? "live" : "up") : was.get(id) ? "down" : "you");
  const own = (id: string): string => {
    try {
      const meta = JSON.parse(readFileSync(join(v.lab, "experiments", id, "experiment.json"), "utf8")) as { title?: unknown };
      return typeof meta.title === "string" && meta.title.trim() ? meta.title.trim().slice(0, 80) : id;
    } catch {
      return id;
    }
  };
  const piece = (id: string, e: Entry | undefined, kind: SitePiece["kind"]): SitePiece => {
    const shown = e?.shown === true;
    const file = coverOf(v.lab, id);
    const post = kind === "post" ? readPostFile(v.lab, id) : null;
    const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
    return { id, kind, title: str(e?.title)?.slice(0, 80) ?? post?.title ?? post?.date ?? (kind === "experiment" ? own(id) : id), shown, embed: e?.embed !== false, status: status(shown, id), cover: file ? v.coverHref(id, file) : null, line: str(e?.line), date: post?.date ?? str(e?.date), address: str(e?.address), words: post?.words ?? null, ...(kind === "borrowed" ? { maker: str(e?.maker) } : {}) };
  };
  const shownCount = listed.filter((p) => p.shown === true).length;
  const shownIds = listed.filter((p) => p.shown === true && typeof p.id === "string").map((p) => p.id);
  const pages: SitePage[] = pagesOf(v.doc)
    .filter((p) => PAGE_ID.test(p.id) && (SITE_LAYOUTS as readonly unknown[]).includes(p.layout))
    .map((p) => ({ id: p.id, title: typeof p.title === "string" && p.title.trim() ? p.title.trim() : LAYOUT_NAME[p.layout as keyof typeof LAYOUT_NAME], layout: p.layout as SitePage["layout"], pieces: Array.isArray(p.places) ? p.places.length : shownCount, places: Array.isArray(p.places) ? entries(p.places.map((x: { piece?: unknown }) => ({ ...x, id: x?.piece }))).map((x) => ({ piece: x.id, size: x.size === "medium" || x.size === "large" ? x.size : "small" })) : shownIds.map((piece) => ({ piece, size: "small" as const })) }));
  return {
    pages,
    pieces: [
      ...v.experiments.map((id) => piece(id, listed.find((p) => p.id === id), "experiment")),
      ...listed.filter((p) => p.kind && p.kind !== "experiment" && ["link", "post", "borrowed"].includes(p.kind as string)).map((p) => piece(p.id, p, p.kind as SitePiece["kind"]))
    ],
    pending: pendingChanges(v.doc, v.published),
    risk: v.risk,
    did: v.did,
    hot: v.doc.hot !== false,
    look: lookOf(v.lab, v.doc.look),
    looks: SHIPPED.map((name) => ({ name, label: shipped(v.lab, name).label })),
    iris: v.iris
  };
}

// ---- looks ----

const SHIPPED = ["newsprint", "night"] as const;
const HEX = /^#[0-9a-f]{6}$/i;
/** Ink on paper, for a colour a look leaves out or a Lab without the template's looks yet. */
const plain = (k: LookColor) => (["paper", "tile", "onAccent", "drawnInk"].includes(k) ? "#fbf2e1" : "#1c1814");
function shipped(lab: string, name: string): SiteLook {
  try {
    const raw = JSON.parse(readFileSync(join(lab, "scripts", "site", "looks", `${name}.json`), "utf8")) as { label?: string; scheme?: string; colors?: Record<string, string> };
    return { name, label: raw.label ?? name, scheme: raw.scheme === "dark" ? "dark" : "light", colors: Object.fromEntries(LOOK_COLORS.map((k) => [k, HEX.test(raw.colors?.[k] ?? "") ? raw.colors![k] : plain(k)])) as Record<LookColor, string>, made: false };
  } catch {
    return { name, label: name === "night" ? "Night" : "Newsprint", scheme: "light", colors: Object.fromEntries(LOOK_COLORS.map((k) => [k, plain(k)])) as Record<LookColor, string>, made: false };
  }
}

/** The site's look as the builder draws it: a shipped look by name, or one made from words on a shipped look. */
export function lookOf(lab: string, look: unknown): SiteLook {
  if (typeof look === "string") return shipped(lab, (SHIPPED as readonly string[]).includes(look) ? look : "newsprint");
  if (!look || typeof look !== "object") return shipped(lab, "newsprint");
  const spec = look as LookSpec;
  const base = shipped(lab, spec.base === "night" ? "night" : "newsprint");
  const colors = { ...base.colors };
  for (const k of LOOK_COLORS) if (HEX.test(spec.colors?.[k] ?? "")) colors[k] = spec.colors[k]!;
  return { name: "made", label: typeof spec.label === "string" ? spec.label.slice(0, 40) : "Made from words", scheme: spec.scheme === "dark" ? "dark" : "light", colors, made: true };
}

const channel = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG contrast of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const mix = (hex: string, to: string, t: number) => `#${[0, 2, 4].map((i) => Math.round(parseInt(hex.slice(1 + i, 3 + i), 16) * (1 - t) + parseInt(to.slice(1 + i, 3 + i), 16) * t).toString(16).padStart(2, "0")).join("")}`;
/** Words on their ground: each pair must reach 4.5:1 (WCAG AA for text). */
const PAIRS: [LookColor, LookColor, string][] = [["ink", "paper", "the words"], ["soft", "paper", "the quieter words"], ["accent", "paper", "the links"], ["onAccent", "accent", "the words on buttons"], ["tileInk", "tile", "the words on tiles"], ["drawnInk", "drawn", "the words on title cards"]];

/** A look from words, checked: a colour that isn't #rrggbb refuses it, and words too faint on their ground are made darker or lighter until they read. */
export function checkLook(lab: string, raw: unknown): { look: LookSpec; fixed: string[] } | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "Iris's look wasn't a set of colours, so the look stays as it was.";
  const r = raw as Partial<LookSpec>;
  const colors = (r.colors && typeof r.colors === "object" ? r.colors : {}) as Record<string, unknown>;
  const bad = Object.entries(colors).find(([k, v]) => (LOOK_COLORS as readonly string[]).includes(k) && !(typeof v === "string" && HEX.test(v)));
  if (bad) return `Iris gave ${bad[0]} as "${String(bad[1]).slice(0, 20)}", which isn't a colour, so the look stays as it was.`;
  if (!LOOK_COLORS.some((k) => typeof colors[k] === "string")) return "Iris's look had no colours, so the look stays as it was.";
  const spec: LookSpec = { label: typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 40) : "Made from words", base: r.base === "night" ? "night" : "newsprint", scheme: r.scheme === "dark" ? "dark" : "light", colors: Object.fromEntries(LOOK_COLORS.filter((k) => typeof colors[k] === "string").map((k) => [k, (colors[k] as string).toLowerCase()])) };
  const full = lookOf(lab, spec).colors;
  const fixed: string[] = [];
  for (const [fg, bg, what] of PAIRS) {
    const was = contrast(full[fg], full[bg]);
    if (was >= 4.5) continue;
    const to = contrast(full[bg], "#000000") >= contrast(full[bg], "#ffffff") ? "#000000" : "#ffffff";
    let t = 0;
    while (contrast(mix(full[fg], to, t), full[bg]) < 4.5 && t < 1) t = Math.min(1, t + 0.05);
    full[fg] = spec.colors[fg] = mix(full[fg], to, t);
    fixed.push(`${what} were too faint to read (${was.toFixed(1)}:1), so they are ${to === "#000000" ? "darker" : "lighter"} now (${contrast(full[fg], full[bg]).toFixed(1)}:1)`);
  }
  return { look: spec, fixed };
}

// ---- posts ----

const POST = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
export function readPostFile(lab: string, id: string): { title: string | null; date: string; words: string; source: string } | null {
  if (!PAGE_ID.test(id)) return null;
  try {
    const path = realpathSync(join(lab, "site", "posts", `${id}.md`));
    if (!path.startsWith(realpathSync(lab) + sep)) return null;
    const source = readFileSync(path, "utf8");
    const m = POST.exec(source);
    if (!m) return null;
    const field = (k: string) => new RegExp(`^${k}:\\s*(.*)$`, "m").exec(m[1])?.[1].replace(/^"(.*)"$/, "$1").trim() || null;
    const date = field("date");
    return date ? { title: field("title"), date, words: m[2].trim(), source } : null;
  } catch {
    return null;
  }
}
/** One site/posts/<id>.md, written whole; the title on one line with no front-matter breaks. */
export function writePostFile(lab: string, id: string, post: { title?: string; date: string; words: string }): void {
  const title = post.title?.replace(/[\r\n]+/g, " ").trim();
  writeWhole(join(lab, "site", "posts", `${id}.md`), `---\n${title ? `title: ${title}\n` : ""}date: ${post.date}\n---\n${post.words.replace(/\r\n/g, "\n").trim()}\n`);
}

// ---- Iris ----

/** One tool-less model turn (agentSdkRuntime.ts): the prompt in, her reply's text out. Throws when she can't answer. */
export type SiteIris = (prompt: string) => Promise<string>;

export function siteIrisPrompt(view: LabSiteView, page: SitePage, words: string): string {
  const byId = new Map(view.pieces.map((p) => [p.id, p]));
  const shown = view.pieces.filter((p) => p.shown);
  return [
    "You are Iris, Arcadia's design partner. The operator is arranging a page of their own public site and says what they want. You may change only two things: the order and sizes of the pieces on this page, and the site's look (colours). Never pieces' words, pictures or which pieces are public.",
    `The page "${page.title}" is a ${LAYOUT_NAME[page.layout].toLowerCase()}. Its pieces now, in order: ${page.places.map((p) => `${p.piece} (${p.size}${byId.get(p.piece) ? `, "${byId.get(p.piece)!.title}", ${byId.get(p.piece)!.kind}` : ""})`).join("; ") || "none"}.`,
    `Shown pieces it may also place: ${shown.map((p) => `${p.id} ("${p.title}", ${p.kind})`).join("; ") || "none"}. Sizes are small, medium and large.`,
    `The look now: ${view.look.label}, colours ${JSON.stringify(view.look.colors)}. Shipped looks: ${view.looks.map((l) => l.name).join(", ")}.`,
    "Colours: paper is the page, ink the words, soft the quieter words, rule the lines, accent links and buttons with onAccent on them, tile and tileInk the cards, drawn and drawnInk the title cards. Words must read clearly on their ground.",
    "",
    `The operator says: ${JSON.stringify(words)}`,
    "",
    'Reply with ONE JSON object only: {"say": "one plain sentence on what you changed", "places": [{"piece": "<id>", "size": "small" | "medium" | "large"}] (the whole page in order; leave out to keep it), "look": "<shipped look name>" or {"label": "...", "base": "newsprint" | "night", "scheme": "light" | "dark", "colors": {"paper": "#rrggbb", ...}} (leave out to keep it)}'
  ].join("\n");
}

/** Her answer as one arrange change, checked against the format, and what to tell the operator; anything else she said is left out. */
export function siteIrisChange(lab: string, view: LabSiteView, page: SitePage, reply: string): { change: Extract<SiteChange, { op: "arrange" }> | null; said: string[] } {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  const v = ((): Record<string, unknown> | null => {
    try {
      return start >= 0 ? (JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  })();
  if (!v || typeof v !== "object") return { change: null, said: ["Iris's answer wasn't a change the site can read, so nothing changed."] };
  const said = typeof v.say === "string" && v.say.trim() ? [`Iris: ${v.say.trim().slice(0, 300)}`] : [];
  const change: Extract<SiteChange, { op: "arrange" }> = { op: "arrange" };
  if (Array.isArray(v.places)) {
    const known = new Set(view.pieces.filter((p) => p.shown || page.places.some((q) => q.piece === p.id)).map((p) => p.id));
    const seen = new Set<string>();
    const places = (v.places as { piece?: unknown; size?: unknown }[]).filter((p) => typeof p?.piece === "string" && known.has(p.piece) && !seen.has(p.piece) && seen.add(p.piece)).map((p) => ({ piece: p.piece as string, size: p.size === "medium" || p.size === "large" ? p.size : ("small" as const) }));
    const dropped = (v.places as unknown[]).length - places.length;
    if (dropped) said.push(`Left out ${dropped} ${dropped === 1 ? "place" : "places"} naming no shown piece.`);
    if (JSON.stringify(places) !== JSON.stringify(page.places)) Object.assign(change, { page: page.id, places });
  }
  if (typeof v.look === "string") {
    if ((SHIPPED as readonly string[]).includes(v.look)) change.look = v.look;
    else said.push(`There's no look called ${v.look.slice(0, 40)}, so the look stays as it was.`);
  } else if (v.look !== undefined) {
    const checked = checkLook(lab, v.look);
    if (typeof checked === "string") said.push(checked);
    else {
      change.look = checked.look;
      if (checked.fixed.length) said.push(`In ${checked.look.label}, ${checked.fixed.join("; ")}.`);
    }
  }
  return change.places === undefined && change.look === undefined ? { change: null, said: [...said, "Nothing on the page or in the look changed."] } : { change, said };
}

/** Takes a picture of experiments/<name>/ running, from its own files only. */
export type Capture = (experiments: string, name: string) => Promise<Buffer>;

const PIECE_ORIGIN = "http://piece.lab.invalid";

/** The little of Playwright the capture uses. */
interface Route { request(): { url(): string; method(): string }; abort(): Promise<void>; fulfill(r: { status: number; body: string | Buffer; contentType?: string }): Promise<void> }
interface Page { route(m: string, h: (r: Route) => Promise<void>): Promise<void>; goto(u: string, o: { waitUntil: "load"; timeout: number }): Promise<unknown>; waitForTimeout(ms: number): Promise<void>; screenshot(o: { type: "png" }): Promise<Buffer> }
interface Chromium { launch(): Promise<{ newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }> }

/** The default: a headless Chromium on this host (Playwright), every request answered from the experiment's folder or the Lab's _lab/, nothing from the network. */
export function chromiumCapture(types: Record<string, string>): Capture {
  return async (experiments, name) => {
    // Optional on a host (the repository's own test browser): without it the capture fails and the title card stays.
    const names = ["@playwright/test", "playwright"];
    const { chromium } = (await import(/* @vite-ignore */ names[0]).catch(() => import(/* @vite-ignore */ names[1]))) as { chromium: Chromium };
    const root = realpathSync(experiments);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== PIECE_ORIGIN) return route.abort();
        // The piece's store answers as an empty one, so the picture shows it as a first visitor sees it.
        const kv = /^\/_lab\/kv\/[^/]+\/([^/]*)$/.exec(url.pathname);
        if (kv) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(route.request().method() !== "GET" ? { ok: true } : kv[1] ? { value: null } : { keys: [] }) });
        try {
          const owner = decodeURIComponent(url.pathname).split("/")[1];
          if (owner !== name && owner !== "_lab") throw new Error("elsewhere");
          let real = realpathSync(join(root, decodeURIComponent(url.pathname)));
          if (statSync(real).isDirectory()) real = realpathSync(join(real, "index.html"));
          const inside = relative(realpathSync(join(root, owner)), real);
          if (inside.startsWith("..") || !types[extname(real).toLowerCase()]) throw new Error("outside");
          return route.fulfill({ status: 200, body: readFileSync(real), contentType: types[extname(real).toLowerCase()] });
        } catch {
          return route.fulfill({ status: 404, body: "" });
        }
      });
      await page.goto(`${PIECE_ORIGIN}/${name}/`, { waitUntil: "load", timeout: 15_000 });
      await page.waitForTimeout(1500);
      return await page.screenshot({ type: "png" });
    } finally {
      await browser.close();
    }
  };
}
