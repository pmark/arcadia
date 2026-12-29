/**
 * Fix-it cards for broken setup (docs/design/fix-it-cards/README.md).
 *
 * Host checks (Claude sign-in, GitHub token and jobs, ntfy, tailnet) run at each
 * tick. A failing check raises one fix-it card, keyed `fixit:<check>`: what
 * broke, what it blocks, and exactly one action. While that card is open a
 * failing check only updates it, never raises a second. When the check passes,
 * Arcadia closes the card itself; nobody answers it. A check that couldn't
 * tell (a tool not installed, a timeout) changes nothing.
 *
 * Checks are words and exit codes only: no secret is read or shown, and the
 * actions are steps the operator takes; this module never fixes anything.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FIX_IT_CHECK_WRONG, FIX_IT_FIXED, raiseCard } from "./cards.js";
import { readLedger } from "./prFlow.js";
import { withFileLock, writeJsonAtomic, type CardsFile, type LoopConfig } from "./store.js";
import type { DecisionCard, FixIt, FixItAction, FixItCheckId } from "./types.js";

export const FIX_IT_KEY = "fixit:";

/** What one check found. ok null: it couldn't tell, so nothing opens or closes. */
export type FixItResult =
  | { check: FixItCheckId; ok: true }
  | { check: FixItCheckId; ok: false; cause: string; output: string; port?: number; bin?: string }
  | { check: FixItCheckId; ok: null; output?: string };

interface CardWords {
  title: string;
  blocks: string[];
  action: FixItAction;
  closesWhen: string;
  command: string;
}

const IN_TERMINAL = "On your Mac, in Terminal:";
const TAILNET_BLOCKS = ["the app on your phone", "links in pings"];
const TAILNET_CLOSES = "Tailscale serves the app to your phone";
const TAILNET_FIXED = "Fixed: your phone can reach the app";
const TAILSCALE_APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

/** The one step for Tailscale run as a background service (no app): its own command line, which needs the Mac's password. */
const TAILNET_DAEMON_FIX: Record<string, { title: string; lead: string; text: (bin: string) => string }> = {
  "daemon-down": {
    title: "Tailscale isn't running on this Mac",
    lead: IN_TERMINAL,
    text: () => (process.platform === "linux" ? "sudo systemctl restart tailscaled" : "sudo brew services restart tailscale")
  },
  stopped: { title: "Tailscale is turned off on this Mac", lead: IN_TERMINAL, text: (bin) => `sudo ${bin} up` },
  "signed-out": { title: "Tailscale is signed out on this Mac", lead: "On your Mac, in Terminal, then open the link it prints to sign in:", text: (bin) => `sudo ${bin} up` }
};

