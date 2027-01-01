import { existsSync } from "node:fs";
import path from "node:path";
import type { CommandSuccess } from "../cli/response.js";
import { createSuccess } from "../cli/response.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { assertCoordinatorCustody } from "../coordinator/generations.js";
import { withDatabase } from "../db/connection.js";
import { pingChoices } from "../loop/pingKinds.js";
import { LoopStore } from "../loop/store.js";
import {
  listPendingOperatorPings,
  markOperatorPingSent,
  queueOperatorPing,
  type OperatorPing,
  type QueuedOperatorPing
} from "../ping/operatorPing.js";

export interface PingSendOptions {
  workspace: string;
  message: string;
  kind?: string;
  channel?: string;
  link?: string;
  todo?: string;
  agent?: string;
  episodeKey?: string;
  episodeAfter?: string | null;
  now?: Date;
  /**
   * The caller's environment, passed by `arcadia ping send` itself: when it sets
   * ARCADIA_COORDINATOR_ROLE the send is custody-guarded. Internal callers (the
   * liveness and momentum timers) pass none and are not coordinator commands.
   */
  env?: NodeJS.ProcessEnv;
  /** News about agents' own housekeeping, however it is worded: kept off the phone with the other notes from agents. */
  routine?: boolean;
  /** Arcadia's own once-a-day report: not a note from an agent, so it is sent. */
  report?: boolean;
}

/** Notes from agents stay in the app unless the operator asked for them (src/loop/pingKinds.ts). Only where the loop is set up: elsewhere Discord is the only place a note shows. */
function keptInApp(workspacePath: string, options: PingSendOptions): boolean {
  if (options.report) return false;
  if (!options.routine && options.kind?.trim().toLowerCase() === "attention") return false;
  const stateDir = path.join(workspacePath, "loop");
  try {
    return existsSync(path.join(stateDir, "config.json")) && !pingChoices(new LoopStore(stateDir).readConfig()).agents;
  } catch {
    // Unreadable settings never swallow a note.
    return false;
  }
}

export function runPingSendCommand(options: PingSendOptions): CommandSuccess<QueuedOperatorPing> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const queued = withDatabase(workspacePath, (db) => {
    // Only the current custodian of a relay-launched coordinator role may ping
    // (coordinator handoff design, section c step 5); others are unfenced.
    if (options.env) assertCoordinatorCustody(db, { command: "ping", env: options.env, now: options.now });
    return queueOperatorPing(db, { ...options, kept: keptInApp(workspacePath, options) });
  });
  return createSuccess({ command: "ping.send", workspace: workspacePath, data: queued });
}

export function renderPingSendSuccess(response: CommandSuccess<QueuedOperatorPing>): string[] {
  const { ping, deduplicated, kept, warnings } = response.data;
  if (kept) return [`Ping ${ping.id} recorded, not sent: the operator keeps notes from agents off their phone (Settings, "What pings me"). A blocker only they can clear goes with --kind attention.`];
  const destination = ping.channel ? `channel "${ping.channel}"` : "the default channel";
  return [
    deduplicated
      ? `Ping ${ping.id} already queued for ${destination} within the last 10 minutes; not queued again.`
      : `Ping ${ping.id} queued for ${destination}. The Discord bot delivers it on its next poll.`,
    ...(warnings ?? []).map((warning) => `Warning: ${warning}`)
  ];
}

export function runPingPendingCommand(options: { workspace: string }): CommandSuccess<{ pings: OperatorPing[] }> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const pings = withDatabase(workspacePath, (db) => listPendingOperatorPings(db));
  return createSuccess({ command: "ping.pending", workspace: workspacePath, data: { pings } });
}

export function renderPingPendingSuccess(response: CommandSuccess<{ pings: OperatorPing[] }>): string[] {
  if (response.data.pings.length === 0) return ["No operator pings are pending Discord delivery."];
  return response.data.pings.map((ping) =>
    `${ping.id} · ${ping.kind} · ${ping.channel ?? "default"}: ${ping.message}${ping.link ? ` ${ping.link}` : ""}`);
}

export function runPingSentCommand(options: {
  workspace: string;
  id: string;
  messageId: string;
}): CommandSuccess<{ pingId: string; messageId: string }> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  withDatabase(workspacePath, (db) => markOperatorPingSent(db, options.id, options.messageId));
  return createSuccess({
    command: "ping.sent",
    workspace: workspacePath,
    data: { pingId: options.id, messageId: options.messageId }
  });
}

export function renderPingSentSuccess(response: CommandSuccess<{ pingId: string; messageId: string }>): string[] {
  return [`Operator ping ${response.data.pingId} recorded as delivered (${response.data.messageId}).`];
}
