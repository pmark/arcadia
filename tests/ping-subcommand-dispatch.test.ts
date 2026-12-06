import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProgram } from "../src/cli.js";
import { runPingPendingCommand } from "../src/commands/ping.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

// Drives the real `arcadia ping` command tree. Every run passes an explicit temp
// --workspace, so nothing is queued in the live workspace or sent to Discord.
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function workspace(): string {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-ping-dispatch-"));
  roots.push(root);
  const workspacePath = path.join(root, "workspace");
  initWorkspace(workspacePath);
  return workspacePath;
}

// --workspace goes straight after `send` (before any `--`), or at the end of an implicit send.
async function runPing(ws: string, args: string[]): Promise<void> {
  const tail = args[0] === "send" ? ["send", "--workspace", ws, ...args.slice(1)] : [...args, "--workspace", ws];
  await buildProgram().parseAsync(["node", "arcadia", "ping", ...tail]);
}

function queuedMessages(ws: string): string[] {
  return runPingPendingCommand({ workspace: ws }).data.pings.map((ping) => ping.message);
}

describe("ping subcommand dispatch", () => {
  let savedExitCode: typeof process.exitCode;
  beforeEach(() => {
    savedExitCode = process.exitCode;
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.exitCode = savedExitCode;
    vi.restoreAllMocks();
  });

  it.each(["list", "ls", "status", "show", "List"])("refuses a lone %s with usage instead of queueing it", async (word) => {
    const ws = workspace();
    await runPing(ws, [word]);
    expect(process.exitCode).toBe(2);
    expect(queuedMessages(ws)).toEqual([]);
  });

  // #2592: `arcadia ping show <id>` queued a real operator ping reading "show <id>".
  it.each(["show", "get", "list", "ls", "status", "cat", "view", "read", "Show"])("refuses %s with arguments as a likely mistyped read subcommand, queueing nothing", async (word) => {
    const ws = workspace();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await runPing(ws, [word, "ping_3822bb24ecc2469a98"]);
    expect(process.exitCode).toBe(2);
    expect(String(stderr.mock.calls.map((call) => call[0]).join(""))).toContain("send, pending, sent");
    expect(queuedMessages(ws)).toEqual([]);
  });

  it("keeps the options the user typed in the suggested command, shell-quoted", async () => {
    const ws = workspace();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await runPing(ws, ["show", "$HOME's", "pr", "--kind", "look", "--link", "https://x.example/a", "--channel", "ops"]);
    const written = stderr.mock.calls.map((call) => String(call[0])).join("");
    expect(written).toContain("arcadia ping send --channel 'ops' --kind 'look' --link 'https://x.example/a' -- 'show $HOME'\\''s pr'");
    expect(queuedMessages(ws)).toEqual([]);
  });

  it("refuses a longer message that starts with a read verb, and a read verb with options after the message", async () => {
    const ws = workspace();
    await runPing(ws, ["list", "foo"]);
    await runPing(ws, ["show", "me", "the", "status", "--kind", "look"]);
    expect(process.exitCode).toBe(2);
    expect(queuedMessages(ws)).toEqual([]);
  });

  it("still sends a read-verb message when send is explicit, including after --", async () => {
    const ws = workspace();
    await runPing(ws, ["send", "show", "the", "status"]);
    await runPing(ws, ["send", "--", "show", "me"]);
    expect(queuedMessages(ws)).toEqual(["show the status", "show me"]);
  });

  it("sends a read-verb message after a bare -- (the documented escape)", async () => {
    const ws = workspace();
    vi.stubEnv("ARCADIA_WORKSPACE", ws); // after -- everything is message text, so the workspace cannot follow it
    await buildProgram().parseAsync(["node", "arcadia", "ping", "--", "show", "me"]);
    expect(queuedMessages(ws)).toEqual(["show me"]);
  });

  it("does not treat the word send inside the message as an explicit send", async () => {
    const ws = workspace();
    await runPing(ws, ["show", "the", "send", "button"]);
    expect(process.exitCode).toBe(2);
    expect(queuedMessages(ws)).toEqual([]);
  });

  it("still sends an explicit send with a lone word", async () => {
    const ws = workspace();
    await runPing(ws, ["send", "list"]);
    expect(queuedMessages(ws)).toEqual(["list"]);
  });

  it("keeps the -- form for messages starting with pending or sent", async () => {
    const ws = workspace();
    await runPing(ws, ["send", "--", "pending", "review", "the", "queue"]);
    await runPing(ws, ["send", "--", "sent"]);
    expect(queuedMessages(ws)).toEqual(["pending review the queue", "sent"]);
  });

  it("refuses a 501-character message with one stderr line naming length and limit, queueing nothing", async () => {
    const ws = workspace();
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await runPing(ws, ["send", "x".repeat(501)]);
    expect(process.exitCode).toBeGreaterThan(0);
    const written = stderr.mock.calls.map((call) => String(call[0])).join("");
    expect(written.trimEnd().split("\n")).toHaveLength(1);
    expect(written).toContain("message is 501 characters; the limit is 500");
    expect(queuedMessages(ws)).toEqual([]);
  });

  it("accepts a 500-character message unchanged", async () => {
    const ws = workspace();
    const message = "x".repeat(500);
    await runPing(ws, ["send", message]);
    expect(queuedMessages(ws)).toEqual([message]);
  });

  it("keeps implicit multi-word messages queueing as before", async () => {
    const ws = workspace();
    await runPing(ws, ["Look", "at", "Actions"]);
    expect(queuedMessages(ws)).toEqual(["Look at Actions"]);
  });
});