/** The card's words for a failing check. The tailnet's cause picks its one action. */
export function fixItWords(result: Extract<FixItResult, { ok: false }>): CardWords {
  switch (result.check) {
    case "claude-signin":
      return {
        title: "Claude is signed out",
        blocks: ["every worker", "the coordinator"],
        action: { kind: "copy", lead: IN_TERMINAL, text: "claude auth login" },
        closesWhen: "Claude says you're signed in",
        command: "claude auth status"
      };
    case "github-token":
      return {
        title: "GitHub sign-in has expired",
        blocks: ["new pull requests", "merges"],
        action: { kind: "copy", lead: IN_TERMINAL, text: "gh auth login --web && gh auth setup-git" },
        closesWhen: "GitHub accepts the sign-in",
        command: "gh auth status"
      };
    case "github-jobs":
      return {
        title: "GitHub has stopped running your checks",
        blocks: ["merges that wait for checks"],
        action: { kind: "link", label: "Fix the payment or raise the limit", url: "https://github.com/settings/billing" },
        closesWhen: "GitHub starts the checks again; Arcadia asks it to every hour",
        command: "GitHub's own note on each job it refused"
      };
    case "ntfy":
      return {
        title: "Pings to your phone aren't arriving",
        blocks: ["pings to your phone"],
        action: { kind: "settings", label: "Fix ntfy", row: "push", field: "ntfy" },
        closesWhen: "a ping goes through",
        command: "the last ntfy send"
      };
    case "tailnet": {
      const bin = result.bin ?? TAILSCALE_APP;
      const port = result.port ?? 443;
      const command = `${bin} status --json; ${bin} serve status --json`;
      if (bin !== TAILSCALE_APP && TAILNET_DAEMON_FIX[result.cause]) {
        // The background service has no app to open: each step is its own command.
        const fix = TAILNET_DAEMON_FIX[result.cause];
        return { title: fix.title, blocks: TAILNET_BLOCKS, action: { kind: "copy", lead: fix.lead, text: fix.text(bin) }, closesWhen: TAILNET_CLOSES, command };
      }
      if (result.cause === "stopped") {
        return { title: "Tailscale isn't running on this Mac", blocks: TAILNET_BLOCKS, action: { kind: "copy", lead: "On your Mac, in Terminal, then turn it on:", text: "open -a Tailscale" }, closesWhen: TAILNET_CLOSES, command };
      }
      if (result.cause === "signed-out") {
        // Signing in is the operator's own step: Arcadia never sees the password.
        return { title: "Tailscale is signed out on this Mac", blocks: TAILNET_BLOCKS, action: { kind: "copy", lead: "On your Mac, in Terminal, then sign in:", text: "open -a Tailscale" }, closesWhen: TAILNET_CLOSES, command };
      }
      if (result.cause === "https-off") {
        return { title: "Your tailnet has HTTPS turned off", blocks: TAILNET_BLOCKS, action: { kind: "link", label: "Turn on HTTPS", url: "https://login.tailscale.com/admin/dns" }, closesWhen: TAILNET_CLOSES, command };
      }
      // Opening the Mac to the tailnet stays a person's own step (the installer's rule), so it is copyable, never a button.
      return {
        title: "Your phone can't reach the app",
        blocks: TAILNET_BLOCKS,
        action: { kind: "copy", lead: IN_TERMINAL, text: `${bin} serve --bg --https=${port} http://127.0.0.1:${port}` },
        closesWhen: TAILNET_CLOSES,
        command
      };
    }
  }
}

const FIXED: Record<FixItCheckId, string> = {
  "claude-signin": "Fixed: Claude is signed in",
  "github-token": "Fixed: GitHub accepts the sign-in",
  "github-jobs": "Fixed: GitHub runs your checks again",
  ntfy: "Fixed: pings reach your phone",
  tailnet: TAILNET_FIXED
};

/** The open fix-it card for a check, in any project: setup is the host's, so there is one at most. */
export function openFixIt(file: CardsFile, check: FixItCheckId): DecisionCard | null {
  return file.cards.find((card) => card.kind === "fix-it" && card.answer === null && card.questionKey === `${FIX_IT_KEY}${check}`) ?? null;
}

/** The newest card for a check, open or closed. */
function lastFixIt(file: CardsFile, check: FixItCheckId): DecisionCard | null {
  const key = `${FIX_IT_KEY}${check}`;
  return file.cards.filter((card) => card.kind === "fix-it" && card.questionKey === key).at(-1) ?? null;
}

/** How long after "It's fixed" a failing check says so on its new card. */
const SAID_FIXED_WINDOW_MS = 30 * 60_000;

/** Every "this check is wrong" for a check that no pass has ended yet. */
function openDisputes(file: CardsFile, check: FixItCheckId): DecisionCard[] {
  const key = `${FIX_IT_KEY}${check}`;
  return file.cards.filter((card) => card.kind === "fix-it" && card.questionKey === key && card.answer?.by === "operator" && card.answer.optionId === FIX_IT_CHECK_WRONG && !card.fixIt?.passedAt);
}

/**
 * The operator said this check is wrong, for this cause, and it hasn't passed
 * since: a failure the same way raises nothing (and doesn't take over a card
 * open for another cause). A different cause is news; a pass ends the silence.
 */
export function silencedBy(file: CardsFile, result: Extract<FixItResult, { ok: false }>): DecisionCard | null {
  return openDisputes(file, result.check).find((card) => card.fixIt?.cause === result.cause) ?? null;
}

export interface FixItSync {
  raised: string[];
  updated: string[];
  closed: string[];
  /** Failing checks the operator called wrong: no card. */
  silenced: string[];
}

