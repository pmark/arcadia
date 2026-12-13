/**
 * Arcadia Local: the one owner of the local LiteLLM proxy (Issue #2376).
 * `arcadia local` and the Operator app (through LoopApi) call this; neither
 * edits LiteLLM's YAML or runs launchctl itself, and the operator never does.
 *
 * Budget. A positive budget is LiteLLM's own global cap (litellm_settings
 * max_budget + budget_duration). A budget of 0 is NOT written as
 * `max_budget: 0`: LiteLLM only checks the cap when max_budget > 0, so 0 would
 * mean "no budget at all". Instead every paid model (one whose api_base is not
 * this machine) is moved out of model_list into a parked file beside the
 * config, and max_budget is removed. The proxy then serves only free local
 * routes; a request for a paid model fails as an unknown model.
 *
 * Every YAML edit and every health check is done by scripts/harden-litellm.sh
 * and its helper scripts/lib/harden_litellm_edit.py, so the checks live in one
 * place. Provider keys live only in the macOS keychain; the config refers to
 * them as os.environ/<VAR> and the launcher that harden-litellm.sh installs
 * reads the keychain into the container's environment.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type LocalAction = "start" | "stop" | "restart";

export interface LocalPaths {
  config: string;
  /** Where paid models wait while the budget is 0. LiteLLM never reads it. */
  parked: string;
  compose?: string;
  plist: string;
  label: string;
  envVar: string;
  keychainService: string;
  keychainAccount: string;
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface LocalDeps {
  /** Runs a program; never through a shell. `input` goes to its stdin. `interactive` lets it use the terminal. */
  run(command: string, args: string[], options?: { input?: string; interactive?: boolean; env?: NodeJS.ProcessEnv }): RunResult;
  sleep(ms: number): void;
  now(): Date;
  uid(): number;
}

export interface LocalModel {
  name: string;
  paid: boolean;
}

export interface LocalBudget {
  /** 0 means no paid spend: paid models are parked. null: no cap is set and paid models are served (unsafe). */
  usd: number | null;
  duration: string | null;
  served: LocalModel[];
  parked: string[];
  summary: string;
}

export interface LocalCheck {
  ok: boolean;
  text: string;
}

export interface LocalStatus {
  config: string;
  loaded: boolean;
  budget: LocalBudget;
  checks: LocalCheck[];
  healthy: boolean;
}

export interface LocalChange {
  changes: string[];
  wrote: string[];
  backups: string[];
  /** True when the running proxy still has the old settings until it restarts. */
  restartNeeded: boolean;
}

const LOCAL_DEFAULT_DIR = path.join("Dev", "MR", "Arcadia", "litellm-database");

/** The operator's real installation, the same defaults scripts/harden-litellm.sh uses. */
/** Paths come from the given environment (LITELLM_DIR, HOME) so a caller's env, not the process's, decides them. */
export function defaultLocalPaths(env: NodeJS.ProcessEnv = process.env, home = env.HOME?.trim() || homedir()): LocalPaths {
  const dir = env.LITELLM_DIR?.trim() || path.join(home, LOCAL_DEFAULT_DIR);
  const config = path.join(dir, "litellm_config.docker.yaml");
  return {
    config,
    parked: parkedPathFor(config),
    plist: path.join(home, "Library", "LaunchAgents", "com.litellm.proxy.plist"),
    label: "com.litellm.proxy",
    envVar: "OPENAI_API_KEY",
    keychainService: "arcadia-litellm-openai",
    keychainAccount: "litellm-proxy"
  };
}

export function parkedPathFor(config: string): string {
  return path.join(path.dirname(config), "arcadia-local-parked-models.yaml");
}

export const realLocalDeps: LocalDeps = {
  run(command, args, options = {}) {
    const result = spawnSync(command, args, {
      encoding: "utf8",
      input: options.interactive ? undefined : options.input,
      stdio: options.interactive ? "inherit" : "pipe",
      env: options.env ?? process.env
    });
    return { status: result.status, stdout: result.stdout ?? "", stderr: result.error ? String(result.error.message) : (result.stderr ?? "") };
  },
  sleep(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  },
  now: () => new Date(),
  uid: () => process.getuid?.() ?? 501
};

function scriptsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, "..", "..", "scripts"), path.join(here, "..", "..", "..", "scripts")]) {
    if (existsSync(path.join(candidate, "harden-litellm.sh"))) return candidate;
  }
  throw new Error("scripts/harden-litellm.sh was not found beside this Arcadia install");
}

const DURATION = /^[0-9]+(s|m|h|d|mo)$/;
const KEY_SHAPE = /^[A-Za-z0-9_-]{8,}$/;

export class ArcadiaLocal {
  private readonly scripts = scriptsDir();

  constructor(readonly paths: LocalPaths, private readonly deps: LocalDeps = realLocalDeps) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env, deps: LocalDeps = realLocalDeps): ArcadiaLocal {
    return new ArcadiaLocal(defaultLocalPaths(env), deps);
  }

  // ---- reading ----

  budget(): LocalBudget {
    const raw = this.edit(["budget-read", this.paths.config, "--parked", this.paths.parked]);
    const read = JSON.parse(raw.stdout) as { maxBudget: string | null; budgetDuration: string | null; models: LocalModel[]; parked: string[] };
    const paidServed = read.models.filter((m) => m.paid);
    const cap = read.maxBudget === null ? null : Number(read.maxBudget);
    let usd: number | null;
    let summary: string;
    if (paidServed.length === 0) {
      usd = 0;
      summary = read.parked.length
        ? `0: no paid spend (${read.parked.length} paid model${read.parked.length === 1 ? "" : "s"} parked, ${read.models.length} local served)`
        : `0: no paid spend (only local models are configured)`;
    } else if (cap !== null && Number.isFinite(cap) && cap > 0) {
      usd = cap;
      summary = `$${cap} per ${read.budgetDuration ?? "lifetime"} across ${paidServed.length} paid model${paidServed.length === 1 ? "" : "s"}`;
    } else {
      usd = null;
      summary = `NO CAP: ${paidServed.length} paid model${paidServed.length === 1 ? "" : "s"} served with no max_budget. Set one: arcadia local budget <USD>`;
    }
    return { usd, duration: usd ? read.budgetDuration : null, served: read.models, parked: read.parked, summary };
  }

  status(): LocalStatus {
    const loaded = this.loaded();
    const budget = this.budget();
    const args = ["--check", "--config", this.paths.config, "--plist", this.paths.plist, "--env-var", this.paths.envVar, "--keychain-service", this.paths.keychainService];
    if (this.paths.compose) args.push("--compose", this.paths.compose);
    else args.push("--litellm-dir", path.dirname(this.paths.config));
    if (budget.usd && budget.usd > 0) args.push("--budget-usd", String(budget.usd));
    const result = this.deps.run("bash", [path.join(this.scripts, "harden-litellm.sh"), ...args]);
    const checks: LocalCheck[] = [];
    for (const line of `${result.stdout}\n${result.stderr}`.split("\n")) {
      if (line.startsWith("verify ok: ")) checks.push({ ok: true, text: line.slice("verify ok: ".length) });
      else if (line.startsWith("VERIFY FAIL: ")) checks.push({ ok: false, text: line.slice("VERIFY FAIL: ".length) });
      else if (line.startsWith("error: ")) checks.push({ ok: false, text: line.slice("error: ".length) });
    }
    if (budget.usd === null) checks.push({ ok: false, text: budget.summary });
    const healthy = loaded && result.status === 0 && checks.every((c) => c.ok);
    return { config: this.paths.config, loaded, budget, checks, healthy };
  }

  // ---- changing ----

  /** Sets the budget. 0 parks every paid model and never writes max_budget. */
  setBudget(usd: number, duration = "30d"): LocalChange {
    if (!Number.isFinite(usd) || usd < 0) throw new Error(`budget must be 0 or a positive number of US dollars, got ${usd}`);
    if (!DURATION.test(duration)) throw new Error(`budget window must look like 30d, 24h or 1mo, got ${duration}`);
    this.refuseLiteralKey();
    const stage = mkdtempSync(path.join(tmpdir(), "arcadia-local-"));
    try {
      const changes: string[] = [];
      const staged = path.join(stage, "config");
      if (usd === 0) {
        const parkedOut = path.join(stage, "parked");
        changes.push(...this.changeLines(this.edit(["paid-off", this.paths.config, staged, "--parked", this.paths.parked, "--parked-out", parkedOut])));
        return this.commit([[this.paths.config, staged], [this.paths.parked, parkedOut]], changes);
      }
      const restored = path.join(stage, "restored");
      changes.push(...this.changeLines(this.edit(["paid-on", this.paths.config, restored, "--parked", this.paths.parked])));
      changes.push(...this.changeLines(this.edit(["config-edit", restored, staged, "--env-var", this.paths.envVar, "--budget", String(usd), "--duration", duration])));
      const result = this.commit([[this.paths.config, staged]], changes);
      if (existsSync(this.paths.parked)) {
        rmSync(this.paths.parked);
        result.wrote.push(`${this.paths.parked} (removed: its models are served again)`);
      }
      return result;
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }

  /**
   * Stores a provider key in the keychain, then replaces any literal key in the config with
   * os.environ/<VAR>. With no `key`, `security` prompts on the terminal so the key never passes
   * through Arcadia. A given key travels on `security -i`'s stdin, never on a command line.
   */
  setKey(key?: string): LocalChange {
    const { keychainService: s, keychainAccount: a } = this.paths;
    if (key === undefined) {
      const prompt = this.deps.run("security", ["add-generic-password", "-U", "-s", s, "-a", a, "-w"], { interactive: true });
      if (prompt.status !== 0) throw new Error("the keychain did not store the key; nothing else was changed");
    } else {
      const value = key.trim();
      if (!KEY_SHAPE.test(value)) throw new Error("the key has unexpected characters or is too short; nothing was stored");
      this.deps.run("security", ["-i"], { input: `add-generic-password -U -s "${s}" -a "${a}" -w "${value}"\nquit\n` });
    }
    if (!this.keychainHas()) throw new Error(`keychain item ${s}/${a} is still missing; nothing else was changed`);
    const stage = mkdtempSync(path.join(tmpdir(), "arcadia-local-"));
    try {
      const staged = path.join(stage, "config");
      const changes = [`keychain: stored ${s}/${a} (value not shown)`, ...this.changeLines(this.edit(["config-edit", this.paths.config, staged, "--env-var", this.paths.envVar]))];
      const result = this.commit([[this.paths.config, staged]], changes);
      result.restartNeeded = true;
      return result;
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }

  /** Starts, stops or restarts the proxy's launchd job. Restart is how a config or key change takes effect. */
  control(action: LocalAction): { action: LocalAction; did: string[]; loaded: boolean } {
    const did: string[] = [];
    const domain = `gui/${this.deps.uid()}`;
    if (action === "stop" || action === "restart") {
      if (this.loaded()) {
        this.deps.run("launchctl", ["bootout", `${domain}/${this.paths.label}`]);
        for (let i = 0; i < 10 && this.loaded(); i += 1) this.deps.sleep(1000);
        did.push(`stopped ${this.paths.label}`);
      } else {
        did.push(`${this.paths.label} was not running`);
      }
    }
    if (action === "start" || action === "restart") {
      if (this.loaded()) {
        did.push(`${this.paths.label} is already running`);
      } else {
        if (!existsSync(this.paths.plist)) throw new Error(`no launchd job at ${this.paths.plist}; run scripts/harden-litellm.sh --apply once to set it up`);
        const boot = this.deps.run("launchctl", ["bootstrap", domain, this.paths.plist]);
        if (boot.status !== 0) throw new Error(`launchctl bootstrap failed: ${boot.stderr.trim() || `exit ${boot.status}`}`);
        did.push(`started ${this.paths.label}`);
      }
    }
    return { action, did, loaded: this.loaded() };
  }

  // ---- internals ----

  private loaded(): boolean {
    return this.deps.run("launchctl", ["print", `gui/${this.deps.uid()}/${this.paths.label}`]).status === 0;
  }

  private keychainHas(): boolean {
    return this.deps.run("security", ["find-generic-password", "-s", this.paths.keychainService, "-a", this.paths.keychainAccount]).status === 0;
  }

  private edit(args: string[]): RunResult {
    if (!existsSync(this.paths.config)) throw new Error(`no LiteLLM config at ${this.paths.config} (set LITELLM_DIR or pass --config)`);
    const result = this.deps.run("python3", ["-I", path.join(this.scripts, "lib", "harden_litellm_edit.py"), ...args]);
    if (result.status !== 0) throw new Error((result.stderr.trim() || `config helper exited ${result.status}`).replace(/^refused: /gm, ""));
    return result;
  }

  /** A budget change never runs while a provider key is still written in the config: it belongs in the keychain. */
  private refuseLiteralKey(): void {
    if (!existsSync(this.paths.config)) throw new Error(`no LiteLLM config at ${this.paths.config} (set LITELLM_DIR or pass --config)`);
    const found = this.deps.run("python3", ["-I", path.join(this.scripts, "lib", "harden_litellm_edit.py"), "config-key", this.paths.config]);
    if (found.status === 1) return;
    if (found.status === 0) throw new Error("a provider key is still written in the LiteLLM config; move it to the keychain first: arcadia local key set");
    throw new Error((found.stderr.trim() || `config helper exited ${found.status}`).replace(/^refused: /gm, ""));
  }

  private changeLines(result: RunResult): string[] {
    return result.stdout.split("\n").filter((l) => l.startsWith("change: ")).map((l) => l.slice("change: ".length));
  }

  /** Backs up and writes each staged file whose bytes differ from the real one. */
  private commit(pairs: [real: string, staged: string][], changes: string[]): LocalChange {
    const stamp = pacificStamp(this.deps.now());
    const wrote: string[] = [];
    const backups: string[] = [];
    for (const [real, staged] of pairs) {
      if (!existsSync(staged)) continue;
      const next = readFileSync(staged);
      if (existsSync(real) && readFileSync(real).equals(next)) continue;
      if (existsSync(real)) {
        const backup = `${real}.bak.${stamp}`;
        copyFileSync(real, backup);
        chmodSync(backup, 0o600);
        backups.push(backup);
      }
      writeFileSync(real, next, { mode: 0o600 });
      wrote.push(real);
    }
    return { changes, wrote, backups, restartNeeded: wrote.includes(this.paths.config) };
  }
}

function pacificStamp(date: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}`;
}

/** Plain lines for the terminal and the Operator app. */
export function describeLocalStatus(status: LocalStatus): string[] {
  const lines = [
    `LiteLLM proxy: ${status.loaded ? "running (launchd job loaded)" : "stopped"}${status.healthy ? ", healthy" : ""}`,
    `Budget: ${status.budget.summary}`,
    `Models served: ${status.budget.served.map((m) => `${m.name}${m.paid ? " (paid)" : ""}`).join(", ") || "none"}`
  ];
  if (status.budget.parked.length) lines.push(`Parked (not served): ${status.budget.parked.join(", ")}`);
  lines.push("Checks:");
  for (const check of status.checks) lines.push(`  ${check.ok ? "ok  " : "FAIL"} ${check.text}`);
  return lines;
}

export function describeLocalChange(change: LocalChange): string[] {
  const lines = change.changes.length ? change.changes.map((c) => `- ${c}`) : ["No changes needed; the config already matches."];
  for (const b of change.backups) lines.push(`backup: ${b}`);
  for (const w of change.wrote) lines.push(`wrote: ${w}`);
  if (change.restartNeeded) lines.push("The running proxy keeps the old settings until it restarts: arcadia local restart");
  return lines;
}
