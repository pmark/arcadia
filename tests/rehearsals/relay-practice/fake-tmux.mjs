#!/usr/bin/env node
// A stand-in `tmux` for the relay practice run. It is a self-contained script: it never runs, finds or talks to a
// real tmux, and it keeps all state under $FAKE_TMUX_STATE (a directory inside the disposable root).
//   sessions/<name>.json   a session that exists
//   panes/<name>.txt       its pane text (what capture-pane prints); the driver may overwrite it to show a dialog
//   calls.jsonl            every invocation, in order (the practice run asserts on it)
// FAKE_TMUX_LAUNCH selects what `new-session` does with the launcher script it is handed:
//   run   (default) run it to completion in the foreground (the fake `claude` on PATH writes its transcript)
//   hold  create the session but never run the launcher: a launch that stalls and shows nothing
// Only the read and launch calls the relay and the watchdog make are accepted. Anything else (send-keys, ...) exits 2
// and is logged, so a run that tried to answer a dialog fails the practice run.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const state = process.env.FAKE_TMUX_STATE;
if (!state) { process.stderr.write("fake tmux: FAKE_TMUX_STATE is not set\n"); process.exit(2); }
mkdirSync(path.join(state, "sessions"), { recursive: true });
mkdirSync(path.join(state, "panes"), { recursive: true });
const args = process.argv.slice(2);
appendFileSync(path.join(state, "calls.jsonl"), `${JSON.stringify({ args })}\n`);

const [command] = args;
const flag = (name) => args[args.indexOf(name) + 1];
const target = () => (flag("-t") ?? "").replace(/^=/, "").replace(/:$/, "");
const sessionFile = (name) => path.join(state, "sessions", `${name}.json`);
const paneFile = (name) => path.join(state, "panes", `${name}.txt`);

if (command === "-V") { process.stdout.write("tmux fake-1.0\n"); process.exit(0); }
if (command === "has-session") {
  const name = target();
  if (existsSync(sessionFile(name))) process.exit(0);
  process.stderr.write(`can't find session: ${name}\n`);
  process.exit(1);
}
if (command === "new-session") {
  const name = flag("-s");
  const cwd = flag("-c");
  if (existsSync(sessionFile(name))) { process.stderr.write(`duplicate session: ${name}\n`); process.exit(1); }
  const launcher = args.at(-1);
  writeFileSync(sessionFile(name), `${JSON.stringify({ name, cwd })}\n`);
  writeFileSync(paneFile(name), "");
  if ((process.env.FAKE_TMUX_LAUNCH ?? "run") === "run") {
    // Bounded: its own process group, killed whole on timeout, so a hung fake claude cannot outlive the run.
    const run = spawnSync("sh", [launcher], { cwd, encoding: "utf8", env: process.env, detached: true, timeout: 60_000, killSignal: "SIGKILL" });
    if (run.pid) { try { process.kill(-run.pid, "SIGKILL"); } catch { /* group already gone */ } }
    appendFileSync(paneFile(name), `${run.stdout ?? ""}${run.stderr ?? ""}`);
    appendFileSync(path.join(state, "launches.jsonl"), `${JSON.stringify({ name, cwd, status: run.status })}\n`);
  } else {
    // The launcher removes itself when it runs; a held launch leaves it, so drop it here to leave nothing behind.
    rmSync(launcher, { force: true });
    appendFileSync(path.join(state, "launches.jsonl"), `${JSON.stringify({ name, cwd, status: null, held: true })}\n`);
  }
  process.exit(0);
}
if (command === "kill-session") {
  const name = target();
  if (!existsSync(sessionFile(name))) { process.stderr.write(`can't find session: ${name}\n`); process.exit(1); }
  rmSync(sessionFile(name), { force: true });
  process.exit(0);
}
if (command === "capture-pane") {
  const name = target();
  if (!existsSync(sessionFile(name))) { process.stderr.write(`can't find pane: ${name}\n`); process.exit(1); }
  process.stdout.write(readFileSync(paneFile(name), "utf8"));
  process.exit(0);
}
if (command === "list-panes") {
  const name = target();
  if (!existsSync(sessionFile(name))) { process.stderr.write(`can't find session: ${name}\n`); process.exit(1); }
  process.stdout.write("99999\n");
  process.exit(0);
}
process.stderr.write(`fake tmux: refused command ${command}\n`);
process.exit(2);
