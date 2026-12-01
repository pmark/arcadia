import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertDisposable, PracticeRefusal, scrubbedEnvironment } from "./guard.js";
import { renderReceipt, runPractice } from "./run.js";

/**
 * The relay practice run's own tests, against main's code. The PR-specific checks (the handoffs path, the watchdog, the
 * 90-day expiry) need an unmerged head; those steps appear in the receipt as `skip` here, and the tests that need them
 * skip with the reason. See README.md.
 */
const repository = path.resolve(import.meta.dirname, "..", "..", "..");
const fakeTmux = path.join(import.meta.dirname, "fake-tmux.mjs");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const scratch = (): string => { const root = realpathSync(mkdtempSync(path.join(tmpdir(), "relay-practice-test-"))); roots.push(root); return root; };
const stepOf = (receipt: ReturnType<typeof runPractice>, id: string) => receipt.steps.find((step) => step.id === id);
const hasWatchdog = existsSync(path.join(repository, "src", "coordinator", "acceptanceWatchdog.ts"));
const hasHandoffs = (() => { try { return /handoffs/.test(readFileSync(path.join(repository, "src", "coordinator", "relay.ts"), "utf8").split("export function renderResumePrompt")[1]?.split("export function claudeProjectSlug")[0] ?? ""); } catch { return false; } })();

