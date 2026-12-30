#!/usr/bin/env node
/**
 * The stdio MCP server Codex starts for Rowan's tools (codexRuntime.ts). It
 * holds no tools itself: it passes Codex's JSON-RPC lines to the Arcadia host
 * over the turn's private Unix socket, and the host's answers back. The tools,
 * their checks and the operator's words all stay in the host.
 *
 *   node codexMcpBridge.mjs <socket>
 *
 * No dependencies: Codex runs it with the operator's own node.
 */
import net from "node:net";

const socketPath = process.argv[2];
if (!socketPath) {
  process.stderr.write("codexMcpBridge: no socket given\n");
  process.exit(2);
}
const socket = net.connect(socketPath);
socket.on("connect", () => {
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
});
socket.on("error", (error) => {
  process.stderr.write(`codexMcpBridge: ${error.message}\n`);
  process.exit(1);
});
socket.on("close", () => process.exit(0));
process.stdin.on("end", () => socket.end());
