/**
 * What the App Store itself says, so Arcadia never asks for a release that
 * already happened. A board refresh looks up each project whose goal or open
 * steps are about shipping a version there, through Apple's public lookup (no
 * sign-in; it sends only the app's public bundle id). A step that only asked
 * for a version that is live closes, and a goal it meets says so.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { BoardFile, BoardStep } from "./board.js";
import type { LoopTask } from "./types.js";

/** The version anyone can download now. */
export interface StoreRelease {
  version: string;
  releasedAt: string | null;
  url: string | null;
  readAt: string;
}

/** Reads what is live for the app in this checkout. Null: no app found there, or the store has none. Rejects when the store can't be read. */
export type StoreReader = (repoPath: string) => Promise<Omit<StoreRelease, "readAt"> | null>;

const RELEASE_VERB = /^(?:ship|submit|release|upload|publish|send)\b/i;
/** A sentence that asks for more than the release is never settled by the release alone. */
const MORE_THAN_ONE = /\b(?:and|then|after|plus)\b|[,;]|[.!?]\s+\S/i;

/** The version a sentence asks to ship to the App Store, when shipping it is all the sentence asks. */
export function askedRelease(words: string): string | null {
  const said = words.trim();
  if (!RELEASE_VERB.test(said) || !/\bapp store\b/i.test(said) || MORE_THAN_ONE.test(said)) return null;
  const own = said.replace(/\b(?:iOS|iPadOS|macOS|Xcode)\s+[\d.]+/gi, "");
  const versions = [...own.matchAll(/(?<![\d.$])v?(\d+(?:\.\d+){1,2})(?![\d.]*\d)/gi)].map((match) => match[1]);
  return versions.length === 1 ? versions[0] : null;
}

/** Whether the live version is the asked one or a later one. */
export function reached(live: string, asked: string): boolean {
  if (!/^\d+(\.\d+)*$/.test(live)) return false;
  const [a, b] = [live, asked].map((version) => version.split(".").map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** One sentence when the store already has what the goal asks for, else null. */
export function goalMet(goal: string, live: StoreRelease | undefined): string | null {
  const asked = askedRelease(goal);
  return asked && live && reached(live.version, asked) ? `Reached: version ${live.version} is live on the App Store. This project is ready for its next goal.` : null;
}

/** Projects worth a lookup: the goal, or a step still open, asks for an App Store release. */
export function storeProjects(board: BoardFile): string[] {
  const waiting = new Set(board.steps.filter((step) => !step.doneAt && !step.keepOpen && askedRelease(step.title)).map((step) => step.project));
  return board.projects.filter((project) => waiting.has(project.slug) || askedRelease(project.goal)).map((project) => project.slug);
}

/** Writes what the store said onto the board and closes the steps it settles. Returns their codes. A step the operator reopened stays open. */
export function closeLiveReleases(board: BoardFile, live: ReadonlyMap<string, StoreRelease>, taskOf: (step: BoardStep) => LoopTask | undefined, now: Date): string[] {
  const closed: string[] = [];
  for (const project of board.projects) {
    const release = live.get(project.slug);
    if (release) project.appStore = release;
  }
  for (const step of board.steps) {
    const release = live.get(step.project);
    const asked = release && !step.doneAt && !step.keepOpen ? askedRelease(step.title) : null;
    const status = taskOf(step)?.status;
    // A plan's own operator step is settled with its task, by the operator (operatorSteps.ts).
    if (!release || !asked || step.planTask || status === "running" || status === "needs-you" || !reached(release.version, asked)) continue;
    delete step.parked;
    delete step.cameBack;
    step.doneAt = now.toISOString();
    step.doneBy = "deployed";
    closed.push(step.code);
  }
  return closed;
}

/** The app's bundle id from the project's own files: fastlane's Appfile, else the Xcode project's one app target. */
export function bundleIdOf(files: { path: string; text: string }[]): string | null {
  for (const file of files) {
    const id = /Appfile$/.test(file.path) ? /^\s*app_identifier\s*\(?\s*["']([\w.-]+)["']/m.exec(file.text)?.[1] : undefined;
    if (id) return id;
  }
  const ids = new Set(files.filter((file) => file.path.endsWith(".pbxproj"))
    .flatMap((file) => [...file.text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([\w.-]+)"?;/g)].map((match) => match[1])));
  // Extensions and tests sit under the app's own id; two unrelated apps are a guess, so neither is used.
  const roots = [...ids].filter((id) => !/tests?$/i.test(id) && ![...ids].some((other) => other !== id && id.startsWith(`${other}.`)));
  return roots.length === 1 ? roots[0] : null;
}

export const appStoreReader: StoreReader = async (repoPath) => {
  const { stdout } = await promisify(execFile)("git", ["-C", repoPath, "ls-files", "--", "*Appfile", "*project.pbxproj"], { encoding: "utf8", timeout: 30_000 });
  const files = await Promise.all(stdout.split("\n").filter(Boolean).slice(0, 100).map(async (file) => ({ path: file, text: await readFile(path.join(repoPath, file), "utf8") })));
  const id = bundleIdOf(files);
  if (!id) return null;
  const response = await fetch(`https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`The App Store answered ${response.status}.`);
  const found = ((await response.json()) as { results?: { bundleId?: unknown; version?: unknown; currentVersionReleaseDate?: unknown; trackViewUrl?: unknown }[] }).results?.find((item) => item.bundleId === id);
  if (typeof found?.version !== "string") return null;
  const word = (value: unknown) => (typeof value === "string" ? value : null);
  return { version: found.version, releasedAt: word(found.currentVersionReleaseDate), url: word(found.trackViewUrl) };
};
