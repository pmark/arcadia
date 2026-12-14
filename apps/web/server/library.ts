/**
 * The Library ledger: every output a Project's messages delivered, one JSON
 * line each, append-only, in the workspace asset store
 * (docs/design/library/README.md §4):
 *
 *   <workspace>/assets/<project>/library.jsonl
 *
 * A line is an Output (contract/outputs.ts) plus the message and thread it
 * came in. An output already in the ledger is not written again, so a
 * restart or a repeated report never doubles a row. It never reads git.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Output } from "../src/contract/outputs.ts";
import { plainAssetKey } from "../src/contract/outputs.ts";

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const LIBRARY_FILE = "library.jsonl";

export type LibraryLine = Output & { message: string; thread?: string };

export interface OutputLedger {
  /** Appends the outputs a message delivered; returns those that were new. */
  record(project: string, message: string, outputs: Output[], thread?: string): LibraryLine[];
  /** Every line, oldest first; a line that doesn't parse or names an unsafe asset is skipped. */
  read(project: string): LibraryLine[];
}

export function createOutputLedger(assetsDir: string): OutputLedger {
  const file = (project: string) => {
    if (!SLUG.test(project)) throw new Error(`Not a project slug: ${project}`);
    return join(assetsDir, project, LIBRARY_FILE);
  };
  const read = (project: string): LibraryLine[] => {
    const path = file(project);
    if (!existsSync(path)) return [];
    const lines: LibraryLine[] = [];
    for (const raw of readFileSync(path, "utf8").split("\n")) {
      if (!raw.trim()) continue;
      try {
        const line = JSON.parse(raw) as LibraryLine;
        if (typeof line.id !== "string" || typeof line.message !== "string" || typeof line.title !== "string") continue;
        if (line.asset !== undefined && plainAssetKey(line.asset) === null) continue;
        lines.push(line);
      } catch {
        // A torn last line from a crash: skip it, keep the rest.
      }
    }
    return lines;
  };
  return {
    read,
    record(project, message, outputs, thread) {
      const known = new Set(read(project).map((line) => line.id));
      const fresh = outputs.filter((o) => !known.has(o.id) && (o.asset === undefined || plainAssetKey(o.asset) !== null)).map((o): LibraryLine => ({ ...o, message, ...(thread ? { thread } : {}) }));
      if (!fresh.length) return [];
      const path = file(project);
      mkdirSync(join(assetsDir, project), { recursive: true });
      appendFileSync(path, fresh.map((line) => `${JSON.stringify(line)}\n`).join(""), "utf8");
      return fresh;
    }
  };
}
