/**
 * Detect services (docs/design/library/where-it-runs.md R13, built as a
 * worker): the operator presses Detect services in Where it runs, and one
 * worker reads the project's repo for its browser-accessible services, finds
 * each one's stable Development, Staging and Production address, and reads
 * how a development service starts. It changes no file and requests no
 * address. It reports what it found as a `services` list on its outcome line;
 * the loop checks that each address answers (checkDetected) and merges the
 * list into the project's links here:
 *
 * - a link the operator wrote or edited (no `detected` mark) is never changed;
 *   a different address for the same service and environment is a conflict;
 * - a link an earlier detection wrote is updated in place, never duplicated;
 * - one address is listed once, whatever repeats;
 * - branch and pull request previews are counted and left out;
 * - an entry that doesn't check is reported and skipped, and the rest still
 *   apply; a worker that fails or reports no list changes nothing.
 *
 * Nothing here starts a service: a launch setting is saved as data.
 */
import { spawnSync } from "node:child_process";
import { checkPlaceLinks, devLaunch, EVIDENCE_MAX, oneLine, placeService, placeUrl } from "./places.js";
import { ensureConversationPlan } from "./conversation.js";
import { addTask } from "./model.js";
import { LINKS_MAX, PLACE_ENVS, type LoopProject, type LoopTask, type PlaceEnv, type PlaceKind, type PlaceLink, type PlacesDetection } from "./types.js";

/** The task's source id: one Detect services task per project, run again by each press. */
export const DETECT_SOURCE_ID = "places:detect";
export const DETECT_TITLE = "Detect services for Where it runs";
/** More entries than this in one report are cut off; a project has at most LINKS_MAX links anyway. */
export const DETECT_ENTRIES_MAX = 120;
/** How long the loop waits for one address to answer. */
export const DETECT_CHECK_TIMEOUT_MS = 10_000;

/**
 * Answers one address's HTTP status, or null when it doesn't answer. The loop
 * checks addresses itself: the worker gets no network command, because a
 * Claude Code allow rule is a prefix match and any curl rule would also let a
 * prompt-injected worker send a repo file anywhere.
 */
export type AddressCheck = (url: string) => Promise<number | null>;

/**
 * The loop's own check: one GET of an origin, with no body and no
 * credentials, its page discarded. Redirects are not followed (a 3xx answers),
 * so a check never hops to a host nobody named.
 */
export const fetchAddressCheck: AddressCheck = async (url) => {
  try {
    const response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(DETECT_CHECK_TIMEOUT_MS) });
    void response.body?.cancel().catch(() => undefined);
    return response.status;
  } catch {
    return null;
  }
};

/** Verified: it answers 200 to 399, or 401 or 403 (it exists behind a sign-in). */
export const answered = (status: number | null): boolean => status !== null && ((status >= 200 && status < 400) || status === 401 || status === 403);

/**
 * What the loop requests for a reported address: its origin only (scheme,
 * host and port, path "/"). No path, query or fragment is ever sent, so a
 * report can't carry data out in one.
 */
export function checkTarget(url: string): string {
  return `${new URL(url).origin}/`;
}

/** Answers whether the repo itself names a host. The loop checks no host the repo doesn't name. */
export type HostKnown = (host: string) => boolean;

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;
/** Link-local and cloud metadata hosts: never requested, whatever the repo says. */
const NEVER = /^(169\.254(?:\.\d{1,3}){2}|\[fe80:[^\]]*\]|metadata\.google\.internal|metadata)$/;

/**
 * A host the project's tracked files name (`git grep -F`, case-insensitive,
 * no untracked file such as .env). A host has to be in the repo already, so a
 * worker can't encode data into one: the only hosts the loop contacts are
 * ones the repo's own evidence gives.
 */
