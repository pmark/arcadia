/**
 * Starts a project's development service from a phone tap
 * (docs/design/library/where-it-runs.md §4.6; src/contract/devServices.ts).
 *
 * The launchers are the operator's explicit configuration on this host:
 * ~/.config/arcadia/dev-services.json (or ARCADIA_DEV_SERVICES_FILE), outside
 * every repo and workspace, so no worker, detection or project setting can add
 * one. A file others can write is refused. Its shape:
 *
 *   { "projects": { "ppn": { "design-system": {
 *       "start": ["scripts/services.sh", "run-service", "design-system"],
 *       "cwd": ".", "port": 4324, "readyPath": "/",
 *       "url": "https://<mac>.<tailnet>.ts.net:4324/",
 *       "owner": "apps/design-system-preview", "dependsOn": [], "readyTimeoutSeconds": 60 } } } }
 *
 * - `start` is an argv run without a shell in <repo>/<cwd>, detached, its
 *   output kept in a log file; it gets PATH, HOME and a few basics, plus `env`,
 *   never the app's own keys.
 * - Ready means http://127.0.0.1:<port><readyPath> answers 2xx or 3xx within
 *   the bound. With `owner`, the loopback listener's working folder must also be
 *   <repo>/<owner>: another checkout holding the port is "occupied", never opened.
 * - A service that is already ready opens as it is: nothing is relaunched.
 * - Taps while one start is under way share it. A failure is kept until the
 *   next tap, which tries again; a start that times out is stopped first.
 * - `dependsOn` names other services of the same project in this file; each
 *   is started (or reused) and ready before the service itself starts.
 */
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { DevLauncherInfo, DevServiceState } from "../src/contract/devServices.ts";
import { OperatorError } from "../src/contract/operator.ts";
import { placeUrl } from "../src/contract/places.ts";

export const DEV_SERVICES_ENV = "ARCADIA_DEV_SERVICES_FILE";
export const READY_TIMEOUT_DEFAULT_S = 60;
export const READY_TIMEOUT_MAX_S = 600;
/** How long a tap waits for a quick answer (an already running service) before it says Starting. */
export const QUICK_ANSWER_MS = 1_500;

export function devServicesFile(env: NodeJS.ProcessEnv = process.env): string {
  return env[DEV_SERVICES_ENV]?.trim() || join(homedir(), ".config", "arcadia", "dev-services.json");
}

export interface DevLauncher {
  service: string;
  start: string[];
  cwd: string;
  port: number;
  readyPath: string;
  url: string;
  owner: string | null;
  dependsOn: string[];
  readyTimeoutSeconds: number;
  env: Record<string, string>;
}

const SERVICE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const FOLDER = /^(\.|[A-Za-z0-9_][A-Za-z0-9._/-]{0,199})$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

const folder = (value: unknown, what: string): string => {
  const text = value === undefined || value === null || value === "" ? "." : value;
  if (typeof text !== "string" || !FOLDER.test(text) || text.split("/").includes("..")) throw new Error(`${what} is a folder relative to the project's folder, like "apps/web".`);
  return text.replace(/\/+$/, "") || ".";
};