/**
 * Applies check results to the cards: a failure raises one card or updates the
 * open one; a pass closes the open one. `home` is the project a new card is
 * filed under (setup belongs to the whole host; a card needs a project).
 */
export function syncFixIts(file: CardsFile, home: string, results: readonly FixItResult[], now: Date = new Date(), observedAt: Date = now): FixItSync {
  const at = now.toISOString();
  const out: FixItSync = { raised: [], updated: [], closed: [], silenced: [] };
  for (const result of results) {
    const open = openFixIt(file, result.check);
    if (result.ok === null) continue;
    if (result.ok) {
      // A pass ends a "this check is wrong" silence: the check works again, so its next failure counts.
      // Only a pass whose check started after the operator said so (the same millisecond is too close to call): older news never ends it.
      for (const disputed of openDisputes(file, result.check)) {
        if (disputed.fixIt && Date.parse(disputed.answer!.answeredAt) < observedAt.getTime()) disputed.fixIt.passedAt = at;
      }
      if (!open) continue;
      if (open.fixIt) open.fixIt.checkedAt = at;
      open.answer = { optionId: "fixed", note: FIXED[result.check], answeredAt: at, by: "arcadia" };
      out.closed.push(open.id);
      continue;
    }
    const silent = silencedBy(file, result);
    if (silent) {
      out.silenced.push(silent.id);
      continue;
    }
    const words = fixItWords(result);
    const last = open ? null : lastFixIt(file, result.check);
    // Closed after this check started: the failure is older news than the fix (a tick may wait minutes for its turn), so it raises nothing.
    if (last?.answer && Date.parse(last.answer.answeredAt) > observedAt.getTime()) continue;
    const saidFixed = last?.answer?.by === "operator" && last.answer.optionId === FIX_IT_FIXED && now.getTime() - Date.parse(last.answer.answeredAt) < SAID_FIXED_WINDOW_MS ? last.answer.answeredAt : undefined;
    const fixIt: FixIt = {
      check: result.check,
      cause: result.cause,
      blocks: words.blocks,
      action: words.action,
      closesWhen: words.closesWhen,
      command: words.command,
      output: clip(result.output),
      firstSeenAt: open?.fixIt?.firstSeenAt ?? at,
      checkedAt: at,
      ...(open?.fixIt?.saidFixedAt ? { saidFixedAt: open.fixIt.saidFixedAt } : saidFixed ? { saidFixedAt: saidFixed } : {})
    };
    if (open) {
      open.title = words.title;
      open.body = body(words, fixIt);
      open.fixIt = fixIt;
      out.updated.push(open.id);
      continue;
    }
    const raised = raiseCard(file, { project: home, taskId: null, kind: "fix-it", questionKey: `${FIX_IT_KEY}${result.check}`, title: words.title, body: body(words, fixIt), fixIt }, now);
    out.raised.push(raised.card.id);
  }
  return out;
}

/** The card's whole text in one place, for surfaces that show only title and body (Discord, voice, older apps). */
function body(words: CardWords, fixIt: FixIt): string {
  const action = fixIt.action.kind === "copy" ? `${fixIt.action.lead} \`${fixIt.action.text}\`` : fixIt.action.kind === "link" ? `${fixIt.action.label}: ${fixIt.action.url}` : `${fixIt.action.label} in Settings › Push channels.`;
  return `Blocks: ${words.blocks.join(", ")}. ${action} Closes itself when ${words.closesWhen}.`;
}

function clip(text: string): string {
  const line = text.trim();
  return line.length > 600 ? `${line.slice(0, 599)}…` : line;
}

/* ---------- the checks ---------- */

export interface RunResult {
  /** null when the program isn't installed or didn't finish in time. */
  code: number | null;
  /** stdout and stderr together, for Details. */
  output: string;
  /** stdout alone, where a check parses it. Absent from older runners: output stands in. */
  stdout?: string;
}

export type Runner = (file: string, args: string[]) => Promise<RunResult>;

const CHECK_TIMEOUT_MS = 15_000;

/**
 * The Mac app's one binary is both the app and its command line, and guesses
 * which from the environment: without a terminal's TERM or SHLVL (a launchd
 * job has neither) it tries to open the app and fails with "The Tailscale GUI
 * failed to start ... CLIError error 3". TAILSCALE_BE_CLI=1 makes it the
 * command line always; every other program ignores it.
 */
