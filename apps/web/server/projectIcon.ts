/**
 * A Project's own app icon, found in its checkout and served to the Operator
 * app (docs/design/themes/README.md, "The Project's own icon"). Read-only: it
 * never writes to the checkout. Only an image file inside the Project's folder
 * is ever read: a path that leaves it, or a link that leads out of it, a file
 * over ICON_MAX_BYTES, or bytes that aren't the image their extension names,
 * is no icon, and the room keeps its drawn mark.
 *
 * Which icon: the Project's `icon` setting (LoopSettings.icon) names one file,
 * or "none" for the room mark; unset or "auto" takes the first of
 * iconCandidates, a fixed and bounded list of the usual places (an iOS or
 * macOS app's AppIcon set, an Android launcher icon, a web app's
 * apple-touch-icon, icon, logo or favicon).
 */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { ICON_AUTO, ICON_NONE, OPERATOR_API_PREFIX } from "../src/contract/operator.ts";

/** Bigger than any app icon needs to be at the sizes the app draws it. */
export const ICON_MAX_BYTES = 256 * 1024;

const ICON_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

/** The API path of a Project's icon; `v` changes when the file does, so the browser may keep it. */
export const PROJECT_ICON_PATH = /^\/projects\/([a-z0-9][a-z0-9-]{0,63})\/icon$/;

export interface IconFile {
  /** Repo-relative, with forward slashes. */
  path: string;
  type: string;
  size: number;
  mtimeMs: number;
}

const inside = (root: string, full: string) => {
  const d = relative(root, full);
  return d !== "" && !d.startsWith("..") && !isAbsolute(d);
};

/** What the first bytes say the file is, or null when they match none of the icon types. */
function sniff(head: Buffer): string | null {
  const b = head;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "image/x-icon";
  if (!b.includes(0) && /<svg[\s>]/i.test(b.toString("utf8"))) return "image/svg+xml";
  return null;
}

/** A repo-relative path that could name an icon: no absolute path, no "..", an image extension. */
export function iconPathProblem(rel: string): string | null {
  const v = rel.replace(/\\/g, "/");
  if (!v || v.length > 300 || v.includes("\0") || isAbsolute(v) || v.startsWith("/") || v.split("/").includes("..")) return "An icon must be a file inside the project's folder, like public/icon.png.";
  if (!ICON_TYPES[extname(v).toLowerCase()]) return "An icon must be a .png, .jpg, .webp, .gif, .svg or .ico file.";
  return null;
}

/**
 * Opens `rel` inside `repoPath` and checks it is an icon: inside the folder
 * after links are followed, a regular file, at most ICON_MAX_BYTES, and the
 * image its extension names. `bytes` true reads the whole file too.
 */
function open(repoPath: string, rel: string, bytes: true): (IconFile & { bytes: Buffer }) | null;
function open(repoPath: string, rel: string, bytes?: false): IconFile | null;
function open(repoPath: string, rel: string, bytes = false): (IconFile & { bytes?: Buffer }) | null {
  const path = rel.replace(/\\/g, "/");
  if (iconPathProblem(path)) return null;
  const type = ICON_TYPES[extname(path).toLowerCase()];
  let root: string;
  let real: string;
  try {
    const base = resolve(repoPath);
    if (!inside(base, resolve(base, path))) return null;
    root = realpathSync(base);
    real = realpathSync(resolve(base, path));
  } catch {
    return null;
  }
  // Followed links must still land inside the Project's own folder.
  if (!inside(root, real)) return null;
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size === 0 || stat.size > ICON_MAX_BYTES) return null;
    // An SVG's <svg> may follow a long prolog, comment or metadata block, so
    // its whole (capped) file is read; the binary formats announce themselves
    // in their first bytes.
    const length = bytes || type === "image/svg+xml" ? stat.size : Math.min(stat.size, 1024);
    const buf = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const n = readSync(fd, buf, read, length - read, read);
      if (n === 0) break;
      read += n;
    }
    const head = buf.subarray(0, type === "image/svg+xml" ? read : Math.min(read, 1024));
    // An .svg must hold an <svg>; any other must be the very format its extension names.
    if (sniff(head) !== type) return null;
    return { path, type, size: stat.size, mtimeMs: stat.mtimeMs, ...(bytes ? { bytes: buf.subarray(0, read) } : {}) };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Names in `dir`, sorted, or none; bounded so a huge folder costs no more than a small one. */
function names(dir: string, limit = 200): string[] {
  try {
    return readdirSync(dir).slice(0, limit).sort();
  } catch {
    return [];
  }
}

