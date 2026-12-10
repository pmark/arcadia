/**
 * Standalone server: the built app plus the operator API on one port, on
 * fixtures. Loopback only. The host uses server/host.ts with its LoopApi.
 */
import { createServer } from "node:http";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";

const port = Number(process.env.PORT ?? 3031);
createServer(operatorAppHandler({ source: createFixtureSource() })).listen(port, "127.0.0.1", () => console.log(`arcadia-web on http://127.0.0.1:${port}`));