export function checkEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, TAILSCALE_BE_CLI: "1" };
}

export const runCommand: Runner = (file, args) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: CHECK_TIMEOUT_MS, encoding: "utf8", env: checkEnv() }, (error, stdout, stderr) => {
      const output = `${stdout ?? ""}${stderr ? `\n${stderr}` : ""}`.trim();
      const out = (stdout ?? "").trim();
      if (!error) return resolve({ code: 0, output, stdout: out });
      const failure = error as NodeJS.ErrnoException & { code?: unknown; killed?: boolean };
      // Killed (the timeout) is "didn't finish", never an exit code: it can't tell.
      if (typeof failure.code === "number" && !failure.killed) return resolve({ code: failure.code, output, stdout: out });
      resolve({ code: null, output: output || error.message, stdout: out });
    });
  });

export async function checkClaude(run: Runner = runCommand): Promise<FixItResult> {
  const result = await run("claude", ["auth", "status"]);
  if (result.code === null) return { check: "claude-signin", ok: null, output: result.output };
  return result.code === 0 ? { check: "claude-signin", ok: true } : { check: "claude-signin", ok: false, cause: "signed-out", output: result.output };
}

export async function checkGitHub(run: Runner = runCommand): Promise<FixItResult> {
  const result = await run("gh", ["auth", "status"]);
  if (result.code === null) return { check: "github-token", ok: null, output: result.output };
  return result.code === 0 ? { check: "github-token", ok: true } : { check: "github-token", ok: false, cause: "signed-out", output: result.output };
}

/** Read from the PR flow's last sweep, which sees the refusals. No sweep yet: can't tell. */
export function checkGitHubJobs(stateDir: string): FixItResult {
  const { sweptAt, checksRefused } = readLedger(stateDir);
  if (!sweptAt) return { check: "github-jobs", ok: null };
  if (!checksRefused?.length) return { check: "github-jobs", ok: true };
  return { check: "github-jobs", ok: false, cause: "billing", output: `GitHub says recent payments failed or the Actions spending limit was reached. Refused in ${checksRefused.join(", ")}.` };
}

/** The last ntfy send, recorded by the push guard (push.ts guardedBackends). */
export interface NtfyHealth {
  ok: boolean;
  at: string;
  error: string | null;
}

export const NTFY_HEALTH_FILE = "ntfy-health.json";

export function recordNtfyHealth(stateDir: string, health: NtfyHealth): void {
  const file = path.join(stateDir, NTFY_HEALTH_FILE);
  withFileLock(file, () => writeJsonAtomic(file, health));
}

export function readNtfyHealth(stateDir: string): NtfyHealth | null {
  const file = path.join(stateDir, NTFY_HEALTH_FILE);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as NtfyHealth;
    return typeof parsed.ok === "boolean" && typeof parsed.at === "string" ? parsed : null;
  } catch {
    return null;
  }
}

/** ntfy off: nothing to fix. On without a topic, or its last send failed: broken. Never sent yet: can't tell. */
export function checkNtfy(config: Pick<LoopConfig, "push">, stateDir: string): FixItResult {
  if (!config.push.ntfy.enabled) return { check: "ntfy", ok: true };
  if (!config.push.ntfy.topic) return { check: "ntfy", ok: false, cause: "no-topic", output: "ntfy is on but has no topic." };
  const health = readNtfyHealth(stateDir);
  if (!health) return { check: "ntfy", ok: null };
  return health.ok ? { check: "ntfy", ok: true } : { check: "ntfy", ok: false, cause: "send-failed", output: `Last try ${health.at}: ${health.error ?? "failed"}` };
}

/** The app's tailnet address and port, when appUrl is one; null otherwise (Tailscale is optional). */
export function tailnetTarget(appUrl: string | null): { host: string; port: number } | null {
  if (!appUrl) return null;
  try {
    const url = new URL(appUrl);
    if (!url.hostname.endsWith(".ts.net")) return null;
    return { host: url.hostname, port: url.port ? Number(url.port) : 443 };
  } catch {
    return null;
  }
}