/** One project's launchers from the file's JSON, checked. Throws a sentence naming what is wrong. */
export function checkLaunchers(value: unknown): DevLauncher[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A project's entry maps service names to launchers.");
  const out = Object.entries(value as Record<string, unknown>).map(([service, raw]): DevLauncher => {
    const at = (message: string) => new Error(`${service}: ${message}`);
    if (!SERVICE.test(service)) throw at("a service name is 1 to 40 letters, digits, spaces, dots, dashes or underscores.");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw at("a launcher is an object with start, port and url.");
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r.start) || r.start.length === 0 || r.start.length > 20 || !r.start.every((a) => typeof a === "string" && a.length > 0 && a.length <= 200 && !a.includes("\0")))
      throw at('start is a list of words, like ["pnpm", "--filter", "web", "dev"]; it runs without a shell.');
    if (typeof r.port !== "number" || !Number.isInteger(r.port) || r.port < 1 || r.port > 65_535) throw at("port is a whole number from 1 to 65535.");
    let url: string;
    try {
      url = placeUrl(r.url);
    } catch (error) {
      throw at(`url: ${(error as Error).message}`);
    }
    const readyPath = r.readyPath === undefined ? "/" : r.readyPath;
    if (typeof readyPath !== "string" || !/^\/[^\s]{0,199}$/.test(readyPath)) throw at('readyPath is a path on the service, starting with "/".');
    const timeout = r.readyTimeoutSeconds === undefined ? READY_TIMEOUT_DEFAULT_S : r.readyTimeoutSeconds;
    if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1 || timeout > READY_TIMEOUT_MAX_S) throw at(`readyTimeoutSeconds is a whole number from 1 to ${READY_TIMEOUT_MAX_S}.`);
    const dependsOn = r.dependsOn === undefined ? [] : r.dependsOn;
    if (!Array.isArray(dependsOn) || !dependsOn.every((d) => typeof d === "string" && SERVICE.test(d))) throw at("dependsOn is a list of this project's service names.");
    const env = r.env === undefined ? {} : r.env;
    if (!env || typeof env !== "object" || Array.isArray(env) || !Object.entries(env).every(([k, v]) => ENV_NAME.test(k) && typeof v === "string" && v.length <= 500))
      throw at("env maps UPPER_CASE names to text.");
    let cwd: string;
    let owner: string | null;
    try {
      cwd = folder(r.cwd, "cwd");
      owner = r.owner === undefined || r.owner === null ? null : folder(r.owner, "owner");
    } catch (error) {
      throw at((error as Error).message);
    }
    return { service, start: r.start as string[], cwd, port: r.port, readyPath, url, owner, dependsOn: dependsOn as string[], readyTimeoutSeconds: timeout, env: env as Record<string, string> };
  });
  const names = new Map(out.map((l) => [l.service.toLowerCase(), l]));
  for (const launcher of out) for (const dep of launcher.dependsOn) if (!names.has(dep.toLowerCase())) throw new Error(`${launcher.service}: it depends on ${dep}, which has no launcher in this project.`);
  // A service can't need itself, however far down.
  const visit = (l: DevLauncher, path: string[]) => {
    if (path.includes(l.service.toLowerCase())) throw new Error(`${path[0]}: its dependencies loop back to ${l.service}.`);
    for (const dep of l.dependsOn) visit(names.get(dep.toLowerCase())!, [...path, l.service.toLowerCase()]);
  };
  for (const l of out) visit(l, []);
  return out;
}

/** The file's launchers for one project, or the reason none can be used. Read fresh on every call, so an edit applies at once. */
export function readLaunchers(file: string, slug: string): { launchers: DevLauncher[] } | { problem: string } {
  let text: string;
  try {
    const st = statSync(file);
    if (st.mode & 0o022) return { problem: `${file} can be changed by other users; make it yours only (chmod 600).` };
    if (st.size > 256 * 1024) return { problem: `${file} is too large.` };
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { launchers: [] };
    return { problem: `${file} can't be read.` };
  }
  try {
    const json = JSON.parse(text) as { projects?: Record<string, unknown> };
    const entry = json?.projects && Object.prototype.hasOwnProperty.call(json.projects, slug) ? json.projects[slug] : undefined;
    return { launchers: entry === undefined ? [] : checkLaunchers(entry) };
  } catch (error) {
    return { problem: `${file} can't be used: ${(error as Error).message}` };
  }
}

/** The HTTP status a loopback address answers, or null when nothing does. */
export type Probe = (url: string) => Promise<number | null>;
/** The working folders of the processes listening on a loopback port: [] when none, null when that can't be told. */
export type ListenerFolders = (port: number) => Promise<string[] | null>;
export type Spawner = (argv: string[], opts: { cwd: string; env: Record<string, string>; log: string }) => ChildProcess;

export const httpProbe: Probe = async (url) => {
  try {
    const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(3_000) });
    void res.body?.cancel().catch(() => undefined);
    return res.status;
  } catch {
    return null;
  }
};

const run = (file: string, args: string[]) =>
  new Promise<{ ok: boolean; out: string }>((done) => {
    execFile(file, args, { timeout: 5_000, encoding: "utf8" }, (error, stdout) => done({ ok: !error || (error as { code?: unknown }).code === 1, out: stdout ?? "" }));
  });

/**
 * lsof's answer: each process listening on the port on a loopback address (a
 * Tailscale Serve listener on the Tailnet address isn't one), and its cwd.
 */