export function repoHostKnown(repoPath: string): HostKnown {
  return (host) => {
    // A dotted name, matched as a whole word: a bare "e", or "acme.ex" inside "acme.example", never counts.
    if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/i.test(host)) return false;
    const result = spawnSync("git", ["-C", repoPath, "grep", "-q", "-F", "-w", "-i", "-I", "-e", host, "--"], { encoding: "utf8", timeout: 10_000 });
    return result.status === 0;
  };
}

export interface CheckOptions {
  check?: AddressCheck;
  /** Absent: no non-loopback host is requested. */
  hostKnown?: HostKnown;
}

/**
 * Replaces every entry's `verified` with the loop's own check, ignoring what
 * the worker claimed. Each distinct origin is checked once, all at once,
 * within DETECT_CHECK_TIMEOUT_MS each. Loopback origins are checked as they
 * are (a development server); any other host only when the repo names it,
 * and link-local or metadata hosts never. An entry that isn't a valid address
 * keeps verified false and is reported later by parseDetected.
 */
export async function checkDetected(value: unknown, options: CheckOptions = {}): Promise<unknown> {
  if (!Array.isArray(value)) return value;
  const check = options.check ?? fetchAddressCheck;
  const entries = value.slice(0, DETECT_ENTRIES_MAX);
  const known = new Map<string, boolean>();
  const allowed = (host: string): boolean => {
    if (NEVER.test(host)) return false;
    if (LOOPBACK.test(host)) return true;
    if (!options.hostKnown) return false;
    if (!known.has(host)) known.set(host, options.hostKnown(host));
    return known.get(host)!;
  };
  /** The origin to request, or why none is: null for an entry with nothing to check. */
  const targetOf = (raw: unknown): { target: string } | { skipped: string } | null => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    if (record.environment === "preview" || record.url === null || record.url === undefined || record.url === "") return null;
    let target: string;
    try {
      target = checkTarget(placeUrl(record.url));
    } catch {
      return null;
    }
    const host = new URL(target).hostname.toLowerCase();
    return allowed(host) ? { target } : { skipped: `not checked: the repo doesn't name ${host}` };
  };
  const plans = entries.map(targetOf);
  const targets = [...new Set(plans.flatMap((plan) => (plan && "target" in plan ? [plan.target] : [])))];
  const statuses = new Map(await Promise.all(targets.map(async (target) => [target, await check(target).catch(() => null)] as const)));
  const checked = entries.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
    const record = raw as Record<string, unknown>;
    const plan = plans[index];
    const evidence = typeof record.evidence === "string" ? record.evidence : "";
    if (!plan) return { ...record, verified: false };
    if ("skipped" in plan) return { ...record, verified: false, evidence: `${plan.skipped}; ${evidence}` };
    const status = statuses.get(plan.target) ?? null;
    const seen = status === null ? "no answer" : `answered ${status}`;
    return { ...record, verified: answered(status), evidence: `${seen}; ${evidence}` };
  });
  return value.length > entries.length ? [...checked, ...value.slice(entries.length)] : checked;
}

export const ENV_WORD: Record<PlaceEnv, string> = { development: "Development", staging: "Staging", production: "Production" };
const ENV_KIND: Record<PlaceEnv, PlaceKind> = { development: "dev", staging: "preview", production: "live" };
const ENV_ALIASES: Record<string, PlaceEnv | "preview"> = {
  development: "development", dev: "development", local: "development",
  staging: "staging", stage: "staging",
  production: "production", prod: "production", live: "production",
  preview: "preview", "branch-preview": "preview", pr: "preview"
};

export function isDetectTask(task: Pick<LoopTask, "sourceId">): boolean {
  return task.sourceId === DETECT_SOURCE_ID;
}

/**
 * Makes the project's Detect services task ready, in its paused "From the
 * conversation" plan so ticks never start it: the same task again on a later
 * press, so presses never pile up tasks. Refuses while one is running or
 * waiting on a card. Mutates the project; the caller writes it.
 */
