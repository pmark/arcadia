/**
 * Serves the operator app against the real loop: the built app, the operator
 * API over LoopApi, and (only when ARCADIA_COORDINATOR_CHAT is set) the live
 * coordinator. Started by `arcadia loop serve`, which refuses unless
 * ARCADIA_OPERATOR_APP=1. Loopback only unless allowedHosts names more.
 *
 * Starting it changes nothing in the loop: it answers the operator's own verbs
 * (each one LoopApi call), and does not tick, enable or launch anything.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConversationStore, createLoopSource, type LoopApiLike } from "./loopSource.ts";
import { coordinatorFromEnv, operatorAppHandler, sessionFromEnv } from "./host.ts";

export const OPERATOR_APP_ENV = "ARCADIA_OPERATOR_APP";

export interface ServeOptions {
  /** The loop's LoopApi, constructed by the caller on its state folder. */
  api: LoopApiLike;
  stateDir: string;
  port?: number;
  host?: string;
  /** Extra Host names the API answers to, e.g. the Mac's tailnet name. */
  allowedHosts?: string[];
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

export interface Served {
  server: Server;
  url: string;
  /** "off", or the runtime named by ARCADIA_COORDINATOR_CHAT. */
  coordinator: string;
  /** True when ARCADIA_OPERATOR_SESSION=1 turned on the shared phone-and-screen session. */
  session: boolean;
  built: boolean;
}

export function operatorAppEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[OPERATOR_APP_ENV] === "1";
}

export async function serveOperatorApp(opts: ServeOptions): Promise<Served> {
  const env = opts.env ?? process.env;
  if (!operatorAppEnabled(env)) throw new Error(`The operator app is off. Set ${OPERATOR_APP_ENV}=1 to serve it.`);
  const conversationsDir = join(opts.stateDir, "conversations");
  const source = createLoopSource(opts.api, { conversationsDir });
  const coordinator = coordinatorFromEnv({ source, log: new ConversationStore(conversationsDir), stateDir: join(opts.stateDir, "web"), env });
  const distDir = fileURLToPath(new URL("../dist/", import.meta.url));
  const session = sessionFromEnv(env);
  const server = createServer(operatorAppHandler({ source, coordinator, session, distDir, allowedHosts: opts.allowedHosts }));
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 3031, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port ?? 3031;
  return {
    server,
    url: `http://${host}:${port}/`,
    coordinator: coordinator ? (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase() : "off",
    session: !!session,
    built: existsSync(join(distDir, "index.html"))
  };
}
