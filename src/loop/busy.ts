/**
 * A worker running a long build writes nothing to its transcript or log until
 * the build ends, yet it is working. This reads the CPU its process tree uses
 * so the stall check can tell a busy build from a worker that went quiet.
 *
 * Each read keeps a sample in <run dir>/cpu.json. When the tree used at least
 * BUSY_SHARE of one core since the previous sample, the run is busy as of now,
 * and that moment counts as activity like a transcript write. A hung worker
 * waiting on nothing uses almost no CPU, so it still goes quiet; one spinning
 * forever is caught by the maxRunMinutes backstop.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./store.js";

/** Share of one core the tree must use between two samples to count as busy. An idle agent uses well under 1%. */
export const BUSY_SHARE = 0.1;
/** Samples closer together than this are not compared; the earlier one is kept. */
export const MIN_SAMPLE_MS = 30_000;

export interface PsRow {
  pid: number;
  ppid: number;
  /** CPU seconds the process has used. */
  cpu: number;
}

/** Every process on the host with its parent and CPU time, or null when ps can't be read. */
export type ReadProcesses = () => PsRow[] | null;

interface CpuSample {
  at: number;
  /** CPU seconds per live process of the tree at the sample. */
  cpu: Record<string, number>;
  busyAt: number | null;
}

/** Parses ps's cumulative CPU time: "1-02:03:04", "02:03:04" or "3:04.56". */
export function parseCpuTime(text: string): number | null {
  const trimmed = text.trim();
  const match = /^(?:(\d+)-)?(\d+(?::\d+){0,2})(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const parts = match[2].split(":").map(Number);
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
  return days * 86_400 + seconds + fraction;
}

export const readProcesses: ReadProcesses = () => {
  const result = spawnSync("ps", ["-A", "-o", "pid=,ppid=,time="], { encoding: "utf8", timeout: 5_000 });
  if (result.status !== 0 || typeof result.stdout !== "string") return null;
  const rows: PsRow[] = [];
  for (const line of result.stdout.split("\n")) {
    const [pid, ppid, time] = line.trim().split(/\s+/);
    const cpu = time === undefined ? null : parseCpuTime(time);
    if (cpu === null) continue;
    rows.push({ pid: Number(pid), ppid: Number(ppid), cpu });
  }
  return rows;
};

/** CPU seconds of pid and each live descendant, by pid. Empty when pid is gone. */
export function treeCpu(pid: number, rows: readonly PsRow[]): Record<string, number> {
  const children = new Map<number, PsRow[]>();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const out: Record<string, number> = {};
  const root = rows.find((row) => row.pid === pid);
  if (!root) return out;
  const queue = [root];
  while (queue.length > 0) {
    const row = queue.shift()!;
    if (String(row.pid) in out) continue;
    out[String(row.pid)] = row.cpu;
    queue.push(...(children.get(row.pid) ?? []));
  }
  return out;
}

/**
 * Samples the CPU of the worker whose shell is pid and returns when its tree
 * was last seen busy, or null when never (or ps can't be read).
 */
export function lastBusy(runDir: string, pid: number, now = Date.now(), read: ReadProcesses = readProcesses): Date | null {
  const file = path.join(runDir, "cpu.json");
  let previous: CpuSample | null;
  try {
    previous = JSON.parse(readFileSync(file, "utf8")) as CpuSample;
  } catch {
    previous = null;
  }
  const known = previous?.busyAt ? new Date(previous.busyAt) : null;
  if (previous && now - previous.at < MIN_SAMPLE_MS && now >= previous.at) return known;
  const rows = read();
  if (!rows) return known;
  const cpu = treeCpu(pid, rows);
  let busyAt = previous?.busyAt ?? null;
  if (previous && now > previous.at) {
    // Growth of the processes seen both times, plus all of a process that started since.
    let used = 0;
    for (const [id, seconds] of Object.entries(cpu)) used += Math.max(0, seconds - (previous.cpu[id] ?? 0));
    if (used >= BUSY_SHARE * ((now - previous.at) / 1_000)) busyAt = now;
  }
  try {
    // Whole or not at all: the timer, the app and its reading thread each sample, and half a sample would read as none.
    if (existsSync(runDir)) writeJsonAtomic(file, { at: now, cpu, busyAt } satisfies CpuSample);
  } catch {
    // The run folder is gone: nothing to remember.
  }
  return busyAt ? new Date(busyAt) : null;
}
