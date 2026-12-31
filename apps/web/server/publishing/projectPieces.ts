/** The project's piece settings are private until core previews and publishes them. */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { OPERATOR_API_PREFIX, OperatorError } from "../../src/contract/operator.ts";
import { PAGE_ID, type SiteChange } from "../../src/contract/labSite.ts";
import { PROJECT_SITE_COVER_PREFIX } from "../../src/contract/projectSite.ts";
import { applyChange, checkLook, coverOf, readDoc, siteView, type Doc } from "../labSite.ts";

export const PIECE_MANIFEST = "site/site.json";
export const pieceRevision = (doc: Doc) => createHash("sha256").update(JSON.stringify(doc)).digest("hex");
export interface PieceDraft { base: string; doc: Doc }

export function hasPieceManifest(repo: string): boolean {
  try {
    return lstatSync(join(repo, "site")).isDirectory() && lstatSync(join(repo, PIECE_MANIFEST)).isFile();
  } catch {
    return false;
  }
}

export function pieceDocument(repo: string): Doc {
  const doc = hasPieceManifest(repo) && readDoc(repo);
  if (!doc || (doc.version !== undefined && doc.version !== 1)) {
    throw new OperatorError("conflict", "Your site needs a readable version 1 site/site.json.");
  }
  return doc;
}

function experiments(repo: string): string[] {
  try {
    return readdirSync(join(repo, "experiments"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && PAGE_ID.test(e.name)).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

export function projectPieceCover(repo: string, piece: string) {
  const file = PAGE_ID.test(piece) && coverOf(repo, piece);
  if (!file) return null;
  try {
    const path = realpathSync(join(repo, file));
    if (!path.startsWith(realpathSync(repo) + sep) || !statSync(path).isFile()) return null;
    return { path, type: { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif" }[extname(file)]! };
  } catch {
    return null;
  }
}

export function pieceView(repo: string, slug: string, doc: Doc, published: Doc | null, risk: string | null) {
  return siteView({ lab: repo, doc, published, risk, experiments: experiments(repo), did: [], iris: false,
    coverHref: (id) => {
      const cover = projectPieceCover(repo, id);
      return cover ? `${OPERATOR_API_PREFIX}${PROJECT_SITE_COVER_PREFIX}${slug}/${id}?v=${statSync(cover.path).mtimeMs.toFixed(0)}` : "";
    } });
}

export function changePieces(repo: string, doc: Doc, change: SiteChange) {
  switch (change.op) {
    case "show": case "embed": case "hot": case "add-page": case "rename-page": case "layout": case "remove-page": case "restore-page":
      return applyChange(doc, change, { experiments: experiments(repo) });
    case "arrange": {
      const look = change.look && typeof change.look === "object" ? checkLook(repo, change.look) : null;
      if (typeof look === "string") throw new OperatorError("invalid", look);
      return applyChange(doc, look ? { ...change, look: look.look } : change, { experiments: experiments(repo) });
    }
    default:
      throw new OperatorError("invalid", "Choose a piece, a page arrangement or a play setting for this site.");
  }
}

export const readPieceCover = (repo: string, piece: string) => {
  const cover = projectPieceCover(repo, piece);
  return cover && { bytes: readFileSync(cover.path), type: cover.type };
};
