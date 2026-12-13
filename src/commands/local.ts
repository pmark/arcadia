/**
 * `arcadia local`: the operator's only interface to the local LiteLLM proxy
 * (Issue #2376). Status, budget (0 = no paid spend), start/stop/restart and the
 * provider key. The work happens in src/loop/local.ts, which the Operator app
 * also reaches through LoopApi.
 */
import { readFileSync } from "node:fs";
import type { Command } from "commander";
import {
  ArcadiaLocal,
  defaultLocalPaths,
  describeLocalChange,
  describeLocalStatus,
  parkedPathFor,
  type LocalAction,
  type LocalPaths
} from "../loop/local.js";

type PathOpts = { config?: string; compose?: string; plist?: string; json?: boolean };

function withPaths(command: Command): Command {
  return command
    .option("--config <file>", "LiteLLM config (default: $LITELLM_DIR or ~/Dev/MR/Arcadia/litellm-database, litellm_config.docker.yaml)")
    .option("--compose <file>", "Docker compose file (default: beside the config)")
    .option("--plist <file>", "launchd job (default: ~/Library/LaunchAgents/com.litellm.proxy.plist)")
    .option("--json", "Print JSON");
}

function localFor(options: PathOpts): ArcadiaLocal {
  const paths: LocalPaths = { ...defaultLocalPaths() };
  if (options.config) Object.assign(paths, { config: options.config, parked: parkedPathFor(options.config) });
  if (options.compose) paths.compose = options.compose;
  if (options.plist) paths.plist = options.plist;
  return new ArcadiaLocal(paths);
}

function act(options: PathOpts, work: () => { json: unknown; lines: string[]; failed?: boolean }): void {
  try {
    const { json, lines, failed } = work();
    process.stdout.write(`${options.json ? JSON.stringify(json, null, 2) : lines.join("\n")}\n`);
    if (failed) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

export function registerLocalCommands(program: Command): void {
  const local = program
    .command("local")
    .description("Arcadia Local: the local LiteLLM proxy. Status, budget (0 = no paid spend), start/stop/restart and the provider key; never edit its YAML by hand");

  withPaths(local.command("status").description("Is the proxy running and healthy, what is the budget, which models are served"))
    .action((options: PathOpts) => act(options, () => {
      const status = localFor(options).status();
      return { json: status, lines: describeLocalStatus(status), failed: !status.healthy };
    }));

  withPaths(local.command("budget <usd>").description("Set the spend budget in US dollars. 0 means no paid spend: paid models stop being served"))
    .option("--duration <window>", "Budget window for a positive budget, e.g. 30d, 7d, 24h", "30d")
    .option("--restart", "Restart the proxy afterwards so the budget takes effect now")
    .action((usd: string, options: PathOpts & { duration: string; restart?: boolean }) => act(options, () => {
      if (!/^[0-9]+(\.[0-9]+)?$/.test(usd)) throw new Error(`budget must be 0 or a positive number of US dollars, got ${usd}`);
      const target = localFor(options);
      const change = target.setBudget(Number(usd), options.duration);
      const lines = describeLocalChange(change);
      let restart: unknown = null;
      if (options.restart && change.restartNeeded) {
        const did = target.control("restart");
        restart = did;
        lines.splice(lines.length - 1, 1, ...did.did);
      }
      return { json: { ...change, restart }, lines };
    }));

  for (const action of ["start", "stop", "restart"] as const satisfies readonly LocalAction[]) {
    withPaths(local.command(action).description(`${action[0].toUpperCase()}${action.slice(1)} the proxy's launchd job`))
      .action((options: PathOpts) => act(options, () => {
        const result = localFor(options).control(action);
        return { json: result, lines: result.did };
      }));
  }

  const key = local.command("key").description("The provider key, kept in the macOS keychain and never in YAML");
  withPaths(key.command("set").description("Store the provider key in the keychain (prompted, or piped on stdin) and point the config at it"))
    .action((options: PathOpts) => act(options, () => {
      const piped = process.stdin.isTTY ? undefined : readFileSync(0, "utf8");
      const change = localFor(options).setKey(piped);
      return { json: change, lines: describeLocalChange(change) };
    }));
}
