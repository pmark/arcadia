/**
 * How much there is to a Project, for its base in the rover world
 * (docs/design/zen/rover-world.md, "The base"): the separate parts its code
 * falls into, and how many files each holds. Read from the names of the files
 * git tracks in the Project's checkout; no file is opened, and nothing about
 * the names leaves the host. Arcadia's own records can't say this: they miss
 * everything a Project had before Arcadia worked on it.
 */
import { execFile } from "node:child_process";
import type { ProjectSize } from "../src/contract/operator.ts";

const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|php|go|rs|java|kt|swift|m|mm|c|cc|cpp|h|hpp|cs|dart|ex|exs|lua|gd|sql|sh|html|css|scss)$/i;
/** Not the Project's own making, or not what it is made of: kept out of the count. */
const LEFT_OUT = /(?:^|\/)(?:\.[^/]+|node_modules|vendor|vendored|third[-_]?party|pods|carthage|dist|build|out|coverage|generated|__generated__|snapshots?|__snapshots__|fixtures?|tests?|__tests__|spec|e2e|docs?|examples?|artifacts|archive)\/|[._-](?:test|spec|min|generated|d)\.[^/]+$/i;

/** Fewer files than this are no part of their own. */
const PART_MIN = 3;
/** A folder with this much of all the code, and folders of its own, holds parts and isn't one. */
const SHARE = 0.2;
const DEEPEST = 6;

/** The files in each separate part, biggest first. */
export function partsOf(paths: readonly string[]): number[] {
  const code = paths.filter((path) => CODE.test(path) && !LEFT_OUT.test(path)).map((path) => path.split("/"));
  const parts: number[] = [];
  const look = (files: string[][], depth: number) => {
    const folders = new Map<string, string[][]>();
    let loose = 0;
    for (const file of files) {
      if (file.length - 1 <= depth) loose += 1;
      else {
        const inside = folders.get(file[depth]);
        if (inside) inside.push(file);
        else folders.set(file[depth], [file]);
      }
    }
    for (const inside of folders.values()) {
      if (inside.length > code.length * SHARE && depth < DEEPEST && inside.some((file) => file.length - 1 > depth + 1)) look(inside, depth + 1);
      else if (inside.length >= PART_MIN) parts.push(inside.length);
      else loose += inside.length;
    }
    if (loose >= PART_MIN) parts.push(loose);
  };
  look(code, 0);
  // A handful of files is still something.
  if (!parts.length && code.length) parts.push(code.length);
  return parts.sort((a, b) => b - a);
}

const FRESH_MS = 15 * 60_000;
const RETRY_MS = 30_000;
const IDLE_MS = 60 * 60_000;

/** Tracked file names of a checkout; null when git can't say. */
export type ListFiles = (repoPath: string) => Promise<string[] | null>;
const gitFiles: ListFiles = (repoPath) =>
  new Promise((done) => {
    execFile("git", ["-C", repoPath, "ls-files", "-z"], { encoding: "utf8", timeout: 20_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => done(error ? null : stdout.split("\0").filter(Boolean)));
  });

/**
 * Sizes read in the background, so no screen waits for git. A failure keeps
 * the last size and gets a shorter retry. Unused entries age out.
 */
export function projectSizes(list: ListFiles = gitFiles, now: () => number = Date.now): (repoPath: string) => ProjectSize | null {
  const known = new Map<string, { size: ProjectSize | null; nextRead: number; seen: number; reading: boolean }>();
  // One checkout at a time, so many projects at once are no spike.
  let line: Promise<unknown> = Promise.resolve();
  let nextSweep = -Infinity;
  return (repoPath) => {
    const at = now();
    if (at >= nextSweep) {
      nextSweep = at + RETRY_MS;
      for (const [path, entry] of known) {
        if (!entry.reading && at - entry.seen >= IDLE_MS) known.delete(path);
      }
    }
    const entry = known.get(repoPath);
    const had = entry && (entry.reading || at - entry.seen < IDLE_MS) ? entry : { size: null, nextRead: -Infinity, seen: at, reading: false };
    had.seen = at;
    known.set(repoPath, had);
    if (!had.reading && at >= had.nextRead) {
      had.reading = true;
      line = line.then(() => list(repoPath)).catch(() => null).then((paths) => {
        // A failed read keeps what was known.
        if (paths) had.size = { parts: partsOf(paths) };
        had.nextRead = now() + (paths ? FRESH_MS : RETRY_MS);
        had.reading = false;
      });
    }
    return had.size;
  };
}
