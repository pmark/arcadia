import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertDisposable, PracticeRefusal, scrubbedEnvironment } from "./guard.js";

/**
 * The relay practice run: `pnpm exec tsx tests/rehearsals/relay-practice/run.ts --source <checkout of a PR head>`.
 * See README.md. It prints readable lines, then one JSON receipt as the last line, and exits non-zero on any failed
 * step or refusal. It grants no merge or install authority.
 */
const here = import.meta.dirname;
const repository = path.resolve(here, "..", "..", "..");
const FEATURES = new Set(["handoffs", "watchdog", "expiry90"]);

export interface PracticeOptions { source: string; expect: string[]; keep: boolean; requireComplete?: boolean; root?: string; home?: string }
export interface PracticeReceipt {
  schema: "relay-practice-receipt/1";
  ok: boolean;
  /** False when any step was skipped: the run proved less than everything it can check. */
  complete: boolean;
  /** The ids of skipped steps. */
  skipped: string[];
  source: { path: string; head: string | null };
  expect: string[];
  refusal?: string;
  steps: Array<{ id: string; status: "pass" | "fail" | "skip"; detail: string }>;
  observed: Record<string, unknown>;
  authority: string;
  kept?: string;
}

const AUTHORITY = "A pass is evidence for one head only. It grants no merge, install, deployment or START authority, and proves nothing about the real tmux, the real claude or a real handoff.";

function refused(options: PracticeOptions, reason: string): PracticeReceipt {
  return { schema: "relay-practice-receipt/1", ok: false, complete: false, skipped: [], source: { path: options.source, head: null }, expect: options.expect, refusal: reason, steps: [], observed: {}, authority: AUTHORITY };
}

