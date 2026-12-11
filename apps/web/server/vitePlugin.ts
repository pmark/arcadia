import type { Plugin } from "vite";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createOperatorHandler } from "./handler.ts";
import { coordinatorFromEnv, sessionFromEnv } from "./host.ts";

/** Dev only: serve the operator API from fixtures inside Vite. ARCADIA_COORDINATOR_CHAT=echo turns on the live room. */
export function operatorApiMiddleware(): Plugin {
  const handler = (latencyMs?: number) => {
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ latencyMs, exposeLog: (fn) => (append = fn) });
    const coordinator = coordinatorFromEnv({ source, log: { append: (m) => append(m) } });
    return createOperatorHandler(source, { coordinator, session: sessionFromEnv() });
  };
  return {
    name: "arcadia-operator-api",
    configureServer(server) {
      const handle = handler(120);
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    },
    configurePreviewServer(server) {
      const handle = handler();
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    }
  };
}