export function prepareDetectTask(project: LoopProject, now: Date): string {
  const refusal = detectRefusal(project);
  if (refusal) throw new Error(refusal);
  const existing = project.tasks.find((task) => isDetectTask(task) && !task.withdrawn);
  const plan = ensureConversationPlan(project, now);
  if (existing) {
    existing.planId = plan.id;
    existing.status = "ready";
    existing.openCardId = null;
    existing.acceptance = detectAcceptance();
    // No extra permission: an earlier version's curl allowance is cleared here.
    delete existing.allowTools;
    existing.updatedAt = now.toISOString();
    return existing.id;
  }
  const task = addTask(project, { planId: plan.id, title: DETECT_TITLE, acceptance: detectAcceptance(), persona: "quinn", sourceId: DETECT_SOURCE_ID }, now);
  task.ask = "Detect services (pressed in Where it runs).";
  return task.id;
}

/** Why a Detect services press can't start now, or null: one runs at a time per project. */
export function detectRefusal(project: LoopProject): string | null {
  const live = project.tasks.find((task) => isDetectTask(task) && !task.withdrawn && (task.status === "running" || task.status === "needs-you"));
  if (!live) return null;
  return live.status === "running" ? "Detect services is already running in this project." : "Detect services is waiting on its card. Answer the card first.";
}

/** What the worker must prove. Project-agnostic: every project's setup runs the same task. */
export function detectAcceptance(): string[] {
  return [
    "Change no file, commit nothing, push nothing, open no pull request. Deploy nothing, start no server and sign in nowhere: this task only reads and checks.",
    "Read the repository's own evidence for every service a browser can open: deploy configs (wrangler.toml/json/jsonc routes, custom domains and env blocks, Pages projects, vercel.json, netlify.toml, CNAME, Capacitor), each app's package.json scripts and its dev server port (vite/astro/next config), and its deployment docs.",
    "For each service, give its stable Development, Staging and Production address. A per-branch or per-pull-request preview, or an immutable deployment hash address, is environment \"preview\", never staging or production.",
    "Don't request any address yourself: the loop checks each address you report once it has your list, and sets verified from what it sees.",
    "For each development service, give how it starts as the repo says: its package script command (like \"pnpm --filter web dev\"), the folder to run it in relative to the repo root, and its port.",
    "End with the outcome line described under \"Detect services: how to report\", with one services entry per service and environment, including an entry with url null for each environment the repo doesn't configure."
  ];
}

/** The brief's block for a Detect services worker: the exact shape the loop reads. */
export function detectBrief(): string[] {
  return [
    "## Detect services: how to report",
    "Add a \"services\" list to your done outcome line, beside summary, links and report. The loop merges it into the project's Where it runs links: it keeps every link the operator wrote, updates links an earlier detection wrote, and never lists one address twice.",
    'Each entry: {"service":"<short name, like marketing or api>","environment":"development"|"staging"|"production"|"preview","url":"https://…" or null,"evidence":"<file and key it came from>","launch":{"command":"pnpm --filter <app> dev","cwd":"apps/<app>","port":4321}}',
    "launch goes on development entries only, with no shell operators (no &&, ;, |, > or $). url null means the repo configures no such environment for that service. Preview entries are counted and left out of the list, so report them but don't promote one to staging.",
    'Example: "services":[{"service":"web","environment":"production","url":"https://example.com","evidence":"apps/web/wrangler.jsonc routes"},{"service":"web","environment":"staging","url":null,"evidence":"no staging env in apps/web/wrangler.jsonc"},{"service":"web","environment":"development","url":"http://127.0.0.1:4321","evidence":"apps/web/astro.config.mjs port","launch":{"command":"pnpm --filter web dev","cwd":".","port":4321}}]',
    ""
  ];
}

/** One entry of the worker's list, checked. */
export interface DetectedEntry {
  service: string;
  env: PlaceEnv | "preview";
  url: string | null;
  verified: boolean;
  evidence: string;
  launch?: PlaceLink["launch"];
}

