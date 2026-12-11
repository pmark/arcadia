/**
 * What the Arcadia host mounts: the operator API plus the built app, as one
 * node:http handler. The host passes its own LoopApi; nothing here starts the
 * loop, changes its gate or touches the existing dashboard.
 *
 *   // LoopApi comes from the loop's src/loop/index.ts (#3399).
 *   const handler = operatorAppHandler({ source: createLoopSource(new LoopApi(stateDir), { conversationsDir }) });
 *   http.createServer(handler).listen(3031, "127.0.0.1");
 *
 * The live coordinator conversation is off unless ARCADIA_COORDINATOR_CHAT is
 * set ("agent-sdk" for the Claude Agent SDK, "echo" for a canned stream):
 *
 *   const source = createLoopSource(api, { conversationsDir });
 *   const coordinator = coordinatorFromEnv({ source, log: new ConversationStore(conversationsDir), stateDir });
 *   operatorAppHandler({ source, coordinator });
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { OperatorSource } from "../src/contract/operator.ts";
import { createOperatorHandler, type OperatorHandlerOptions } from "./handler.ts";
import { createCoordinatorChat, createEchoRuntime, type CoordinatorChat, type ConversationLog } from "./coordinator.ts";
import { createAgentSdkRuntime } from "./agentSdkRuntime.ts";
export { sessionFromEnv } from "./session.ts";
import { createCoordinatorActions, ghPullRequests, projectRepos, type PullRequests } from "./coordinatorActions.ts";
import { join as joinPath } from "node:path";

/** Turns on the coordinator's operator verbs (merge, answer a card, launch a step, loop switch). Needs the chat on. */
export const COORDINATOR_ACTIONS_ENV = "ARCADIA_COORDINATOR_ACTIONS";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json"
};

export function operatorAppHandler(opts: { source: OperatorSource; distDir?: string } & OperatorHandlerOptions) {
  const dist = opts.distDir ?? fileURLToPath(new URL("../dist/", import.meta.url));
  const api = createOperatorHandler(opts.source, opts);
  return (req: IncomingMessage, res: ServerResponse): void => {
    void api(req, res, () => {
      serveStatic(dist, req, res).catch(() => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    });
  };
}

async function serveStatic(dist: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(new URL(req.url ?? "/", "http://l").pathname);
  } catch {
    decoded = "/";
  }
  const rel = normalize(decoded).replace(/^([/\\])+/, "");
  const file = rel === "" || rel.split(/[/\\]/).includes("..") ? "index.html" : rel;
  try {
    const body = await readFile(join(dist, file));
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    if (file.startsWith("assets/")) res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.end(body);
  } catch {
    try {
      res.setHeader("content-type", TYPES[".html"]);
      res.end(await readFile(join(dist, "index.html")));
    } catch {
      res.statusCode = 503;
      res.end("The operator app isn't built. Run: pnpm --filter arcadia-web build");
    }
  }
}

/**
 * The live coordinator, or undefined when the flag is off (the default).
 * ARCADIA_COORDINATOR_CHAT: "agent-sdk" or "echo". ARCADIA_COORDINATOR_MODEL picks the model.
 * ARCADIA_COORDINATOR_ACTIONS=1 adds its operator verbs, each gated on the
 * operator's words and logged to <stateDir>/coordinator-actions.jsonl;
 * ARCADIA_COORDINATOR_REPOS (owner/name, comma-separated) adds repositories
 * the merge verb may touch beyond the registered Projects' own.
 */
export function coordinatorFromEnv(opts: { source: OperatorSource; log: ConversationLog; stateDir?: string; env?: NodeJS.ProcessEnv; pulls?: PullRequests }): CoordinatorChat | undefined {
  const env = opts.env ?? process.env;
  const mode = (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase();
  if (!mode || mode === "0" || mode === "off" || mode === "false") return undefined;
  const runtime =
    mode === "echo"
      ? createEchoRuntime()
      : mode === "agent-sdk" || mode === "1" || mode === "on" || mode === "true"
        ? createAgentSdkRuntime({ model: env.ARCADIA_COORDINATOR_MODEL || undefined })
        : null;
  if (!runtime) throw new Error(`ARCADIA_COORDINATOR_CHAT must be agent-sdk, echo or off, not "${mode}"`);
  const actions =
    env[COORDINATOR_ACTIONS_ENV] === "1" && opts.stateDir
      ? createCoordinatorActions({
          source: opts.source,
          log: opts.log,
          pulls: opts.pulls ?? ghPullRequests,
          allowedRepos: projectRepos(opts.source, (env.ARCADIA_COORDINATOR_REPOS ?? "").split(",")),
          logFile: joinPath(opts.stateDir, "coordinator-actions.jsonl")
        })
      : undefined;
  return createCoordinatorChat({ source: opts.source, log: opts.log, runtime, stateDir: opts.stateDir, runtimeName: mode === "echo" ? "echo" : "agent-sdk", actions });
}
