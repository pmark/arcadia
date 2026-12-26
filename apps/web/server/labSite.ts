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
import { LAYOUT_NAME, PAGE_ID, SITE_LAYOUTS, SITE_RESERVED, pageIdFrom, type LabSiteView, type PieceStatus, type SiteChange, type SitePage, type SitePiece } from "../src/contract/labSite.ts";

export const LAB_SITE_ENV = "ARCADIA_LAB_SITE";
/** Off unless ARCADIA_LAB_SITE=1, until the plan's proving step turns it on. */
export const labSiteOn = (env: NodeJS.ProcessEnv = process.env) => env[LAB_SITE_ENV] === "1";

/** The template's site files, by their template path (the Lab's own names: _github is .github, _gitignore is .gitignore). */
const SITE_FILES = ["wrangler.jsonc", "_github/workflows/deploy.yml", "worker/index.js", "_gitignore", "scripts/build-site.mjs", "scripts/serve-site.mjs", "site/FORMAT.md"];
/**
 * SHA-256 (first 16 hex) of every earlier version of those files Arcadia's template shipped, from
 * `git log -- templates/lab/<file>`: a Lab file matching one was never changed by hand.
 */
const EARLIER: Record<string, string[]> = {
  "wrangler.jsonc": ["1608d3cb2f50494b", "bf08f0e8c77360b4"],
  "_github/workflows/deploy.yml": ["b62781d3ebfdc1c7"],
  "worker/index.js": ["45d5e2e1a6e94862", "999b46c062ab27b0"],
  _gitignore: ["8fa716dadb80e7e3"],
  "scripts/build-site.mjs": ["62fb4049bd8cf597", "c792cf5928f2fd0c"],
  "scripts/serve-site.mjs": ["13b7cdd1f19c5f59"],
  "scripts/site/lab.js": ["c6b40850d2d5a588"],
  "site/FORMAT.md": ["ce9dbc4323969591", "e17e486fe388f29f"]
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

/** Lab paths to write, from the template (null: site/site.json, made here), and those left because they were changed by hand. */
export interface UpToDate { write: { to: string; from: string | null }[]; kept: string[] }

/** What bringing the Lab up to date would do; writes nothing. */
export function upToDatePlan(lab: string, templateDir: string): UpToDate {
  const plan: UpToDate = { write: [], kept: [] };
  const files = [...SITE_FILES, ...walk(templateDir, "scripts/site")];
  for (const t of files) {
    const to = labName(t);
    const want = readFileSync(join(templateDir, t));
    const at = join(lab, to);
    if (!existsSync(at)) plan.write.push({ to, from: t });
    else {
      const have = readFileSync(at);
      if (have.equals(want)) continue;
      if ((EARLIER[t] ?? []).includes(sha(have))) plan.write.push({ to, from: t });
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
function jsonc(text: string): unknown {
  return JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, s: string | undefined) => s ?? "").replace(/,(\s*[}\]])/g, "$1"));
}

const DEPLOYS = /wrangler(?:@[\w.^~-]+)?\s+(?:deploy|publish|pages\s+deploy)|cloudflare\/wrangler-action|cloudflare\/pages-action/i;

/** One sentence naming the Lab's file that could still publish experiments/ as it is, or null. */
export function deployRisk(lab: string): string | null {
  const tail = "could still publish every experiment, hidden ones too, so Your site keeps its changes on this computer and won't push them until it stops.";
  for (const other of ["wrangler.toml", "wrangler.json"]) if (existsSync(join(lab, other))) return `${other} ${tail}`;
  let dir: unknown;
  try {
    const config = jsonc(readFileSync(join(lab, "wrangler.jsonc"), "utf8")) as { assets?: { directory?: unknown }; site?: unknown };
    dir = config.site ? null : config.assets?.directory;
  } catch {
    dir = existsSync(join(lab, "wrangler.jsonc")) ? null : PUBLIC;
  }
  if (typeof dir !== "string" || dir.replace(/^\.\//, "").replace(/\/$/, "") !== PUBLIC) return `wrangler.jsonc doesn't serve only ${PUBLIC}/ and ${tail}`;
  const flows = join(lab, ".github", "workflows");
  for (const f of existsSync(flows) ? readdirSync(flows).filter((n) => /\.ya?ml$/.test(n)).sort() : []) {
    const words = readFileSync(join(flows, f), "utf8").replace(/^\s*#.*$/gm, "");
    if (DEPLOYS.test(words)) return `.github/workflows/${f} deploys the Lab on a push and ${tail}`;
  }
  return null;
}

type Doc = Record<string, unknown> & { pieces?: unknown; pages?: unknown };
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
const pagesOf = (doc: Doc): Entry[] => (Array.isArray(doc.pages) && doc.pages.length ? entries(doc.pages) : implied());

/** The cover file of a piece, or null. */
export function coverOf(lab: string, id: string): string | null {
  for (const ext of COVER_TYPES) if (existsSync(join(lab, "site", "covers", `${id}${ext}`))) return `site/covers/${id}${ext}`;
  return null;
}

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
  if (change.op === "capture" || change.op === "cover") return { did: [] };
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
  if ((doc.look ?? "newsprint") !== (was.look ?? "newsprint")) n++;
  return n;
}

export interface ViewInput { lab: string; doc: Doc; published: Doc | null; experiments: string[]; risk: string | null; did: string[]; coverHref: (id: string, file: string) => string }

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
    return { id, kind, title: typeof e?.title === "string" && e.title.trim() ? e.title.trim().slice(0, 80) : kind === "experiment" ? own(id) : id, shown, embed: e?.embed !== false, status: status(shown, id), cover: file ? v.coverHref(id, file) : null };
  };
  const shownCount = listed.filter((p) => p.shown === true).length;
  const pages: SitePage[] = pagesOf(v.doc)
    .filter((p) => PAGE_ID.test(p.id) && (SITE_LAYOUTS as readonly unknown[]).includes(p.layout))
    .map((p) => ({ id: p.id, title: typeof p.title === "string" && p.title.trim() ? p.title.trim() : LAYOUT_NAME[p.layout as keyof typeof LAYOUT_NAME], layout: p.layout as SitePage["layout"], pieces: Array.isArray(p.places) ? p.places.length : shownCount }));
  return {
    pages,
    pieces: [
      ...v.experiments.map((id) => piece(id, listed.find((p) => p.id === id), "experiment")),
      ...listed.filter((p) => p.kind && p.kind !== "experiment" && ["link", "post", "borrowed"].includes(p.kind as string)).map((p) => piece(p.id, p, p.kind as SitePiece["kind"]))
    ],
    pending: pendingChanges(v.doc, v.published),
    risk: v.risk,
    did: v.did
  };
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