export const lsofListenerFolders: ListenerFolders = async (port) => {
  const listening = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"]);
  if (!listening.ok) return null;
  const pids = new Set<string>();
  let pid = "";
  for (const line of listening.out.split("\n")) {
    if (line.startsWith("p")) pid = line.slice(1);
    else if (line.startsWith("n") && /^(127\.\d+\.\d+\.\d+|\[::1\]|\*|localhost):\d+$/.test(line.slice(1))) pids.add(pid);
  }
  const folders: string[] = [];
  for (const p of pids) {
    const cwd = await run("lsof", ["-a", "-p", p, "-d", "cwd", "-Fn"]);
    const name = cwd.out.split("\n").find((l) => l.startsWith("n"));
    if (!cwd.ok || !name) return null;
    folders.push(name.slice(1));
  }
  return folders;
};

/** The environment a dev service gets: the basics, never the app's keys. */
const BASIC_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TERM"];

export const detachedSpawn: Spawner = (argv, opts) => {
  const fd = openSync(opts.log, "a");
  try {
    const child = spawn(argv[0], argv.slice(1), { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["ignore", fd, fd] });
    child.unref();
    return child;
  } finally {
    closeSync(fd);
  }
};

export interface DevServicesOptions {
  file: string;
  /** The project's folder, or null when there is no such project. */
  repoOf: (slug: string) => string | null;
  /** Where each start's output is kept. */
  logDir: string;
  probe?: Probe;
  listeners?: ListenerFolders;
  spawn?: Spawner;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Readiness is asked this often while a service starts. */
  pollMs?: number;
  quickMs?: number;
}

export interface DevServices {
  /** The project's configured services, for the app to offer Start on; [] when none or the file can't be used. */
  list(slug: string): DevLauncherInfo[];
  /** The operator's tap: start the service (and what it depends on) or reuse it. Answers quickly; follow with status. */
  open(slug: string, service: string): Promise<DevServiceState>;
  /** Where a start stands. Never starts anything. */
  status(slug: string, service: string): DevServiceState;
}

interface Startup {
  state: DevServiceState;
  done: Promise<DevServiceState>;
}