/**
 * The JSON a Tailscale command printed, or null when it printed none. Only
 * stdout is read: a warning on stderr (a client/daemon version mismatch, say)
 * must never turn a working tailnet into a broken one. A stray line before the
 * JSON is skipped the same way.
 */
export function tailscaleJson<T>(result: RunResult): T | null {
  const text = (result.stdout ?? result.output).trim();
  for (const candidate of [text, text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)]) {
    if (!candidate.startsWith("{")) continue;
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // try the next shape
    }
  }
  return null;
}

/** Tailscale's backend states that mean nobody is signed in, and that mean it's switched off. */
const TS_SIGNED_OUT = new Set(["NeedsLogin", "NeedsMachineAuth"]);
const TS_STOPPED = new Set(["Stopped", "NoState"]);
/**
 * The CLI's own words, without JSON, when Tailscale is switched off. The Mac
 * app's CLI failing to reach Tailscale is not among them: it can fail from a
 * background job while the app is up and connected.
 */
const TS_NOT_RUNNING = /Tailscale is stopped/i;
/** The background service's CLI, when the service itself isn't there to answer. */
const TS_NO_DAEMON = /failed to connect to local (tailscaled|Tailscale daemon)/i;

export async function checkTailnet(appUrl: string | null, run: Runner = runCommand, bin: string = existsSync(TAILSCALE_APP) ? TAILSCALE_APP : "tailscale"): Promise<FixItResult | null> {
  const target = tailnetTarget(appUrl);
  if (!target) return null;
  const status = await run(bin, ["status", "--json"]);
  // Not installed, timed out or killed: it couldn't tell, so nothing opens or closes.
  if (status.code === null) return { check: "tailnet", ok: null, output: status.output };
  const parsed = tailscaleJson<{ BackendState?: string; Self?: { DNSName?: string }; CertDomains?: string[] | null }>(status);
  const broken = (cause: string, output: string): FixItResult => ({ check: "tailnet", ok: false, cause, output, port: target.port, bin });
  if (!parsed) {
    if (bin !== TAILSCALE_APP && TS_NO_DAEMON.test(status.output)) return broken("daemon-down", status.output);
    // Only words that plainly say Tailscale isn't running count; anything else (a sandbox refusal, an odd build) can't tell.
    return TS_NOT_RUNNING.test(status.output) ? broken("stopped", status.output) : { check: "tailnet", ok: null, output: status.output };
  }
  const state = parsed.BackendState ?? "";
  if (TS_SIGNED_OUT.has(state)) return broken("signed-out", status.output);
  if (TS_STOPPED.has(state)) return broken("stopped", status.output);
  // Starting, or a state this check doesn't know: it can't tell yet.
  if (state !== "Running") return { check: "tailnet", ok: null, output: status.output };
  const serve = await run(bin, ["serve", "status", "--json"]);
  if (serve.code === null) return { check: "tailnet", ok: null, output: serve.output };
  // Tailscale prints nothing (or "{}") when it serves nothing.
  // Empty means "serves nothing" only after a clean exit; a failed read can't tell.
  const served = (serve.stdout ?? serve.output).trim() === "" ? (serve.code === 0 ? {} : null) : tailscaleJson<{ Web?: Record<string, unknown> }>(serve);
  if (!served) return { check: "tailnet", ok: null, output: serve.output };
  if (Object.keys(served.Web ?? {}).some((key) => key.endsWith(`:${target.port}`))) return { check: "tailnet", ok: true };
  const https = Array.isArray(parsed.CertDomains) && parsed.CertDomains.length > 0;
  return broken(https ? "not-serving" : "https-off", serve.output || "Tailscale serves nothing.");
}

/** Every setup check this host applies, run together. */
export function hostFixItChecks(readConfig: () => LoopConfig, stateDir: string, run: Runner = runCommand): () => Promise<FixItResult[]> {
  return async () => {
    const config = readConfig();
    const results = await Promise.all([checkClaude(run), checkGitHub(run), Promise.resolve(checkGitHubJobs(stateDir)), Promise.resolve(checkNtfy(config, stateDir)), checkTailnet(config.appUrl, run)]);
    return results.filter((result): result is FixItResult => result !== null);
  };
}
