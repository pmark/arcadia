import type { Plugin } from "vite";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createPictureStore } from "./pictures.ts";
import { createOperatorHandler } from "./handler.ts";
import { askRouterFromEnv, coordinatorFromEnv, sessionFromEnv } from "./host.ts";

/** Dev only: serve the operator API from fixtures inside Vite. ARCADIA_COORDINATOR_CHAT=echo turns on the live room. */
export function operatorApiMiddleware(): Plugin {
  const handler = (latencyMs?: number) => {
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ latencyMs, exposeLog: (fn) => (append = fn) });
    // Pictures stay in memory in dev; the asset route serves them from there.
    const pictures = createPictureStore();
    const coordinator = coordinatorFromEnv({ source, log: { append: (m) => append(m) }, pictures });
    return createOperatorHandler(source, { coordinator, session: sessionFromEnv(), pictures, askRouter: askRouterFromEnv({ source, pictures }), assets: pictures });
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
