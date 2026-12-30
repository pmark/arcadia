import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withFileLock, writeJsonAtomic } from "./store.js";

export const WAIT_SAMPLE_MS = 30_000;
const MAX_GAP_MS = WAIT_SAMPLE_MS * 2;
// ECMAScript Date supports time values within 100 million days of the epoch.
const MAX_DATE_MS = 8_640_000_000_000_000;

function isDateTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && Math.abs(value) <= MAX_DATE_MS;
}

export interface WaitTiming {
  id: string;
  startedAt: string | null;
  elapsedMs: number | null;
  eligibleMs: number | null;
  /** Timing evidence only. Consumers still need their own authority and launch checks. */
  assistanceTimingReady: boolean;
}

export interface WaitObservation {
  id: string;
  newRequest: boolean;
  eligible: boolean;
  /** Durable source revisions that can change whether this item can be acted on. */
  continuity: string;
  answeredAt: string | null;
}

/** What the last observation saw. Kept in memory only; a thread that reads for the app is handed it (LoopApi.readContext). */
export type WaitMemory = { at: number; eligible: Map<string, string>; confirmed: Set<string> } | null;

interface Record {
  start: number;
  intervals: [number, number][];
}

type Ledger = { [id: string]: Record };

export class WaitClock {
  private readonly file: string;
  private previous: WaitMemory = null;

  constructor(stateDir: string) {
    this.file = join(stateDir, "request-waits.json");
  }

  memory(): WaitMemory {
    return this.previous;
  }

  /** Takes over what another clock on the same history last observed. */
  adopt(memory: WaitMemory): void {
    this.previous = memory;
  }

  invalidate(): void {
    this.previous = null;
  }

  private read(): Ledger {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
    const ledger = JSON.parse(raw) as Ledger;
    if (!ledger || typeof ledger !== "object" || Array.isArray(ledger) || Object.values(ledger).some((record) =>
      !record || !isDateTimestamp(record.start) || !Array.isArray(record.intervals) ||
      record.intervals.some(([from, to], index) => !isDateTimestamp(from) || !isDateTimestamp(to) ||
        from < (record.intervals[index - 1]?.[1] ?? record.start) || to <= from))) {
      throw new Error("Invalid request wait history");
    }
    return ledger;
  }

  observe(items: readonly WaitObservation[], now: Date): void {
    const at = now.getTime();
    const prior = this.previous;
    const eligible = new Map<string, string>();
    const confirmed = new Set<string>();
    this.previous = null;
    withFileLock(this.file, () => {
      const ledger = this.read();
      let changed = false;
      for (const item of items) {
        if (!item.eligible) continue;
        let row = ledger[item.id];
        if (!row && item.newRequest) {
          row = ledger[item.id] = { start: at, intervals: [] };
          changed = true;
        }
        if (!row || row.start > at || (row.intervals.at(-1)?.[1] ?? row.start) > at) continue;
        eligible.set(item.id, item.continuity);
        if (prior?.eligible.get(item.id) !== item.continuity || at <= prior.at || at - prior.at > MAX_GAP_MS) continue;
        const last = row.intervals.at(-1);
        if (last && last[1] === prior.at) last[1] = at;
        else if (prior.at >= (last?.[1] ?? row.start)) row.intervals.push([prior.at, at]);
        else continue;
        changed = true;
        confirmed.add(item.id);
      }
      if (changed) writeJsonAtomic(this.file, ledger, 0o600);
    });
    this.previous = { at, eligible, confirmed };
  }

  timings(items: readonly WaitObservation[], now: Date): Map<string, WaitTiming> {
    let ledger: Ledger;
    try {
      ledger = this.read();
    } catch {
      ledger = {};
    }
    const at = now.getTime();
    const prior = this.previous;
    return new Map(items.map((item) => {
      const row = ledger[item.id];
      const end = item.answeredAt === null ? at : Math.min(at, Date.parse(item.answeredAt));
      const known = row && end >= row.start;
      return [item.id, {
        id: item.id,
        startedAt: known ? new Date(row.start).toISOString() : null,
        elapsedMs: known ? end - row.start : null,
        eligibleMs: known ? row.intervals.reduce((total, [from, to]) => total + Math.max(0, Math.min(to, end) - from), 0) : null,
        assistanceTimingReady: Boolean(known && item.eligible && prior?.confirmed.has(item.id) &&
          prior.eligible.get(item.id) === item.continuity &&
          at >= prior.at && at - prior.at <= MAX_GAP_MS && row.intervals.at(-1)?.[1] === prior.at)
      }];
    }));
  }
}
