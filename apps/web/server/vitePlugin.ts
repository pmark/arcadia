import type { Plugin } from "vite";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createOperatorHandler } from "./handler.ts";

/** Dev only: serve the operator API from fixtures inside Vite. */
export function operatorApiMiddleware(): Plugin {
  return {
    name: "arcadia-operator-api",
    configureServer(server) {
      const handle = createOperatorHandler(createFixtureSource({ latencyMs: 120 }));
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    },
    configurePreviewServer(server) {
      const handle = createOperatorHandler(createFixtureSource());
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    }
  };
}
