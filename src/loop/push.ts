/**
 * Phone push for the loop's pings, beside Discord. Each backend takes the same
 * short message (one line, one link) the Discord digest sends:
 *
 * - ntfy (https://ntfy.sh): free, open source, no account. The operator
 *   installs the ntfy app and subscribes to a long random topic; the topic
 *   name is the only secret. A self-hosted server works too.
 * - Pushover (https://pushover.net): a paid-once app; needs the operator's
 *   user key and an application token.
 *
 * Both are off by default. Decisions are still made in the app, never in a
 * notification: the link opens the card.
 *
 * Keys live in the environment, never in the loop's config.json (operator,
 * 2026-12-13): ARCADIA_PUSHOVER_USER, ARCADIA_PUSHOVER_TOKEN and
 * ARCADIA_NTFY_TOKEN, read at each send. The app and the tick timer start
 * from different places, so the same names are also read from one private
 * env file, ~/.config/arcadia/secrets.env (or ARCADIA_SECRETS_FILE), which
 * must be readable by its owner only. A real environment variable wins.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { recordNtfyHealth } from "./fixIt.js";
import { withFileLock, writeJsonAtomic } from "./store.js";

export const DEFAULT_NTFY_SERVER = "https://ntfy.sh";
const PUSHOVER_URL = "https://api.pushover.net/1/messages.json";
/** The same message to the same backend inside this window is sent once. */
export const PUSH_DEDUP_MINUTES = 10;
/** At most this many pushes per backend per hour, so a runaway loop can't flood a phone. */
export const PUSH_HOURLY_CAP = 20;
const TIMEOUT_MS = 10_000;

export interface NtfyConfig {
  enabled: boolean;
  /** Base URL of the ntfy server, default https://ntfy.sh. */
  server: string;
  /** The topic the phone subscribes to. On a public server, anyone who knows it can read and post. */
  topic: string | null;
  /** Access token for a protected topic or a private server. */
  token: string | null;
}

export interface PushoverConfig {
  enabled: boolean;
  /** The operator's user key (or a group key). */
  user: string | null;
  /** The application's API token. */
  token: string | null;
}

export interface LoopPushConfig {
  ntfy: NtfyConfig;
  pushover: PushoverConfig;
}

export const DEFAULT_PUSH_CONFIG: LoopPushConfig = {
  ntfy: { enabled: false, server: DEFAULT_NTFY_SERVER, topic: null, token: null },
  pushover: { enabled: false, user: null, token: null }
};

/** Fills missing fields of a stored push block with the defaults. */
export function normalizePushConfig(stored: Partial<{ ntfy: Partial<NtfyConfig>; pushover: Partial<PushoverConfig> }> | undefined): LoopPushConfig {
  return {
    ntfy: { ...DEFAULT_PUSH_CONFIG.ntfy, ...(stored?.ntfy ?? {}) },
    pushover: { ...DEFAULT_PUSH_CONFIG.pushover, ...(stored?.pushover ?? {}) }
  };
}

/** Every key the secrets file may hold: the push keys, and the messaging front door's bot token (apps/web/server/messaging.ts). */
export const PUSH_SECRET_NAMES = ["ARCADIA_PUSHOVER_USER", "ARCADIA_PUSHOVER_TOKEN", "ARCADIA_NTFY_TOKEN", "ARCADIA_TELEGRAM_TOKEN"] as const;
type PushSecretName = (typeof PUSH_SECRET_NAMES)[number];
export type PushSecrets = Partial<Record<PushSecretName, string>>;

export function secretsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return env.ARCADIA_SECRETS_FILE?.trim() || path.join(homedir(), ".config", "arcadia", "secrets.env");
}

/**
 * Reads the push keys from a `NAME=value` env file. Only the push names are
 * taken; comments, blank lines, `export ` and surrounding quotes are allowed.
 * A file that group or others can read is refused, so a key never sits in a
 * file other accounts can open.
 */
