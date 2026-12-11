/**
 * Pictures the operator pastes, drops or uploads to the companion.
 *
 * A picture is held in memory first (`hold`), because with no item in view
 * nobody knows yet which Project it belongs to (askRoute.ts works that out).
 * When the message is sent to a Project, the picture is written to that
 * Project's workspace asset store (docs/assets.md), never to git:
 *
 *   <workspace>/assets/<project>/chat/<yyyy-mm-dd>/<sha256, 16 hex><ext>
 *
 * cited as asset:<project>/chat/<date>/<file> and served read-only by the
 * asset route (workspaceAssets.ts). The name is the content's hash, so the
 * same screenshot sent twice is stored once. The bytes must really be the
 * type claimed (checked by their magic numbers), and only raster types are
 * taken: an SVG can carry script.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OperatorError } from "../src/contract/operator.ts";
import { MAX_PICTURE_BYTES, PICTURE_EXT, PICTURE_TYPES, type HeldPicture, type PictureRef, type PictureType } from "../src/contract/ask.ts";

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ID = /^[0-9a-f]{32}$/;
/** How long a held picture waits to be sent. */
export const HOLD_MS = 2 * 60 * 60 * 1000;
/** Held pictures, all together, before the oldest are dropped. */
const HOLD_BYTES = 96 * 1024 * 1024;

export interface Picture {
  type: PictureType;
  bytes: Buffer;
}

export interface PictureStore {
  /** Holds one picture until it is sent; refuses what isn't a picture of the claimed type. */
  hold(type: string, bytes: Uint8Array): HeldPicture;
  /** A held picture, or null when it was never held or has expired. */
  held(id: string): Picture | null;
  /** Writes a held picture into the Project's asset store and returns its ref. */
  keep(project: string, id: string): PictureRef & Picture;
}

export function sniffPicture(b: Uint8Array): PictureType | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/**
 * assetsDir: the workspace asset store. Omit it to keep sent pictures in
 * memory only (fixtures, dev); `read` then serves them like the asset route would.
 */
export function createPictureStore(opts: { assetsDir?: string; now?: () => Date } = {}): PictureStore & { read(project: string, key: string): Picture | null } {
  const now = opts.now ?? (() => new Date());
  const holding = new Map<string, Picture & { at: number }>();
  const memory = new Map<string, Picture>();

  const sweep = () => {
    const t = now().getTime();
    for (const [id, p] of holding) if (t - p.at > HOLD_MS) holding.delete(id);
    let total = [...holding.values()].reduce((n, p) => n + p.bytes.length, 0);
    for (const [id, p] of holding) {
      if (total <= HOLD_BYTES) break;
      holding.delete(id);
      total -= p.bytes.length;
    }
  };

  return {
    hold(type, bytes) {
      if (!(PICTURE_TYPES as readonly string[]).includes(type)) throw new OperatorError("invalid", "Only PNG, JPEG, WebP or GIF pictures can be added.");
      if (bytes.length === 0) throw new OperatorError("invalid", "The picture is empty.");
      if (bytes.length > MAX_PICTURE_BYTES) throw new OperatorError("invalid", `The picture is over ${MAX_PICTURE_BYTES / 1024 / 1024} MB.`);
      const sniffed = sniffPicture(bytes);
      if (sniffed !== type) throw new OperatorError("invalid", "That file isn't the kind of picture it says it is.");
      const id = randomBytes(16).toString("hex");
      holding.set(id, { type: sniffed, bytes: Buffer.from(bytes), at: now().getTime() });
      sweep();
      return { id, type: sniffed, bytes: bytes.length };
    },
    held(id) {
      sweep();
      const p = ID.test(id) ? holding.get(id) : undefined;
      return p ? { type: p.type, bytes: p.bytes } : null;
    },
    keep(project, id) {
      if (!SLUG.test(project)) throw new OperatorError("invalid", "Invalid project slug");
      const p = this.held(id);
      if (!p) throw new OperatorError("not_found", "A picture has expired or was never added. Add it again.");
      const hash = createHash("sha256").update(p.bytes).digest("hex").slice(0, 16);
      const day = now().toISOString().slice(0, 10);
      const name = `${hash}${PICTURE_EXT[p.type]}`;
      const key = `chat/${day}/${name}`;
      if (opts.assetsDir) {
        const dir = join(opts.assetsDir, project, "chat", day);
        const file = join(dir, name);
        if (!existsSync(file)) {
          mkdirSync(dir, { recursive: true });
          const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
          writeFileSync(tmp, p.bytes, { flag: "wx" });
          renameSync(tmp, file);
        }
      } else memory.set(`${project}/${key}`, p);
      return { project, key, ...p };
    },
    read(project, key) {
      return memory.get(`${project}/${key}`) ?? null;
    }
  };
}