/** The web places an icon usually sits, under one app's root. */
const WEB_FILES = [
  "public/apple-touch-icon.png",
  "public/icon.svg",
  "public/icon.png",
  "public/logo.svg",
  "public/logo.png",
  "public/favicon.svg",
  "public/favicon.png",
  "public/favicon.ico",
  "static/apple-touch-icon.png",
  "static/favicon.svg",
  "static/favicon.png",
  "app/icon.png",
  "app/icon.svg",
  "src/app/icon.png",
  "src/app/icon.svg",
  "apple-touch-icon.png",
  "favicon.svg",
  "favicon.ico"
];
/** Sub-apps whose icon is most likely the Project's public face, before the others in apps/. */
const FRONT_APPS = ["web", "app", "site", "marketing", "www", "frontend", "client"];
const ANDROID = ["xxxhdpi", "xxhdpi", "xhdpi"].map((d) => `android/app/src/main/res/mipmap-${d}/ic_launcher.png`);

/** An Xcode AppIcon set's biggest PNG that is still under the cap: the app's own icon. */
function appIconSet(repoPath: string, set: string): string[] {
  const dir = join(repoPath, set);
  return names(dir)
    .filter((n) => n.toLowerCase().endsWith(".png"))
    .map((n) => open(repoPath, `${set}/${n}`))
    .filter((f): f is IconFile => !!f)
    .sort((a, b) => b.size - a.size)
    .slice(0, 1)
    .map((f) => f.path);
}

/**
 * Every icon file found in the usual places, best first: an Arcadia icon in
 * docs/design, then a native app's own icon, then a web app's. Bounded: a
 * fixed list of paths plus one level of top-level and apps/ folders.
 */
export function iconCandidates(repoPath: string, { fresh = false }: { fresh?: boolean } = {}): IconFile[] {
  const held = found.get(repoPath);
  if (!fresh && held && Date.now() - held.at < CANDIDATES_MS) return held.files;
  const files = scan(repoPath);
  found.set(repoPath, { at: Date.now(), files });
  return files;
}

/**
 * A look through a checkout costs tens of milliseconds, and the portfolio is
 * read every 15 seconds, so what was found is kept a few minutes. The icon
 * shown is opened again on every read, so a changed or deleted file is seen
 * at once; Settings always looks afresh.
 */
const CANDIDATES_MS = 5 * 60_000;
const found = new Map<string, { at: number; files: IconFile[] }>();

function scan(repoPath: string): IconFile[] {
  const top = names(repoPath).filter((n) => !n.startsWith(".") && n !== "node_modules");
  const apps = names(join(repoPath, "apps")).filter((n) => !n.startsWith(".") && n !== "node_modules");
  const sets = [
    "ios/App/App/Assets.xcassets/AppIcon.appiconset",
    ...top.map((d) => `${d}/Assets.xcassets/AppIcon.appiconset`),
    ...apps.map((d) => `apps/${d}/ios/App/App/Assets.xcassets/AppIcon.appiconset`)
  ];
  const roots = ["", ...FRONT_APPS.flatMap((n) => [`apps/${n}`, n]), ...apps.filter((n) => !FRONT_APPS.includes(n)).map((n) => `apps/${n}`)];
  const paths = [
    "docs/design/icon.svg",
    "docs/design/icon.png",
    ...sets.flatMap((s) => appIconSet(repoPath, s)),
    ...ANDROID,
    ...roots.flatMap((r) => WEB_FILES.map((f) => (r ? `${r}/${f}` : f)))
  ];
  const seen = new Set<string>();
  const files: IconFile[] = [];
  for (const p of paths) {
    if (seen.has(p)) continue;
    seen.add(p);
    const file = open(repoPath, p);
    if (file) files.push(file);
    if (files.length >= 12) break;
  }
  return files;
}

/** The icon the Project shows: its chosen file, none, or the first found. */
export function findProjectIcon(repoPath: string, choice?: string | null): IconFile | null {
  const v = (choice ?? "").trim();
  if (v === ICON_NONE) return null;
  if (v && v !== ICON_AUTO) return open(repoPath, v);
  // The kept first find, opened again now; gone or changed, look afresh.
  const first = iconCandidates(repoPath)[0];
  if (!first) return null;
  const now = open(repoPath, first.path);
  if (now && now.size === first.size && now.mtimeMs === first.mtimeMs) return now;
  return iconCandidates(repoPath, { fresh: true })[0] ?? null;
}

/** The icon's bytes, checked again as they are read; `path` (a preview in Settings) must itself be an icon file. */
export function readProjectIcon(repoPath: string, choice?: string | null, path?: string | null): { type: string; bytes: Buffer } | null {
  const rel = path ?? findProjectIcon(repoPath, choice)?.path ?? null;
  if (!rel) return null;
  const file = open(repoPath, rel, true);
  return file ? { type: file.type, bytes: file.bytes } : null;
}

/** The address the app loads an icon from; `v` names this version of the file. */
export function projectIconUrl(slug: string, file: IconFile, preview = false): string {
  const v = createHash("sha1").update(`${file.path}\0${file.size}\0${file.mtimeMs}`).digest("hex").slice(0, 12);
  const base = `${OPERATOR_API_PREFIX}/projects/${encodeURIComponent(slug)}/icon`;
  return preview ? `${base}?path=${encodeURIComponent(file.path)}&v=${v}` : `${base}?v=${v}`;
}