export function createDevServices(opts: DevServicesOptions): DevServices {
  const probe = opts.probe ?? httpProbe;
  const listeners = opts.listeners ?? lsofListenerFolders;
  const spawner = opts.spawn ?? detachedSpawn;
  const env = opts.env ?? process.env;
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = opts.pollMs ?? 500;
  const quickMs = opts.quickMs ?? QUICK_ANSWER_MS;
  const startups = new Map<string, Startup>();
  const keyOf = (slug: string, service: string) => `${slug}\u0000${service.toLowerCase()}`;

  const launchersOf = (slug: string): DevLauncher[] => {
    const read = readLaunchers(opts.file, slug);
    if ("problem" in read) throw new OperatorError("conflict", read.problem);
    return read.launchers;
  };
  const find = (slug: string, service: string): { launcher: DevLauncher; all: DevLauncher[]; repo: string } => {
    const repo = opts.repoOf(slug);
    if (!repo) throw new OperatorError("not_found", `No project ${slug}.`);
    const all = launchersOf(slug);
    const launcher = all.find((l) => l.service.toLowerCase() === service.toLowerCase());
    if (!launcher) throw new OperatorError("not_found", `Starting ${service} from here isn't set up. Add a launcher for it under "${slug}" in ${opts.file} on the Mac.`);
    return { launcher, all, repo };
  };

  type Seen = { kind: "running" } | { kind: "booting" } | { kind: "stopped" } | { kind: "occupied"; by: string } | { kind: "unknown" };
  const inspect = async (launcher: DevLauncher, repo: string): Promise<Seen> => {
    const [status, folders] = await Promise.all([probe(`http://127.0.0.1:${launcher.port}${launcher.readyPath}`), launcher.owner ? listeners(launcher.port) : Promise.resolve(null)]);
    const ready = status !== null && status >= 200 && status < 400;
    if (!launcher.owner) return ready ? { kind: "running" } : { kind: "stopped" };
    if (folders === null) return { kind: "unknown" };
    if (folders.length === 0) return { kind: "stopped" };
    const expected = canonical(resolve(repo, launcher.owner));
    const foreign = folders.find((f) => !within(canonical(f), expected));
    if (foreign) return { kind: "occupied", by: foreign };
    return ready ? { kind: "running" } : { kind: "booting" };
  };

  const ensure = (slug: string, service: string, chain: string[] = []): Startup => {
    const key = keyOf(slug, service);
    const live = startups.get(key);
    // Taps while a start is under way share it; a finished one (ready or failed) is checked again.
    if (live && live.state.state === "starting") return live;
    const { launcher, all, repo } = find(slug, service);
    const since = now().toISOString();
    const startup: Startup = { state: { service: launcher.service, state: "starting", url: launcher.url, since }, done: Promise.resolve(null as never) };
    startups.set(key, startup);
    const settle = (state: DevServiceState) => {
      startup.state = state;
      return state;
    };
    const failed = (message: string, retry = true) => settle({ service: launcher.service, state: "failed", url: launcher.url, since: now().toISOString(), message, retry });
    startup.done = (async (): Promise<DevServiceState> => {
      for (const dep of launcher.dependsOn) {
        const needed = all.find((l) => l.service.toLowerCase() === dep.toLowerCase())!;
        if (chain.includes(needed.service.toLowerCase())) return failed(`${launcher.service}'s dependencies loop back to ${needed.service}.`, false);
        const result = await ensure(slug, needed.service, [...chain, launcher.service.toLowerCase()]).done;
        if (result.state !== "ready") return failed(`${launcher.service} needs ${needed.service}, which didn't start: ${result.state === "failed" ? result.message : "not ready"}`);
      }
      const first = await inspect(launcher, repo);
      if (first.kind === "running") return settle({ service: launcher.service, state: "ready", url: launcher.url, since: now().toISOString(), relaunched: false });
      if (first.kind === "occupied") return failed(occupied(launcher, first.by));
      if (first.kind === "unknown") return failed(`Can't tell what is serving port ${launcher.port}: the Mac couldn't list its listeners.`);
      let child: ChildProcess | null = null;
      const ended: { why: string | null } = { why: null };
      if (first.kind === "stopped") {
        const cwd = resolve(repo, launcher.cwd);
        mkdirSync(opts.logDir, { recursive: true });
        const log = join(opts.logDir, `${safeName(slug)}.${safeName(launcher.service)}.log`);
        try {
          child = spawner(launcher.start, { cwd, env: { ...basicEnv(env), ...launcher.env }, log });
        } catch (error) {
          return failed(`${launcher.service} couldn't start: ${(error as Error).message}`);
        }
        child.once("error", (error) => (ended.why = `couldn't start: ${error.message}`));
        child.once("exit", (code, signal) => (ended.why = signal ? `stopped by ${signal}` : `exited with code ${code}`));
      }
      // Bounded by readiness checks, not the clock, so the bound holds however long each check takes to answer.
      const checks = Math.max(1, Math.ceil((launcher.readyTimeoutSeconds * 1_000) / pollMs));
      for (let i = 0; i < checks; i += 1) {
        await sleep(pollMs);
        const seen = await inspect(launcher, repo);
        if (seen.kind === "running") return settle({ service: launcher.service, state: "ready", url: launcher.url, since: now().toISOString(), relaunched: child !== null });
        if (seen.kind === "occupied") {
          stop(child);
          return failed(occupied(launcher, seen.by));
        }
        if (ended.why) return failed(`${launcher.service} ${ended.why} before it was ready. Its output is in ${opts.logDir}.`);
      }
      stop(child);
      return failed(`${launcher.service} didn't answer on port ${launcher.port} within ${launcher.readyTimeoutSeconds} s${child ? ", so it was stopped" : ""}.`);
    })().catch((error: unknown) => failed(`${launcher.service} couldn't start: ${error instanceof Error ? error.message : String(error)}`));
    return startup;
  };

  return {
    list(slug) {
      const read = readLaunchers(opts.file, slug);
      if ("problem" in read || !opts.repoOf(slug)) return [];
      return read.launchers.map((l) => ({ service: l.service, url: l.url, port: l.port }));
    },
    async open(slug, service) {
      const startup = ensure(slug, service);
      await Promise.race([startup.done, sleep(quickMs)]);
      return startup.state;
    },
    status(slug, service) {
      const live = startups.get(keyOf(slug, service));
      if (live) return live.state;
      const { launcher } = find(slug, service);
      return { service: launcher.service, state: "idle", url: launcher.url };
    }
  };
}

const occupied = (launcher: DevLauncher, by: string) =>
  `Port ${launcher.port} is held by another checkout (${by}), so ${launcher.service} wasn't opened. Stop that process, then try again.`;

const safeName = (text: string) => text.replace(/[^A-Za-z0-9._-]+/g, "-");

function basicEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of BASIC_ENV) if (typeof env[name] === "string") out[name] = env[name]!;
  return out;
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function within(path: string, folder: string): boolean {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Stops a start that won't be used: its whole process group, since it was started detached. */
function stop(child: ChildProcess | null): void {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // Already gone.
    }
  }
}
