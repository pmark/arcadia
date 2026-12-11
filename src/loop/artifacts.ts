/**
 * Card artifacts: the pictures a decision card shows so the operator can see
 * what it is about (DESIGN.md §5, "Show, don't tell").
 *
 * A worker saves pictures in its own artifacts folder and names them in its
 * outcome line; the operator can also attach them by hand with
 * `arcadia loop attach`. Either way the files are checked and copied into
 * <stateDir>/artifacts/<cardId>/, which only the loop writes. The app serves
 * a file only when the card names it, so no request ever carries a path.
 */
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CardArtifact, CardIcon } from "./types.js";

/** Turns on pictures from workers: the brief tells them how, and they get a folder to save in. */
export const CARD_ARTIFACTS_ENV = "ARCADIA_CARD_ARTIFACTS";
/** The folder a worker saves its pictures in, set on its process when pictures are on. */
export const WORKER_ARTIFACTS_DIR_ENV = "ARCADIA_ARTIFACTS_DIR";

export const MAX_CARD_ARTIFACTS = 6;
export const MAX_CARD_ICONS = 12;
export const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;
const MAX_ALT = 400;
const MAX_CAPTION = 300;
const MAX_LABEL = 60;

/** File types a card may show, by extension, with the type they are served as. */
export const ARTIFACT_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function cardsArtifactsDir(stateDir: string): string {
  return path.join(stateDir, "artifacts");
}

export function cardArtifactDir(stateDir: string, cardId: string): string {
  if (!SAFE_NAME.test(cardId)) throw new Error(`Bad card id ${cardId}.`);
  return path.join(cardsArtifactsDir(stateDir), cardId);
}

export function artifactsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CARD_ARTIFACTS_ENV] === "1";
}

/** A bare file name with an allowed picture extension, or null. */
export function safeArtifactName(name: unknown): string | null {
  if (typeof name !== "string" || !SAFE_NAME.test(name) || name.includes("..")) return null;
  return ARTIFACT_TYPES[path.extname(name).toLowerCase()] ? name : null;
}

/** Every file an artifact names. */
export function artifactFiles(artifact: CardArtifact): string[] {
  switch (artifact.kind) {
    case "image":
      return [artifact.file];
    case "compare":
      return [artifact.before, artifact.after];
    case "icons":
      return artifact.items.map((item) => item.file);
    case "link":
      return [];
  }
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null || value === "") return undefined;
  return text(value, max);
}

/** Checks one artifact's shape. Returns it cleaned, or the reason it can't be shown. */
export function parseArtifact(raw: unknown): CardArtifact | string {
  if (typeof raw !== "object" || raw === null) return "not an object";
  const record = raw as Record<string, unknown>;
  const caption = optionalText(record.caption, MAX_CAPTION);
  if (caption === null) return `caption must be text up to ${MAX_CAPTION} characters`;
  const withCaption = (value: CardArtifact): CardArtifact => (caption ? { ...value, caption } : value);
  const file = (key: string): string | null => safeArtifactName(record[key]);
  const alt = text(record.alt, MAX_ALT);
  switch (record.kind) {
    case "image": {
      const name = file("file");
      if (!name) return "image needs file: a bare picture file name (png, jpg, gif, webp, svg or ico)";
      if (!alt) return `image ${name} needs alt text, what a screen reader says`;
      return withCaption({ kind: "image", file: name, alt });
    }
    case "compare": {
      const before = file("before");
      const after = file("after");
      if (!before || !after) return "compare needs before and after picture file names";
      if (!alt) return "compare needs alt text that says what changed";
      return withCaption({ kind: "compare", before, after, alt });
    }
    case "icons": {
      if (!Array.isArray(record.items) || record.items.length === 0) return "icons needs items";
      if (record.items.length > MAX_CARD_ICONS) return `icons takes at most ${MAX_CARD_ICONS} items`;
      const items: CardIcon[] = [];
      for (const item of record.items as unknown[]) {
        const entry = (item ?? {}) as Record<string, unknown>;
        const name = safeArtifactName(entry.file);
        const label = text(entry.label, MAX_LABEL);
        const itemAlt = text(entry.alt, MAX_ALT);
        if (!name || !label || !itemAlt) return "each icon needs label, file and alt";
        items.push({ label, file: name, alt: itemAlt });
      }
      return withCaption({ kind: "icons", items });
    }
    case "link": {
      const title = text(record.title, MAX_LABEL * 2);
      if (!title) return "link needs a title";
      let url: URL;
      try {
        url = new URL(String(record.url));
      } catch {
        return "link needs an https url";
      }
      if (url.protocol !== "https:") return "link needs an https url";
      return withCaption({ kind: "link", url: url.toString(), title });
    }
    default:
      return `unknown kind ${JSON.stringify(record.kind)}`;
  }
}

/** A regular file inside dir (no links, no escape), within the size cap; or why not. */
function checkSource(dir: string, name: string): string | null {
  const file = path.join(dir, name);
  let stat;
  try {
    stat = lstatSync(file);
  } catch {
    return `${name} is missing`;
  }
  if (!stat.isFile()) return `${name} is not a plain file`;
  if (stat.size > MAX_ARTIFACT_BYTES) return `${name} is over ${MAX_ARTIFACT_BYTES / 1024 / 1024} MB`;
  try {
    const real = realpathSync(file);
    const root = realpathSync(dir);
    if (path.dirname(real) !== root) return `${name} is outside its folder`;
  } catch {
    return `${name} can't be read`;
  }
  return null;
}

