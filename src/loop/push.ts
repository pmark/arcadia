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
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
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
  if (!config.user || !config.token) throw new Error("Pushover is on but needs both --user and --token.");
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
export function pushBackends(config: LoopPushConfig, fetchImpl: Fetch = fetch): PushBackend[] {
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
        throw error;
      }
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
export function pushBackendsReporting(config: LoopPushConfig, report: (problem: string) => void, fetchImpl: Fetch = fetch): PushBackend[] {
  const backends: PushBackend[] = [];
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
