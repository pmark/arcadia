/**
 * Standalone server: the built app plus the operator API on one port, on
 * fixtures. Loopback only. The host uses server/host.ts with its LoopApi.
 * ARCADIA_COORDINATOR_CHAT=echo (or agent-sdk) turns on the live room here.
 */
import { createServer } from "node:http";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createPictureStore } from "./pictures.ts";
import { askRouterFromEnv, coordinatorFromEnv, operatorAppHandler, sessionFromEnv } from "./host.ts";

const port = Number(process.env.PORT ?? 3031);
let append: (m: ConversationMessage) => void = () => {};
const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
const pictures = createPictureStore();
const coordinator = coordinatorFromEnv({ source, log: { append: (m) => append(m) }, pictures });
const askRouter = askRouterFromEnv({ source, pictures });
createServer(operatorAppHandler({ source, coordinator, session: sessionFromEnv(), pictures, askRouter, assets: pictures })).listen(port, "127.0.0.1", () =>
  console.log(`arcadia-web on http://127.0.0.1:${port}${coordinator ? " (live coordinator on)" : ""}`)
);