export function runPractice(options: PracticeOptions): PracticeReceipt {
  const unknown = options.expect.filter((feature) => !FEATURES.has(feature));
  if (unknown.length > 0) return refused(options, `Unknown --expect value(s): ${unknown.join(", ")}. Known: ${[...FEATURES].join(", ")}.`);
  const source = path.resolve(options.source);
  if (!existsSync(path.join(source, "src", "coordinator", "relay.ts"))) return refused(options, `${source} is not a checkout with src/coordinator/relay.ts.`);
  if (!existsSync(path.join(source, "node_modules"))) return refused(options, `${source} has no node_modules; run node scripts/bridge-worktree-deps.mjs in it first.`);

  const root = options.root ?? mkdtempSync(path.join(realpathSync(tmpdir()), "arcadia-relay-practice-"));
  const home = options.home ?? path.join(root, "home");
  const workspace = path.join(root, "workspace");
  const created = options.root === undefined;
  try {
    assertDisposable({ root, home, workspace }, { source });
  } catch (error) {
    if (created) rmSync(root, { recursive: true, force: true });
    if (error instanceof PracticeRefusal) return refused(options, error.message);
    throw error;
  }
  try {
    const bin = path.join(root, "bin");
    const state = path.join(root, "tmux-state");
    const tmp = path.join(root, "tmp");
    for (const directory of [home, workspace, bin, state, tmp, path.join(home, ".claude", "projects")]) mkdirSync(directory, { recursive: true });
    const node = process.execPath;
    const executable = (name: string, body: string) => { writeFileSync(path.join(bin, name), body); chmodSync(path.join(bin, name), 0o755); };
    executable("tmux", `#!/bin/sh\nexec "${node}" "${path.join(here, "fake-tmux.mjs")}" "$@"\n`);
    executable("claude", `#!/bin/sh\nexec "${node}" "${path.join(repository, "tests", "fixtures", "coordinator-relay", "fake-claude.mjs")}" "$@"\n`);
    for (const name of ["gh", "curl", "wget", "ssh"]) executable(name, `#!/bin/sh\nexec "${node}" "${path.join(here, "tripwire.mjs")}" ${name} "$@"\n`);

    const tripwireLog = path.join(root, "tripwire.jsonl");
    const environment = {
      ...scrubbedEnvironment({ home, tmpdir: tmp, bin, nodeDirectory: path.dirname(node) }),
      PRACTICE_SOURCE: source, PRACTICE_ROOT: root, PRACTICE_EXPECT: options.expect.join(","),
      FAKE_TMUX_STATE: state, FAKE_TRIPWIRE_LOG: tripwireLog, FAKE_CLAUDE_CAPTURE: path.join(root, "claude-capture.jsonl"),
      FAKE_CLAUDE_PROJECTS: path.join(home, ".claude", "projects"), FAKE_CLAUDE_MODE: "exact"
    };
    const head = spawnSync("git", ["-C", source, "rev-parse", "HEAD"], { encoding: "utf8", env: { PATH: environment.PATH, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null" } });
    // `node --import tsx`, not the tsx CLI: the CLI opens an IPC socket, which a sandboxed agent shell refuses.
    const loader = pathToFileURL(path.join(repository, "node_modules", "tsx", "dist", "loader.mjs")).href;
    const child = spawnSync(node, ["--import", loader, path.join(here, "driver.ts")], { cwd: source, env: environment, encoding: "utf8", timeout: 300_000, killSignal: "SIGKILL", detached: true, maxBuffer: 16 * 1024 * 1024 });
    if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* group already gone */ } }
    const last = (child.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";
    let parsed: { ok: boolean; steps: PracticeReceipt["steps"]; observed: Record<string, unknown> } | null;
    try { parsed = JSON.parse(last); } catch { parsed = null; }
    const driverSteps = parsed?.steps ?? [];
    const skipped = driverSteps.filter((step) => step.status === "skip").map((step) => step.id);
    const receipt: PracticeReceipt = {
      schema: "relay-practice-receipt/1",
      ok: parsed?.ok === true && child.status === 0 && !(options.requireComplete && skipped.length > 0),
      complete: parsed !== null && skipped.length === 0,
      skipped,
      source: { path: source, head: head.status === 0 ? head.stdout.trim() : null },
      expect: options.expect,
      steps: parsed?.steps ?? [{ id: "driver", status: "fail", detail: `the driver produced no receipt (exit ${child.status ?? child.signal}): ${(child.stderr ?? "").trim().split("\n").slice(-4).join(" | ").slice(0, 600)}` }],
      observed: parsed?.observed ?? {},
      authority: AUTHORITY
    };
    if (options.requireComplete && skipped.length > 0) receipt.steps.push({ id: "require-complete", status: "fail", detail: `--require-complete: skipped ${skipped.join(", ")}` });
    if (options.keep) receipt.kept = root;
    return receipt;
  } finally {
    // The root goes away on every path (a throw included) unless --keep asked to keep it.
    if (created && !options.keep) rmSync(root, { recursive: true, force: true });
  }
}

export function renderReceipt(receipt: PracticeReceipt): string[] {
  const verdict = receipt.ok ? (receipt.complete ? "PASS" : `PASS (${receipt.skipped.length} skipped: ${receipt.skipped.join(", ")})`) : "FAIL";
  const out = [`relay practice run: ${verdict} (source ${receipt.source.path}, head ${receipt.source.head ?? "unknown"})`];
  if (receipt.refusal) out.push(`  REFUSED: ${receipt.refusal}`);
  for (const step of receipt.steps) out.push(`  ${step.status.toUpperCase().padEnd(4)} ${step.id}: ${step.detail}`);
  out.push(`  ${receipt.authority}`);
  return out;
}

function parseArguments(argv: string[]): PracticeOptions | string {
  const options: PracticeOptions = { source: "", expect: [], keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--source") options.source = argv[++index] ?? "";
    else if (argument === "--expect") options.expect = (argv[++index] ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
    else if (argument === "--keep") options.keep = true;
    else if (argument === "--root") options.root = argv[++index];
    else if (argument === "--home") options.home = argv[++index];
    else if (argument === "--require-complete") options.requireComplete = true;
    else return `Unknown argument ${argument}. Usage: run.ts --source <checkout> [--expect handoffs,watchdog,expiry90] [--require-complete] [--keep]`;
  }
  return options.source ? options : "Usage: run.ts --source <checkout> [--expect handoffs,watchdog,expiry90] [--require-complete] [--keep]";
}

function isMain(): boolean {
  try { return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isMain()) {
  const parsed = parseArguments(process.argv.slice(2));
  if (typeof parsed === "string") { process.stderr.write(`${parsed}\n`); process.exit(2); }
  const receipt = runPractice(parsed);
  process.stdout.write(`${renderReceipt(receipt).join("\n")}\n${JSON.stringify(receipt)}\n`);
  process.exit(receipt.ok ? 0 : 1);
}