/** Checks each entry on its own: what passes is kept, what doesn't is a problem line. */
export function parseDetected(value: unknown): { entries: DetectedEntry[]; problems: string[] } {
  const entries: DetectedEntry[] = [];
  const problems: string[] = [];
  if (!Array.isArray(value)) return { entries, problems: ["The worker reported no services list."] };
  if (value.length > DETECT_ENTRIES_MAX) problems.push(`Only the first ${DETECT_ENTRIES_MAX} of ${value.length} entries were read.`);
  value.slice(0, DETECT_ENTRIES_MAX).forEach((raw, index) => {
    const at = `Entry ${index + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return problems.push(`${at} isn't an object.`);
    const record = raw as Record<string, unknown>;
    let service: string;
    try {
      service = placeService(record.service);
    } catch (error) {
      return problems.push(`${at}: ${(error as Error).message}`);
    }
    const env = typeof record.environment === "string" ? ENV_ALIASES[record.environment.trim().toLowerCase()] : undefined;
    if (!env) return problems.push(`${at} (${service}): environment must be development, staging, production or preview.`);
    let url: string | null = null;
    if (record.url !== null && record.url !== undefined && record.url !== "") {
      try {
        url = placeUrl(record.url);
      } catch (error) {
        return problems.push(`${at} (${service} · ${envWord(env)}): ${(error as Error).message}`);
      }
    }
    const entry: DetectedEntry = { service, env, url, verified: url !== null && record.verified === true, evidence: oneLine(record.evidence, EVIDENCE_MAX) };
    if (record.launch !== undefined && record.launch !== null) {
      if (env !== "development") problems.push(`${at} (${service} · ${envWord(env)}): a launch setting belongs on a development entry; left out.`);
      else {
        try {
          entry.launch = devLaunch(record.launch);
        } catch (error) {
          problems.push(`${at} (${service} · Development): ${(error as Error).message} The address is kept without it.`);
        }
      }
    }
    entries.push(entry);
  });
  return { entries, problems };
}

const envWord = (env: PlaceEnv | "preview") => (env === "preview" ? "Preview" : ENV_WORD[env]);
const label = (service: string, env: PlaceEnv) => `${service} · ${ENV_WORD[env]}`;
const keyOf = (service: string, env: PlaceEnv) => `${service.toLowerCase()}\u0000${env}`;
const linkKey = (link: PlaceLink) => (link.service && link.env ? keyOf(link.service, link.env) : null);

/** A detected link's name: "Marketing · Production". The operator can rename it, which makes it theirs. */
export function detectedName(service: string, env: PlaceEnv): string {
  return `${service.charAt(0).toUpperCase()}${service.slice(1)} · ${ENV_WORD[env]}`;
}

/**
 * Merges one detection into the saved links. Pure: returns the new list and
 * the summary for the room. Existing links are never removed.
 */
