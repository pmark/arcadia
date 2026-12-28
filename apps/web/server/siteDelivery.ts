import { execFile } from "node:child_process";
import { openSync, closeSync, constants, fstatSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { delimiter, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { secretsFilePath } from "../../../src/loop/push.js";
import { OperatorError } from "../src/contract/operator.ts";
import { writeWhole } from "./labSite.ts";
import { addressProblem, fetchPublic, type FetchOptions } from "./publicFetch.ts";

const ADDRESS_HELP = "Enter the site's full HTTPS address using your workers.dev subdomain or a domain already on your Cloudflare account.";
export const LOGIN_HELP = "Connect Cloudflare on the Operator host by signing in to Wrangler or adding a Cloudflare API token to Arcadia's owner-only keys file.";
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
  // The Connect Cloudflare guide installs Wrangler in ~/.local, and Wrangler starts with `env node`: both are
  // found even when Arcadia wasn't started from a shell that has them on its PATH.
  child.PATH = [env.PATH, env.HOME && join(env.HOME, ".local/bin"), dirname(process.execPath)].filter(Boolean).join(delimiter);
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

/** `output` is read here for version ids only; it never reaches a message, a log or the browser. "absent": Cloudflare has no such Worker, or it was never deployed. */
interface WranglerResult { kind: "ok" | "missing" | "login" | "timeout" | "absent" | "failed"; output?: string }
export type Wrangler = (args: string[], cwd: string, env: NodeJS.ProcessEnv) => Promise<WranglerResult>;
const runWrangler: Wrangler = (args, cwd, env) => new Promise((resolve) => {
  execFile("wrangler", args, { cwd, env, timeout: 120_000 }, (error, stdout, stderr) => {
    const output = stdout + stderr;
    if (error?.code === "ENOENT") return resolve({ kind: "missing" });
    if (error?.killed) return resolve({ kind: "timeout" });
    if (/not authenticated|not logged in|authentication error|requires a cloudflare_api_token|invalid access token/i.test(output)) return resolve({ kind: "login" });
    if (error && /\[code: 10007\]|has no deployments/i.test(output)) return resolve({ kind: "absent" });
    resolve(error ? { kind: "failed" } : { kind: "ok", output: stdout });
  });
});

/** The version Cloudflare serves now; "none" when this Worker was never deployed, null when that can't be told. */
async function liveVersion(run: Wrangler, name: string, dir: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  // Wrangler prints this JSON, and why a read failed, only at its ordinary log level.
  const status = await run(["deployments", "status", "--json", "--name", name, "--config", "wrangler.jsonc"], dir, { ...env, WRANGLER_LOG_LEVEL: "log" });
  if (status.kind === "absent") return "none";
  if (status.kind !== "ok") return null;
  try {
    const { versions } = JSON.parse((status.output ?? "").replace(/^[^{]*/, "")) as { versions: { version_id: string; percentage: number }[] };
    return versions.length === 1 && /^[0-9a-f-]{36}$/.test(versions[0].version_id) ? versions[0].version_id : null;
  } catch {
    return null;
  }
}

/** After a failed Publish: makes sure the version visitors had before is the live one, and says in one sentence what is live. */
async function putBack(run: Wrangler, name: string, dir: string, env: NodeJS.ProcessEnv, before: string): Promise<string> {
  if (before === "none") return "There was no earlier version to put back, so the new one may still be up; publish again to check it.";
  if ((await liveVersion(run, name, dir, env)) === before) return "The old site is still up.";
  await run(["rollback", before, "--yes", "--name", name, "--message", "Arcadia: the new version couldn't be confirmed", "--config", "wrangler.jsonc"], dir, env);
  // Cloudflare's own answer decides, not the command's exit.
  if ((await liveVersion(run, name, dir, env)) === before) return "Arcadia put the old site back.";
  return "Arcadia couldn't confirm the old site is back; choose the previous version under this Worker's Deployments in Cloudflare.";
}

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

/** About a minute: a new address can take that long to start answering, and giving up now takes the new version down. */
const VERIFY_TRIES = 12;

export async function sendSite(input: { dir: string; id: string; name: string; address: URL; readKey: string; published: boolean; known: boolean; onFirst: () => void; env: NodeJS.ProcessEnv; network?: FetchOptions; wrangler?: Wrangler }): Promise<void> {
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

  // Known before anything is sent, so a failure can always put it back.
  const before = await liveVersion(run, name, dir, env);
  if (before === null) throw fail("Cloudflare didn't say which version of the site is live now, so nothing was sent.");
  // A site published from here has a version. None means the sign-in is for another account, where sending would create a stray site.
  if (before === "none" && input.published) throw fail(`The connected Cloudflare account has no site named ${name}, so nothing was sent; connect the account you published from.`);
  // Sending to a new domain turns the old address off, and putting a version back doesn't bring an address back.
  if (before !== "none" && !workers && !input.known) throw fail(`${name} is already live in Cloudflare at another address, so nothing was sent; publish to that address, or put it in the Lab's lab.json as "url" first.`);
  const failed = async (message: string) => fail(`${message} ${await putBack(run, name, dir, env, before)}`);

  // The original Lab Worker already has this migration tag. The counter uses
  // a separate object in the same class, while the old saves remain untouched.
  writeWhole(join(dir, "wrangler.jsonc"), JSON.stringify({
    name,
    main: "worker.mjs",
    compatibility_date: "2025-11-01",
    assets: { directory: "./public-site", binding: "ASSETS", run_worker_first: ["/_lab/plays", "/hot.json"] },
    observability: { enabled: false },
    vars: { PLAY_READ_KEY: input.readKey },
    durable_objects: { bindings: [{ name: "STORE", class_name: "LabStore" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["LabStore"] }],
    workers_dev: workers,
    preview_urls: false,
    ...(workers ? {} : { routes: [{ pattern: address.hostname, custom_domain: true }] })
  }));
  // Remembered before it goes, so a first Publish that can't be confirmed can be tried again at the same address.
  if (before === "none") input.onFirst();
  const sent = await run(["deploy", "--config", "wrangler.jsonc"], dir, env);
  if (sent.kind === "login") throw fail(LOGIN_HELP);
  if (sent.kind === "timeout") throw await failed("The upload to Cloudflare timed out.");
  if (sent.kind !== "ok") throw await failed("Wrangler couldn't send the site; check the Cloudflare account's Worker permissions and address.");
  const fresh = new URL(address);
  fresh.searchParams.set("build", id);
  for (let attempt = 0; attempt < VERIFY_TRIES; attempt++) {
    try {
      const live = await fetchPublic(fresh.href, { timeoutMs: 4000, ...network, maxRedirects: 0, maxBytes: 10_000_000 });
      if (live.type === "text/html" && live.body.includes(versionMarker(id))) return;
    } catch {
      // The address can take a moment to start answering after an upload.
    }
    if (attempt < VERIFY_TRIES - 1 && !network?.get) await delay(5000);
  }
  throw await failed("Cloudflare received the build, but the new version didn't answer at the chosen address.");
}