export function readSecretsFile(file: string): PushSecrets {
  if (!existsSync(file)) return {};
  const mode = statSync(file).mode;
  if (process.platform !== "win32" && (mode & 0o077) !== 0) {
    throw new Error(`${file} is readable by other accounts; run: chmod 600 ${file}`);
  }
  const secrets: PushSecrets = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    const match = /^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || !(PUSH_SECRET_NAMES as readonly string[]).includes(match[1])) continue;
    const value = match[2].trim().replace(/^(['"])(.*)\1$/, "$2").trim();
    if (value) secrets[match[1] as PushSecretName] = value;
  }
  return secrets;
}

/**
 * Saves push keys into the secrets file (created 0600 in a 0700 folder),
 * replacing a name already there and keeping every other line.
 */
export function saveSecrets(file: string, updates: PushSecrets): void {
  const names = Object.keys(updates) as PushSecretName[];
  if (!names.length) return;
  if (names.some((name) => /[\r\n]/.test(updates[name] ?? ""))) throw new Error("A key can't contain a line break.");
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Tighten an existing file before any key goes into it.
  if (existsSync(file)) chmodSync(file, 0o600);
  const lines = existsSync(file) ? readFileSync(file, "utf8").replace(/\n+$/, "").split(/\r?\n/) : ["# Arcadia's private keys. Owner-only (chmod 600); never commit or share this file."];
  for (const name of names) {
    const line = `${name}=${updates[name]}`;
    const at = lines.findIndex((raw) => new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(raw));
    if (at >= 0) lines[at] = line;
    else lines.push(line);
  }
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** The push keys: each environment variable, else the secrets file. */
export function pushSecrets(env: NodeJS.ProcessEnv = process.env): PushSecrets {
  const fromFile = readSecretsFile(secretsFilePath(env));
  const secrets: PushSecrets = {};
  for (const name of PUSH_SECRET_NAMES) {
    const value = env[name]?.trim() || fromFile[name];
    if (value) secrets[name] = value;
  }
  return secrets;
}

/**
 * The push config with its keys filled from the environment. A key the
 * environment has wins over one an older config.json still holds.
 */
export function withPushSecrets(config: LoopPushConfig, secrets: PushSecrets): LoopPushConfig {
  return {
    ntfy: { ...config.ntfy, token: secrets.ARCADIA_NTFY_TOKEN ?? config.ntfy.token },
    pushover: { ...config.pushover, user: secrets.ARCADIA_PUSHOVER_USER ?? config.pushover.user, token: secrets.ARCADIA_PUSHOVER_TOKEN ?? config.pushover.token }
  };
}

export interface PushMessage {
  message: string;
  link: string | null;
  kind: "attention" | "fyi";
}

export interface PushBackend {
  name: string;
  /** Resolves "duplicate" when the message was already sent recently and was not sent again. */
  send(message: PushMessage): Promise<void | "duplicate">;
}

type Fetch = typeof fetch;

/** A topic nobody will guess: `arcadia-` and 22 random URL-safe characters. */
export function newNtfyTopic(): string {
  return `arcadia-${randomBytes(16).toString("base64url").slice(0, 22)}`;
}

const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;

export function assertNtfyTopic(topic: string): string {
  if (!TOPIC.test(topic)) throw new Error("An ntfy topic is 1 to 64 letters, digits, - or _.");
  return topic;
}

export function assertHttpUrl(url: string, what: string): string {
  if (!/^https?:\/\/[^\s/?#]+[^\s?#]*$/.test(url)) throw new Error(`${what} must be a plain http(s) URL with no query or fragment.`);
  return url.replace(/\/+$/, "");
}

/** The phone subscribes here: open it on the phone, or add the topic in the ntfy app. */
export function ntfySubscribeUrl(config: Pick<NtfyConfig, "server" | "topic">): string | null {
  return config.topic ? `${config.server.replace(/\/+$/, "")}/${config.topic}` : null;
}

async function expectOk(response: Response, who: string): Promise<void> {
  if (response.ok) return;
  let detail = "";
  try {
    detail = (await response.text()).trim().slice(0, 200);
  } catch {
    // The status alone is enough.
  }
  throw new Error(`${who} answered ${response.status}${detail ? `: ${detail}` : ""}`);
}

export function ntfyBackend(config: NtfyConfig, fetchImpl: Fetch = fetch): PushBackend {
  if (!config.topic) throw new Error("ntfy is on but has no topic. Run `arcadia loop notify ntfy on` to pick one.");
  const topic = assertNtfyTopic(config.topic);
  const server = assertHttpUrl(config.server || DEFAULT_NTFY_SERVER, "The ntfy server");
  return {
    name: "ntfy",
    async send(message) {
      const body: Record<string, unknown> = {
        topic,
        title: "Arcadia",
        message: message.message,
        priority: message.kind === "attention" ? 4 : 3,
        tags: message.kind === "attention" ? ["bell"] : []
      };
      if (message.link) {
        body.click = message.link;
        body.actions = [{ action: "view", label: "Open", url: message.link, clear: true }];
      }
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (config.token) headers.authorization = `Bearer ${config.token}`;
      const response = await fetchImpl(server, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
      await expectOk(response, "ntfy");
    }
  };
}

export function pushoverBackend(config: PushoverConfig, fetchImpl: Fetch = fetch): PushBackend {
  if (!config.user || !config.token) throw new Error(`Pushover is on but needs ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in the environment or in ${secretsFilePath()}.`);
  const user = config.user;
  const token = config.token;
  return {
    name: "pushover",
    async send(message) {
      const form = new URLSearchParams({ token, user, title: "Arcadia", message: message.message, priority: message.kind === "attention" ? "0" : "-1" });
      if (message.link) {
        form.set("url", message.link);
        form.set("url_title", "Open in Arcadia");
      }
      const response = await fetchImpl(PUSHOVER_URL, { method: "POST", body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
      await expectOk(response, "Pushover");
    }
  };
}

/** The push backends switched on in this config. A backend that is on but misconfigured throws, so the operator hears why (see pushBackendsReporting). */
export function pushBackends(stored: LoopPushConfig, fetchImpl: Fetch = fetch, secrets?: PushSecrets): PushBackend[] {
  const config = withPushSecrets(stored, secrets ?? (anyPushOn(stored) ? pushSecrets() : {}));
  const backends: PushBackend[] = [];
  if (config.ntfy.enabled) backends.push(ntfyBackend(config.ntfy, fetchImpl));
  if (config.pushover.enabled) backends.push(pushoverBackend(config.pushover, fetchImpl));
  return backends;
}

interface PushLog {
  /** message is the line and its link: the same line about another task isn't a duplicate. */
  sent: { backend: string; message: string; at: string }[];
}

/**
 * Wraps backends with a duplicate window and an hourly cap kept in
 * `<state>/push-log.json`. A skipped message is not an error. The check and
 * the record happen under the file's lock (the app and the timer can both
 * send); a send that fails takes its record back out.
 */
export function guardedBackends(backends: PushBackend[], stateDir: string, now: () => Date = () => new Date()): PushBackend[] {
  const file = path.join(stateDir, "push-log.json");
  const read = (): PushLog => {
    if (!existsSync(file)) return { sent: [] };
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as PushLog;
      return Array.isArray(parsed.sent) ? parsed : { sent: [] };
    } catch {
      return { sent: [] };
    }
  };
  return backends.map((backend) => ({
    name: backend.name,
    async send(message) {
      const at = now().toISOString();
      const key = `${message.message}\n${message.link ?? ""}`;
      const verdict = withFileLock(file, (): "send" | "duplicate" | "cap" => {
        const hourAgo = Date.parse(at) - 60 * 60_000;
        const log = read();
        log.sent = log.sent.filter((entry) => Date.parse(entry.at) > hourAgo);
        const mine = log.sent.filter((entry) => entry.backend === backend.name);
        const dedupSince = Date.parse(at) - PUSH_DEDUP_MINUTES * 60_000;
        if (mine.some((entry) => entry.message === key && Date.parse(entry.at) > dedupSince)) return "duplicate";
        if (mine.length >= PUSH_HOURLY_CAP) return "cap";
        log.sent.push({ backend: backend.name, message: key, at });
        writeJsonAtomic(file, log);
        return "send";
      });
      if (verdict === "duplicate") return "duplicate";
      if (verdict === "cap") throw new Error(`${backend.name}: hourly cap of ${PUSH_HOURLY_CAP} reached; this one was not sent.`);
      try {
        await backend.send(message);
      } catch (error) {
        withFileLock(file, () => {
          const log = read();
          log.sent = log.sent.filter((entry) => !(entry.backend === backend.name && entry.at === at && entry.message === key));
          writeJsonAtomic(file, log);
        });
        // The ntfy fix-it card (fixIt.ts) reads the last send: a failure opens it, a success closes it.
        if (backend.name === "ntfy") recordNtfyHealth(stateDir, { ok: false, at, error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
      if (backend.name === "ntfy") recordNtfyHealth(stateDir, { ok: true, at, error: null });
    }
  }));
}

/**
 * Sends one message through every backend. Each is tried; if any fails, this
 * throws once with every failure named, after the others have been sent.
 */
export async function sendToAll(backends: PushBackend[], message: PushMessage): Promise<string[]> {
  const failures: string[] = [];
  const sent: string[] = [];
  for (const backend of backends) {
    try {
      const result = await backend.send(message);
      sent.push(result === "duplicate" ? `${backend.name} (same message sent in the last ${PUSH_DEDUP_MINUTES} minutes, not repeated)` : backend.name);
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
      failures.push(`${backend.name}: ${error instanceof Error ? error.message : String(error)}${cause}`);
    }
  }
  if (failures.length) throw new Error(`Not sent through ${failures.join("; ")}${sent.length ? ` (sent through ${sent.join(", ")})` : ""}`);
  return sent;
}

/**
 * Like pushBackends, but a misconfigured backend is left out and reported
 * instead of throwing, so the others (and Discord) still send.
 */
export function pushBackendsReporting(stored: LoopPushConfig, report: (problem: string) => void, fetchImpl: Fetch = fetch, secrets?: PushSecrets): PushBackend[] {
  const backends: PushBackend[] = [];
  let found: PushSecrets = {};
  if (secrets) found = secrets;
  else if (anyPushOn(stored)) {
    try {
      found = pushSecrets();
    } catch (error) {
      // A secrets file others can read: send no push at all, and say why once.
      report(error instanceof Error ? error.message : String(error));
      return [];
    }
  }
  const config = withPushSecrets(stored, found);
  const build = (on: boolean, make: () => PushBackend) => {
    if (!on) return;
    try {
      backends.push(make());
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    }
  };
  build(config.ntfy.enabled, () => ntfyBackend(config.ntfy, fetchImpl));
  build(config.pushover.enabled, () => pushoverBackend(config.pushover, fetchImpl));
  return backends;
}

/** Whether any push backend is switched on (configured or not). */
export function anyPushOn(config: LoopPushConfig): boolean {
  return config.ntfy.enabled || config.pushover.enabled;
}
