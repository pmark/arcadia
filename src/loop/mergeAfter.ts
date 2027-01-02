/**
 * One pull request that must merge after another, in any repository.
 *
 * On 2027-01-01 Arcadia merged two sites' counting changes before the report
 * change they relied on: each was reviewed and green, and nothing could say
 * "after that one". A line in the description now does:
 *
 *   Merge after: acme/reports#13
 *   Merge after: #12, https://github.com/acme/reports/pull/13
 *
 * It only ever holds a merge back. Nothing here merges, approves or asks.
 */

export interface PrRef {
  repo: string;
  number: number;
}

export interface MergeAfter {
  after: PrRef[];
  /** What a line says that isn't a pull request, so nobody takes it for an order that is being kept. */
  unread?: string;
}

/** Why it can't merge yet: its turn hasn't come (open), GitHub couldn't say (unread), or only a person can settle it (ask). */
export interface MergeAfterHold {
  kind: "open" | "unread" | "ask";
  line: string;
}

/** What is read of a pull request named in a line. */
export interface AfterState {
  state: "open" | "closed";
  merged: boolean;
  body?: string;
}

const LINE = /^[ \t]*(?:[-*][ \t]+)?\**merge after\**[ \t]*:\**[ \t]*(.*)$/gim;
const REF = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,9})(?![\w/])|(?<![\w./-])([\w.-]+\/[\w.-]+)?#(\d{1,9})(?!\w)/g;
/** More than this on one pull request isn't an order anyone keeps in mind. */
const MAX_REFS = 10;

const nameOf = (ref: PrRef) => `${ref.repo}#${ref.number}`;
const safeRepo = (repo: string) => repo.split("/").every((part) => !part.startsWith("."));

/** The pull requests a description says to merge first, or null when it names none. Comments and code blocks don't count. */
export function parseMergeAfter(repo: string, body: string | null | undefined): MergeAfter | null {
  const text = (body ?? "").replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1.*$/gm, "");
  const after = new Map<string, PrRef>();
  let unread: string | undefined;
  for (const [, said] of text.matchAll(LINE)) {
    if (/^none\.?\s*$/i.test(said)) continue;
    const rest = said.replace(REF, (whole, urlRepo: string | undefined, urlNumber: string | undefined, named: string | undefined, number: string | undefined) => {
      const ref = { repo: (urlRepo ?? named ?? repo).toLowerCase(), number: Number(urlNumber ?? number) };
      if (!safeRepo(ref.repo) || after.size >= MAX_REFS) return whole;
      after.set(nameOf(ref), ref);
      return " ";
    });
    // A note in brackets is fine; any other words may name something this can't check.
    if (/[^\s,;.&*<>[\]()]/.test(rest.replace(/\[[^[\]]*\](?!\(|\s+\([^\s()]*\))/g, "").replace(/\([^()]*\)/g, "").replace(/\band\b/gi, "")) || rest === said) unread ??= said.trim().slice(0, 160) || "nothing after the colon";
  }
  return after.size > 0 || unread ? { after: [...after.values()], ...(unread ? { unread } : {}) } : null;
}

/**
 * Whether its turn has come: null once everything it names has merged. One
 * that is open comes first, because then nothing else needs settling yet.
 */
export async function mergeAfterHold(self: PrRef, order: MergeAfter | null | undefined, read: (repo: string, number: number) => Promise<AfterState>): Promise<MergeAfterHold | null> {
  if (!order) return null;
  const me = nameOf({ ...self, repo: self.repo.toLowerCase() });
  const holds: MergeAfterHold[] = [];
  for (const ref of order.after) {
    const name = nameOf(ref);
    if (name === me) {
      holds.push({ kind: "ask", line: "its description says to merge it after itself" });
      continue;
    }
    let state: AfterState;
    try {
      state = await read(ref.repo, ref.number);
    } catch {
      holds.push({ kind: "unread", line: `it merges after ${name}, and GitHub couldn't say whether that has merged` });
      continue;
    }
    if (state.merged) continue;
    if (state.state !== "open") holds.push({ kind: "ask", line: `it was to merge after ${name}, which was closed without merging` });
    else if (await leadsTo(ref, state, me, read)) holds.push({ kind: "ask", line: `it and ${name} each wait for the other to merge first` });
    else holds.push({ kind: "open", line: `it merges after ${name}, which hasn't merged yet` });
  }
  if (order.unread) holds.push({ kind: "ask", line: `its description says to merge it after something Arcadia can't check: “${order.unread}”` });
  return holds.find((hold) => hold.kind === "open") ?? holds.find((hold) => hold.kind === "ask") ?? holds[0] ?? null;
}

/** Whether an open pull request waits, through any others, for `target`. What can't be read leads nowhere. */
async function leadsTo(from: PrRef, state: AfterState, target: string, read: (repo: string, number: number) => Promise<AfterState>): Promise<boolean> {
  const seen = new Set([nameOf(from)]);
  const queue: [PrRef, AfterState][] = [[from, state]];
  while (queue.length > 0 && seen.size <= 20) {
    const [at, now] = queue.shift()!;
    for (const next of parseMergeAfter(at.repo, now.body)?.after ?? []) {
      const name = nameOf(next);
      if (name === target) return true;
      if (seen.has(name)) continue;
      seen.add(name);
      const then = await read(next.repo, next.number).catch(() => null);
      if (then && !then.merged && then.state === "open") queue.push([next, then]);
    }
  }
  return false;
}