export function mergeDetected(existing: readonly PlaceLink[], value: unknown, at: Date, taskId: string): { links: PlaceLink[]; summary: PlacesDetection } {
  const { entries, problems } = parseDetected(value);
  const summary: PlacesDetection = { at: at.toISOString(), taskId, configured: [], kept: [], unverified: [], missing: [], conflicts: [], previews: 0, problems };
  const links = existing.map((link) => ({ ...link }));
  const services = new Map<string, string>();
  // One choice per service and environment: a verified address before an unverified one, then the first reported.
  const chosen = new Map<string, DetectedEntry>();
  const declaredMissing = new Set<string>();
  for (const entry of entries) {
    if (!services.has(entry.service.toLowerCase())) services.set(entry.service.toLowerCase(), entry.service);
    if (entry.env === "preview") {
      if (entry.url) summary.previews += 1;
      continue;
    }
    const key = keyOf(entry.service, entry.env);
    if (!entry.url) {
      declaredMissing.add(key);
      continue;
    }
    const had = chosen.get(key);
    if (!had) chosen.set(key, entry);
    else if (had.url === entry.url) {
      if (!had.verified && entry.verified) chosen.set(key, { ...entry, launch: entry.launch ?? had.launch });
    } else {
      const keep = !had.verified && entry.verified ? entry : had;
      const drop = keep === had ? entry : had;
      chosen.set(key, keep);
      summary.conflicts.push(`${label(entry.service, entry.env)}: the repo shows ${keep.url} and ${drop.url}; kept ${keep.url}${keep.verified ? " (it answered)" : ""}.`);
    }
  }
  const used = new Map<string, string>();
  for (const [key, entry] of chosen) {
    const env = entry.env as PlaceEnv;
    const url = entry.url!;
    const what = label(entry.service, env);
    // One address belongs to one service and environment.
    const twice = used.get(url);
    if (twice) {
      summary.conflicts.push(`${what}: ${url} is already ${twice}; listed once.`);
      continue;
    }
    used.set(url, what);
    const mineAtUrl = links.find((link) => !link.detected && link.url === url);
    if (mineAtUrl) {
      summary.kept.push(what);
      continue;
    }
    const mineForKey = links.find((link) => !link.detected && linkKey(link) === key);
    if (mineForKey) {
      summary.conflicts.push(`${what}: your link says ${mineForKey.url}; the repo says ${url}. Kept yours.`);
      continue;
    }
    const link: PlaceLink = {
      kind: ENV_KIND[env],
      name: detectedName(entry.service, env),
      url,
      service: entry.service,
      env,
      detected: { at: summary.at, verified: entry.verified, evidence: entry.evidence },
      ...(entry.launch ? { launch: entry.launch } : {})
    };
    const earlier = links.findIndex((item) => item.detected && (linkKey(item) === key || item.url === url));
    if (earlier >= 0) {
      // Later duplicates of the same detected place (an older run's) go, so the list holds it once.
      links[earlier] = link;
      for (let i = links.length - 1; i > earlier; i -= 1) if (links[i].detected && (linkKey(links[i]) === key || links[i].url === url)) links.splice(i, 1);
    } else if (links.length >= LINKS_MAX) {
      summary.problems.push(`${what}: no room; a project keeps at most ${LINKS_MAX} links.`);
      continue;
    } else links.push(link);
    summary.configured.push(what);
    if (!entry.verified) summary.unverified.push(what);
  }
  for (const [lower, service] of services) {
    for (const env of PLACE_ENVS) {
      const key = keyOf(lower, env);
      if (chosen.has(key)) continue;
      // An address the operator already gave for it, or one an earlier run found, isn't missing.
      if (links.some((link) => linkKey(link) === key)) continue;
      summary.missing.push(`${label(service, env)}${declaredMissing.has(key) ? "" : " (not reported)"}`);
    }
  }
  // The same checks every saved list passes; a list that fails them is never written.
  return { links: checkPlaceLinks(links), summary };
}

/** The card's words for one detection: counts first, then each line that needs a look. */
export function detectionWords(summary: PlacesDetection): string {
  const counts = [
    `${summary.configured.length} configured`,
    ...(summary.kept.length ? [`${summary.kept.length} of yours kept`] : []),
    ...(summary.unverified.length ? [`${summary.unverified.length} not verified`] : []),
    `${summary.missing.length} missing`,
    ...(summary.conflicts.length ? [`${summary.conflicts.length} conflicting`] : []),
    ...(summary.previews ? [`${summary.previews} branch ${summary.previews === 1 ? "preview" : "previews"} left out`] : [])
  ];
  const lines = [`Where it runs: ${counts.join(", ")}.`];
  if (summary.unverified.length) lines.push(`Not verified: ${summary.unverified.join(", ")}.`);
  if (summary.missing.length) lines.push(`Missing: ${summary.missing.join(", ")}.`);
  for (const conflict of summary.conflicts) lines.push(`Conflict: ${conflict}`);
  for (const problem of summary.problems) lines.push(`Not used: ${problem}`);
  return lines.join("\n");
}
