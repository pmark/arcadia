/**
 * When the operator last looked at Focus (docs/design/calm/README.md §3.3):
 * one small JSON file in the host's web state folder, so the phone and the
 * laptop share one visit. Nothing leaves the machine. Without a file the
 * marks live in memory and are lost on restart.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { VisitMarks } from "../src/contract/operator.ts";

export const VISITS_FILE = "operator-visits.json";

export function visitsPath(stateDir: string): string {
  return join(stateDir, VISITS_FILE);
}

const EMPTY: VisitMarks = { lastSeenAt: null, digestSince: null };
const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

export class VisitStore {
  private memory: VisitMarks = EMPTY;
  constructor(private readonly file?: string) {}

  /** The marks; empty when none were kept or the file can't be read. */
  read(): VisitMarks {
    if (!this.file) return this.memory;
    if (!existsSync(this.file)) return EMPTY;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, unknown>;
      const acked = iso(raw.ackedThrough);
      return { lastSeenAt: iso(raw.lastSeenAt), digestSince: iso(raw.digestSince), ...(acked ? { ackedThrough: acked } : {}) };
    } catch {
      return EMPTY;
    }
  }

  write(marks: VisitMarks): VisitMarks {
    if (!this.file) return (this.memory = marks);
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(temp, `${JSON.stringify(marks)}\n`, "utf8");
    renameSync(temp, this.file);
    return marks;
  }
}