/**
 * Reads a checked file without following a link swapped in after the check
 * (O_NOFOLLOW, then fstat on the open handle; O_NONBLOCK so a pipe swapped in can't hang the open). Returns its bytes or why not.
 */
function readPlain(dir: string, name: string): Buffer | string {
  const before = checkSource(dir, name);
  if (before) return before;
  let fd: number;
  try {
    fd = openSync(path.join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return `${name} is not a plain file`;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return `${name} is not a plain file`;
    if (stat.size > MAX_ARTIFACT_BYTES) return `${name} is over ${MAX_ARTIFACT_BYTES / 1024 / 1024} MB`;
    const bytes = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const n = readSync(fd, bytes, read, stat.size - read, read);
      if (n === 0) break;
      read += n;
    }
    return bytes.subarray(0, read);
  } catch {
    return `${name} can't be read`;
  } finally {
    closeSync(fd);
  }
}

export interface ImportedArtifacts {
  artifacts: CardArtifact[];
  /** One plain line per artifact left out, and why. */
  problems: string[];
}

/**
 * Checks raw artifacts against the files in sourceDir and copies the good
 * ones into the card's folder. Never throws for a bad artifact: it is left
 * out and named in problems, so a worker's slip never loses its card.
 */
export function importArtifacts(stateDir: string, cardId: string, raw: readonly unknown[], sourceDir: string | null, room = MAX_CARD_ARTIFACTS, taken: readonly string[] = []): ImportedArtifacts {
  const artifacts: CardArtifact[] = [];
  const problems: string[] = [];
  const dest = cardArtifactDir(stateDir, cardId);
  // The source folder itself must be a real folder, not a link to somewhere else.
  let folderOk: boolean;
  try {
    folderOk = sourceDir !== null && lstatSync(sourceDir).isDirectory();
  } catch {
    folderOk = false;
  }
  for (const entry of raw) {
    if (artifacts.length >= room) {
      problems.push(`no room for more pictures on this card (at most ${MAX_CARD_ARTIFACTS}); the rest were left out`);
      break;
    }
    const parsed = parseArtifact(entry);
    if (typeof parsed === "string") {
      problems.push(parsed);
      continue;
    }
    const files = artifactFiles(parsed);
    if (files.length > 0 && !folderOk) {
      problems.push(sourceDir === null ? "pictures were named but no folder was given" : "the pictures folder is missing or is a link");
      continue;
    }
    const clash = files.find((name) => taken.includes(name));
    if (clash) {
      problems.push(`${clash} is already on this card`);
      continue;
    }
    const read = files.map((name) => [name, readPlain(sourceDir!, name)] as const);
    const bad = read.find(([, result]) => typeof result === "string");
    if (bad) {
      problems.push(bad[1] as string);
      continue;
    }
    // Exclusive create: never replace a picture already saved; on failure remove only what this entry wrote.
    const created: string[] = [];
    try {
      if (files.length > 0) mkdirSync(dest, { recursive: true });
      for (const [name, bytes] of read) {
        const target = path.join(dest, name);
        writeFileSync(target, bytes, { flag: "wx" });
        created.push(target);
      }
    } catch (error) {
      for (const target of created) rmSync(target, { force: true });
      const exists = (error as NodeJS.ErrnoException).code === "EEXIST";
      problems.push(exists ? `${files.join(", ")} is already on this card` : `${files.join(", ")} couldn't be saved: ${(error as Error).message}`);
      continue;
    }
    artifacts.push(parsed);
  }
  return { artifacts, problems };
}

/**
 * The file to serve for a card's artifact, or null. Only a name the card's
 * own artifacts list is served, and only as a plain file in its folder.
 */
export function artifactFileFor(stateDir: string, card: { id: string; artifacts?: CardArtifact[] }, name: string): { path: string; type: string } | null {
  const safe = safeArtifactName(name);
  if (!safe || !(card.artifacts ?? []).some((artifact) => artifactFiles(artifact).includes(safe))) return null;
  const dir = cardArtifactDir(stateDir, card.id);
  if (checkSource(dir, safe) !== null) return null;
  return { path: path.join(dir, safe), type: ARTIFACT_TYPES[path.extname(safe).toLowerCase()] };
}

/** What a worker's brief says about pictures, when they are on. */
export const ARTIFACTS_BRIEF = [
  "## Show, don't tell",
  `When your outcome is about something the operator should look at (a picture, an icon, a page, a before and after), save the pictures as files directly in the folder named by $${WORKER_ARTIFACTS_DIR_ENV} (png, jpg, gif, webp, svg or ico; up to 2 MB each, plain names with no folders) and list them in your outcome line's "artifacts":`,
  "- {\"kind\":\"image\",\"file\":\"home.png\",\"alt\":\"…\",\"caption\":\"…\"}",
  "- {\"kind\":\"compare\",\"before\":\"old.png\",\"after\":\"new.png\",\"alt\":\"what changed\"}",
  "- {\"kind\":\"icons\",\"items\":[{\"label\":\"Site name\",\"file\":\"site.svg\",\"alt\":\"…\"}]} for favicons and app icons: the app shows them at real size, light and dark, and in a browser tab",
  "- {\"kind\":\"link\",\"url\":\"https://…\",\"title\":\"…\"}",
  "Alt text is what a blind operator hears, so describe what matters for the decision. Keep the question one short sentence: the pictures carry the detail."
].join("\n");
