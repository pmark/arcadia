import { execFile } from "node:child_process";
import { openSync, closeSync, constants, fstatSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { secretsFilePath } from "../../../src/loop/push.js";
import { OperatorError } from "../src/contract/operator.ts";
import { writeWhole } from "./labSite.ts";
import { addressProblem, fetchPublic, type FetchOptions } from "./publicFetch.ts";

const ADDRESS_HELP = "Enter the site's full HTTPS address using your workers.dev subdomain or a domain already on your Cloudflare account.";
const LOGIN_HELP = "Connect Cloudflare on the Operator host by signing in to Wrangler or adding a Cloudflare API token to Arcadia's owner-only keys file.";
const fail = (message: string) => new OperatorError("conflict", message);
const KEYS = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_KEY", "CLOUDFLARE_EMAIL"];

export function siteAddress(value: unknown): URL {
  try {
    if (typeof value === "string") {
      const url = new URL(value.trim());
      if (!addressProblem(url) && !isIP(url.hostname) && url.pathname === "/" && !url.search && !url.hash && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)) return url;
    }
  } catch {
    // Use the same setup hint for malformed and missing addresses.
  }
  throw fail(ADDRESS_HELP);
}

/** Only the Wrangler child receives keys; its output is consumed here and never forwarded. */
function wranglerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child = Object.fromEntries(["HOME", "USER", "PATH", "TMPDIR", "XDG_CONFIG_HOME"].map((key) => [key, env[key]]));
  child.CI = "1";
  child.WRANGLER_SEND_METRICS = "false";
  child.WRANGLER_LOG_LEVEL = "none";
  child.WRANGLER_LOG_PATH = "/dev/null";
  let fd: number;
  try {
    fd = openSync(secretsFilePath(env), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return child;
    throw fail("Arcadia's owner-only keys file can't be opened; check its permissions on the Operator host.");
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()) || stat.size > 64 * 1024) {
      throw fail("Set Arcadia's keys file to owner-only access on the Operator host.");
    }
    for (const line of readFileSync(fd, "utf8").split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match && KEYS.includes(match[1])) child[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch (error) {
    if (error instanceof OperatorError) throw error;
    throw fail("Arcadia's owner-only keys file can't be read on the Operator host.");
  } finally {
    closeSync(fd);
  }
  return child;
}

interface WranglerResult { kind: "ok" | "missing" | "login" | "timeout" | "failed" }
export type Wrangler = (args: string[], cwd: string, env: NodeJS.ProcessEnv) => Promise<WranglerResult>;
const runWrangler: Wrangler = (args, cwd, env) => new Promise((resolve) => {
  execFile("wrangler", args, { cwd, env, timeout: 120_000 }, (error, stdout, stderr) => {
    const output = stdout + stderr;
    if (error?.code === "ENOENT") return resolve({ kind: "missing" });
    if (error?.killed) return resolve({ kind: "timeout" });
    if (/not authenticated|not logged in|authentication error|requires a cloudflare_api_token|invalid access token/i.test(output)) return resolve({ kind: "login" });
    resolve({ kind: error ? "failed" : "ok" });
  });
});

export const versionMarker = (id: string) => `<!-- arcadia-lab-build:${id} -->`;

/** Only the old Worker served experiment.json directly at the experiment's public address. */
export async function legacyPieces(address: URL, names: string[], network?: FetchOptions): Promise<{ names: string[]; uncertain: boolean }> {
  const shown: string[] = [];
  let uncertain = false;
  for (let i = 0; i < names.length; i += 12) {
    const found = await Promise.all(names.slice(i, i + 12).map(async (name) => {
      try {
        const result = await fetchPublic(new URL(`${name}/experiment.json`, address).href, { ...network, maxRedirects: 0, maxBytes: 32_000, timeoutMs: 2500 });
        return result.type === "application/json" ? name : null;
      } catch (error) {
        if (!/ answered 404\.$/.test(error instanceof Error ? error.message : "")) uncertain = true;
        return null;
      }
    }));
    shown.push(...found.filter((name) => name !== null));
  }
  return { names: shown, uncertain };
}

export async function sendSite(input: { dir: string; id: string; name: string; address: URL; env: NodeJS.ProcessEnv; network?: FetchOptions; wrangler?: Wrangler }): Promise<void> {
  const { dir, id, name, address, network } = input;
  const workers = address.hostname.endsWith(".workers.dev");
  if (workers && !new RegExp(`^${name}\\.[a-z0-9-]+\\.workers\\.dev$`).test(address.hostname)) {
    throw fail(`Use the workers.dev address starting with ${name} and followed by your Cloudflare subdomain.`);
  }
  const env = wranglerEnv(input.env);
  const run = input.wrangler ?? runWrangler;
  const identity = await run(["whoami"], dir, env);
  if (identity.kind === "missing") throw fail("Install Wrangler on the Operator host so Publish can send your site.");
  if (identity.kind !== "ok") throw fail(LOGIN_HELP);

  // The original Lab Worker already has this migration tag; retaining the class preserves
  // its objects while the new Worker exposes only static assets and no data endpoints.
  writeWhole(join(dir, "worker.mjs"), `import { DurableObject } from "cloudflare:workers";
export class LabStore extends DurableObject {}
export default { fetch(request, env) { return env.ASSETS.fetch(request); } };
`);
  writeWhole(join(dir, "wrangler.jsonc"), JSON.stringify({
    name,
    main: "worker.mjs",
    compatibility_date: "2025-11-01",
    assets: { directory: "./public-site", binding: "ASSETS" },
    durable_objects: { bindings: [{ name: "STORE", class_name: "LabStore" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["LabStore"] }],
    workers_dev: workers,
    preview_urls: false,
    ...(workers ? {} : { routes: [{ pattern: address.hostname, custom_domain: true }] })
  }));
  const sent = await run(["deploy", "--config", "wrangler.jsonc"], dir, env);
  if (sent.kind === "login") throw fail(LOGIN_HELP);
  if (sent.kind === "timeout") throw fail("Cloudflare upload timed out, so Publish couldn't confirm what is live.");
  if (sent.kind !== "ok") throw fail("Wrangler couldn't send the site; check the Cloudflare account's Worker permissions and address.");
  const fresh = new URL(address);
  fresh.searchParams.set("build", id);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const live = await fetchPublic(fresh.href, { timeoutMs: 4000, ...network, maxRedirects: 0 });
      if (live.type === "text/html" && live.body.includes(versionMarker(id))) return;
    } catch {
      // The address can take a moment to start answering after an upload.
    }
    if (attempt < 4 && !network?.get) await delay(2500);
  }
  throw fail("Cloudflare received the build, but the new version didn't answer at the chosen address.");
}