describe("the practice run on main's code", () => {
  it("passes every step main can prove, never touches the real HOME, and leaves nothing behind", () => {
    const receipt = runPractice({ source: repository, expect: [], keep: false });
    expect(receipt.refusal).toBeUndefined();
    expect(receipt.ok).toBe(true);
    for (const id of ["preflight", "launch", "accept-timeline", "stalled-launch", "containment"]) expect(stepOf(receipt, id)?.status, id).toBe("pass");
    expect(receipt.authority).toMatch(/grants no merge, install/);
    expect(receipt.source.head).toMatch(/^[0-9a-f]{40}$/);
    // The preflight step proves HOME was inside the disposable root, and the root is removed when the run ends.
    expect(stepOf(receipt, "preflight")?.detail).toContain("HOME is inside the disposable root");
    expect(receipt.kept).toBeUndefined();
  }, 240_000);

  it("reports skipped steps in the receipt: ok stays true, complete is false, and --require-complete fails the run", () => {
    const receipt = runPractice({ source: repository, expect: [], keep: false });
    expect(receipt.ok).toBe(true);
    if (receipt.skipped.length === 0) return; // every change is merged: nothing is skipped any more
    expect(receipt.complete).toBe(false);
    expect(renderReceipt(receipt)[0]).toMatch(/^relay practice run: PASS \(\d+ skipped: /);
    const strict = runPractice({ source: repository, expect: [], keep: false, requireComplete: true });
    expect(strict.ok).toBe(false);
    expect(strict.steps.at(-1)).toMatchObject({ id: "require-complete", status: "fail" });
  }, 480_000);

  // Holds only while main lacks the handoffs change; it is skipped, not flipped, once #3239 merges.
  it.skipIf(hasHandoffs)("exits non-zero and reports a failed step when an expected feature is missing from the source", () => {
    const receipt = runPractice({ source: repository, expect: ["handoffs"], keep: false });
    expect(receipt.ok).toBe(false);
    expect(receipt.steps.some((step) => step.status === "fail")).toBe(true);
  }, 240_000);

  it("refuses an unknown --expect value and a source that is not a checkout", () => {
    expect(runPractice({ source: repository, expect: ["nope"], keep: false }).refusal).toMatch(/Unknown --expect/);
    expect(runPractice({ source: scratch(), expect: [], keep: false }).refusal).toMatch(/not a checkout/);
  });

  it.skipIf(!hasWatchdog)("runs the watchdog's unaccepted and permission-dialog scenarios when the source has the watchdog (needs #3240's head)", () => {
    const receipt = runPractice({ source: repository, expect: ["watchdog"], keep: false });
    expect(stepOf(receipt, "watchdog-unaccepted")?.status).toBe("pass");
    expect(stepOf(receipt, "watchdog-dialog")?.status).toBe("pass");
  }, 240_000);

  it.skipIf(hasWatchdog)("reports the watchdog steps as skipped, with the reason, when the source lacks the watchdog (main today)", () => {
    const receipt = runPractice({ source: repository, expect: [], keep: false });
    expect(stepOf(receipt, "watchdog-unaccepted")).toMatchObject({ status: "skip", detail: expect.stringContaining("acceptanceWatchdog") });
    expect(stepOf(receipt, "watchdog-dialog")?.status).toBe("skip");
  }, 240_000);
});

describe("the disposable-location guard", () => {
  const inTmp = () => { const root = scratch(); return { root, home: path.join(root, "home"), workspace: path.join(root, "workspace") }; };

  it("accepts fresh locations inside the temporary directory", () => {
    expect(() => assertDisposable(inTmp())).not.toThrow();
  });

  it("refuses the real HOME, as root, HOME or workspace", () => {
    const good = inTmp();
    expect(() => assertDisposable({ ...good, home: homedir() })).toThrow(PracticeRefusal);
    expect(() => assertDisposable({ ...good, root: homedir() })).toThrow(PracticeRefusal);
    expect(() => assertDisposable({ ...good, workspace: path.join(homedir(), "anything") })).toThrow(PracticeRefusal);
  });

  it("refuses a live workspace name and a path that reaches the real HOME through a symlink", () => {
    const good = inTmp();
    mkdirSync(good.root, { recursive: true });
    expect(() => assertDisposable({ ...good, workspace: path.join(good.root, "martianrover") })).toThrow(/live Arcadia workspace/);
    const link = path.join(good.root, "link-to-home");
    symlinkSync(homedir(), link);
    expect(() => assertDisposable({ ...good, home: link })).toThrow(PracticeRefusal);
  });

  it("refuses the temporary directory itself and any path outside the disposable root or inside the source", () => {
    const good = inTmp();
    expect(() => assertDisposable({ ...good, root: tmpdir() })).toThrow(PracticeRefusal);
    expect(() => assertDisposable({ ...good, home: scratch() })).toThrow(/outside the disposable root/);
    expect(() => assertDisposable(good, { source: good.root })).toThrow(/overlaps the source/);
  });

  it("makes runPractice refuse, before creating anything, when asked to use the real HOME or a populated root", () => {
    const real = runPractice({ source: repository, expect: [], keep: false, home: homedir() });
    expect(real.ok).toBe(false);
    expect(real.refusal).toMatch(/Refusing/);
    expect(real.steps).toEqual([]);
    const populated = scratch();
    writeFileSync(path.join(populated, "keep.txt"), "x");
    expect(runPractice({ source: repository, expect: [], keep: false, root: populated }).refusal).toMatch(/not empty/);
    expect(existsSync(path.join(populated, "keep.txt"))).toBe(true);
  });

  it("requires fresh or empty locations, refuses a live-workspace name in any case, and refuses a hostile TMPDIR", () => {
    const good = inTmp();
    mkdirSync(good.home, { recursive: true });
    writeFileSync(path.join(good.home, "old.txt"), "x");
    expect(() => assertDisposable(good)).toThrow(/not empty/);
    const other = inTmp();
    expect(() => assertDisposable({ ...other, workspace: path.join(other.root, "MartianRover") })).toThrow(/live Arcadia workspace/);
    expect(() => assertDisposable(inTmp(), { tmp: "/" })).toThrow(/filesystem root/);
    expect(() => assertDisposable(inTmp(), { tmp: path.dirname(homedir()) })).toThrow(/contains the real home/);
    if (process.platform === "darwin") expect(() => assertDisposable({ ...inTmp(), home: homedir().toUpperCase() })).toThrow(PracticeRefusal);
  });

  it("hands child processes a scrubbed environment: no inherited token, key or proxy", () => {
    const environment = scrubbedEnvironment({ home: "/h", tmpdir: "/t", bin: "/b", nodeDirectory: "/n" });
    expect(Object.keys(environment).sort()).toEqual(["ALL_PROXY", "ARCADIA_CODEX_HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT", "HOME", "HTTPS_PROXY", "HTTP_PROXY", "LANG", "NODE_USE_ENV_PROXY", "NO_PROXY", "PATH", "TMPDIR"]);
    expect(environment.PATH.split(path.delimiter)[0]).toBe("/b");
    expect(environment.HTTPS_PROXY).toBe("http://127.0.0.1:9");
  });
});

describe("the command-line entry (F1: a run that exercised nothing must never exit 0)", () => {
  const loader = pathToFileURL(path.join(repository, "node_modules", "tsx", "dist", "loader.mjs")).href;
  const cli = (script: string, args: string[]) => spawnSync(process.execPath, ["--import", loader, script, ...args], { encoding: "utf8", timeout: 120_000 });
  const real = path.join(import.meta.dirname, "run.ts");

  it("prints a receipt and exits non-zero on a refusal, run directly", () => {
    const run = cli(real, ["--source", repository, "--expect", "bogus"]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('"schema":"relay-practice-receipt/1"');
    expect(run.stdout).toContain("REFUSED");
  });

  it("does the same through a symlinked path and a path containing a space", () => {
    const base = scratch();
    const spaced = path.join(base, "a b");
    symlinkSync(import.meta.dirname, spaced);
    const linked = path.join(base, "link-run.ts");
    symlinkSync(real, linked);
    for (const script of [path.join(spaced, "run.ts"), linked]) {
      const run = cli(script, ["--source", repository, "--expect", "bogus"]);
      expect(run.status, script).toBe(1);
      expect(run.stdout, script).toContain('"schema":"relay-practice-receipt/1"');
      const usage = cli(script, []);
      expect(usage.status, script).toBe(2);
      expect(usage.stderr, script).toMatch(/Usage/);
    }
  });
});

describe("the fake tmux", () => {
  function tmux(state: string, args: string[], extra: Record<string, string> = {}) {
    const run = spawnSync(process.execPath, [fakeTmux, ...args], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", FAKE_TMUX_STATE: state, ...extra } });
    return { status: run.status, stdout: run.stdout, stderr: run.stderr };
  }
  const calls = (state: string) => readFileSync(path.join(state, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).args[0] as string);

  it("a stalled launch: the session exists, shows nothing, and the launcher never runs", () => {
    const state = scratch();
    const launcher = path.join(state, "launch.sh");
    writeFileSync(launcher, "echo started > ran.txt\n");
    expect(tmux(state, ["new-session", "-d", "-s", "arcadia-coord-rowan-g2", "-c", state, "sh", launcher], { FAKE_TMUX_LAUNCH: "hold" }).status).toBe(0);
    expect(tmux(state, ["has-session", "-t", "=arcadia-coord-rowan-g2"]).status).toBe(0);
    expect(tmux(state, ["capture-pane", "-t", "=arcadia-coord-rowan-g2:", "-p", "-S", "-2000"]).stdout).toBe("");
    expect(existsSync(path.join(state, "ran.txt"))).toBe(false);
    expect(tmux(state, ["kill-session", "-t", "=arcadia-coord-rowan-g2"]).status).toBe(0);
    expect(tmux(state, ["has-session", "-t", "=arcadia-coord-rowan-g2"])).toMatchObject({ status: 1, stderr: expect.stringContaining("can't find session") });
  });

  it("a dialog pane: capture-pane returns the dialog text, and send-keys (answering it) is refused and logged", () => {
    const state = scratch();
    const launcher = path.join(state, "launch.sh");
    writeFileSync(launcher, "true\n");
    tmux(state, ["new-session", "-d", "-s", "arcadia-coord-rowan-g2", "-c", state, "sh", launcher], { FAKE_TMUX_LAUNCH: "hold" });
    const dialog = "│ Allow this read outside the working directories? │\n│ ❯ 1. Yes │\n";
    writeFileSync(path.join(state, "panes", "arcadia-coord-rowan-g2.txt"), dialog);
    expect(tmux(state, ["capture-pane", "-t", "=arcadia-coord-rowan-g2:", "-p"]).stdout).toBe(dialog);
    const answered = tmux(state, ["send-keys", "-t", "=arcadia-coord-rowan-g2:", "1", "Enter"]);
    expect(answered.status).toBe(2);
    expect(calls(state)).toContain("send-keys");
    expect(readFileSync(path.join(state, "panes", "arcadia-coord-rowan-g2.txt"), "utf8")).toBe(dialog);
  });

  it("never runs a real tmux: it needs no tmux on PATH and refuses without a state directory", () => {
    const run = spawnSync(process.execPath, [fakeTmux, "-V"], { encoding: "utf8", env: { PATH: "" } });
    expect(run.status).toBe(2);
    expect(readFileSync(fakeTmux, "utf8")).not.toMatch(/spawnSync\(["']tmux["']|execFile\w*\(["']tmux["']/);
  });
});
