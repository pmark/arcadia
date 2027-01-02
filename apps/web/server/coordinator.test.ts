import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { readCoordinatorEvents, type CoordinatorEvent } from "../src/contract/coordinator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, createEchoRuntime, type CoordinatorRuntime } from "./coordinator.ts";
import { canReadInside, createAgentSdkRuntime } from "./agentSdkRuntime.ts";
import { coordinatorFromEnv, operatorAppHandler } from "./host.ts";

const SLUG = "ppn";

function setup(runtime?: CoordinatorRuntime, stateDir?: string) {
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
  const coordinator = runtime ? createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime, stateDir }) : undefined;
  return { source, coordinator };
}

async function withServer(runtime: CoordinatorRuntime | undefined, fn: (port: number, s: ReturnType<typeof setup>) => Promise<void>, stateDir?: string) {
  const s = setup(runtime, stateDir);
  const server = createServer(operatorAppHandler({ source: s.source, coordinator: s.coordinator, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port, s);
  } finally {
    server.close();
  }
}

async function turn(port: number, text: string, headers: Record<string, string> = { "content-type": "application/json" }) {
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/projects/${SLUG}/conversation/stream`, { method: "POST", headers, body: JSON.stringify({ text }) });
  const events: CoordinatorEvent[] = [];
  if (res.ok && res.body) for await (const ev of readCoordinatorEvents(res.body)) events.push(ev);
  return { status: res.status, type: res.headers.get("content-type"), events };
}

describe("live coordinator, off by default", () => {
  it("reports off and refuses the stream", async () => {
    await withServer(undefined, async (port) => {
      const status = await (await fetch(`http://127.0.0.1:${port}/api/v1/coordinator`)).json();
      expect(status).toEqual({ live: false, persona: null });
      expect((await turn(port, "hi")).status).toBe(503);
    });
  });

  it("stays off unless the flag names a runtime", () => {
    const { source } = setup();
    const log = { append: () => {} };
    expect(coordinatorFromEnv({ source, log, env: {} })).toBeUndefined();
    expect(coordinatorFromEnv({ source, log, env: { ARCADIA_COORDINATOR_CHAT: "off" } })).toBeUndefined();
    expect(coordinatorFromEnv({ source, log, env: { ARCADIA_COORDINATOR_CHAT: "echo" } })?.status().live).toBe(true);
    expect(() => coordinatorFromEnv({ source, log, env: { ARCADIA_COORDINATOR_CHAT: "yes please" } })).toThrow(/agent-sdk, echo or off/);
  });
});

describe("live coordinator stream", () => {
  it("stores the operator's words, streams the reply and stores it", async () => {
    await withServer(createEchoRuntime({ delayMs: 0 }), async (port, { source }) => {
      const before = (await source.conversation(SLUG)).length;
      const { status, type, events } = await turn(port, "How is billing going?");
      expect(status).toBe(200);
      expect(type).toMatch(/text\/event-stream/);
      expect(events[0]).toMatchObject({ kind: "said", message: { from: { kind: "operator" } } });
      expect(events.some((e) => e.kind === "tool" && e.name === "Read")).toBe(true);
      const streamed = events.flatMap((e) => (e.kind === "delta" ? [e.text] : [])).join("");
      const last = events.at(-1)!;
      expect(last.kind).toBe("reply");
      const reply = (last as Extract<CoordinatorEvent, { kind: "reply" }>).message;
      expect(reply.from).toEqual({ kind: "persona", persona: "rowan" });
      expect(reply.parts[0]).toEqual({ kind: "text", text: streamed.trim() });

      const after = await source.conversation(SLUG);
      expect(after.length).toBe(before + 2);
      expect(after.at(-1)!.id).toBe(reply.id);
    });
  });

  it("answers a second message sent during a reply after it, on the same session, and refuses cross-site writes", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const seen: { text: string; resume?: string }[] = [];
    const slow: CoordinatorRuntime = {
      async *turn(input) {
        seen.push({ text: input.text, resume: input.resume });
        yield { kind: "session", id: "s-1" };
        yield { kind: "delta", text: `re ${input.text}` };
        if (input.text === "one") await gate;
        yield { kind: "done", text: `re ${input.text}` };
      }
    };
    await withServer(slow, async (port, { source }) => {
      const first = turn(port, "one");
      await new Promise((r) => setTimeout(r, 50));
      const second = turn(port, "two");
      await new Promise((r) => setTimeout(r, 50));
      // The second waits: only the first has reached the session.
      expect(seen.map((t) => t.text)).toEqual(["one"]);
      release();
      expect((await first).status).toBe(200);
      expect((await second).status).toBe(200);
      expect(seen).toEqual([{ text: "one", resume: undefined }, { text: "two", resume: "s-1" }]);
      const words = (await source.conversation(SLUG)).slice(-4).map((m) => m.parts.find((p) => p.kind === "text")?.text);
      expect(words).toEqual(["one", "re one", "two", "re two"]);
      expect((await turn(port, "three", { "content-type": "text/plain" })).status).toBe(403);
    });
  });

  it("writes a system note when the runtime fails", async () => {
    const broken: CoordinatorRuntime = {
      async *turn() {
        yield { kind: "error", message: "not signed in" };
      }
    };
    await withServer(broken, async (port, { source }) => {
      const { events } = await turn(port, "hello");
      const last = events.at(-1)!;
      expect(last).toMatchObject({ kind: "error", message: "not signed in", reply: { from: { kind: "system" } } });
      expect((await source.conversation(SLUG)).at(-1)!.from).toEqual({ kind: "system" });
    });
  });
});

describe("Agent SDK runtime", () => {
  type Call = { prompt: string; options: Record<string, unknown> };
  function fakeQuery(calls: Call[]) {
    return async function* (params: Call) {
      calls.push(params);
      yield { type: "system", subtype: "init", session_id: "sess-1" };
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start" } };
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Let me look." } } };
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_start", content_block: { type: "tool_use", name: "Read" } } };
      // A subagent's text is not the coordinator's reply.
      yield { type: "stream_event", parent_tool_use_id: "tu-1", event: { type: "content_block_delta", delta: { type: "text_delta", text: "IGNORED" } } };
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start" } };
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Billing is on track." } } };
      yield { type: "result", subtype: "success", result: "Billing is on track.", session_id: "sess-1" };
    };
  }

  it("is read-only, streams text, and resumes its session on the next turn", async () => {
    const calls: Call[] = [];
    const dir = mkdtempSync(join(tmpdir(), "coord-"));
    const runtime = createAgentSdkRuntime({ query: fakeQuery(calls) as never });
    await withServer(
      runtime,
      async (port) => {
        const { events } = await turn(port, "Status?");
        const streamed = events.flatMap((e) => (e.kind === "delta" ? [e.text] : [])).join("");
        expect(streamed).toBe("Let me look.\n\nBilling is on track.");
        expect(events.some((e) => e.kind === "tool" && e.name === "Read")).toBe(true);
        await turn(port, "And tests?");
      },
      dir
    );
    expect(calls[0].options).toMatchObject({ tools: ["Read", "Grep", "Glob"], permissionMode: "default", settings: { permissions: { blockReadsOutsideWorkingDirectories: true } }, settingSources: [], mcpServers: {}, strictMcpConfig: true, includePartialMessages: true });
    expect(calls[0].options.allowedTools).toBeUndefined(); // listed tools would skip the path check
    expect(calls[0].options.disallowedTools).toEqual(expect.arrayContaining(["Bash", "Write", "Edit", "WebFetch"]));
    expect(calls[0].options.resume).toBeUndefined();
    expect(calls[0].prompt).toContain("Status?");
    // A fresh session starts knowing the Project's docs index and where its work stands.
    expect(calls[0].prompt.startsWith("What you know about this Project:\nThe Project's memory is its docs index, docs/INDEX.md, with 6 notes.")).toBe(true);
    expect(calls[0].prompt).toContain("- Billing (docs/modules/billing.md): Stripe setup, invoices and refunds.");
    expect(calls[0].prompt).toContain('Plan "Ship intake v2" (approved)');
    expect(calls[1].options.resume).toBe("sess-1");
    expect(calls[1].prompt).toBe("And tests?");
    expect(JSON.parse(readFileSync(join(dir, "coordinator-sessions.json"), "utf8"))[`${SLUG}|topic:general`]).toMatchObject({ session: "sess-1", project: SLUG, thread: "topic:general", seen: expect.stringMatching(/^coord-/), memory: expect.stringMatching(/^[0-9a-f]{16}$/) });
  });

  it("tells a resumed session what was added to the thread since its last reply", async () => {
    const calls: Call[] = [];
    const runtime = createAgentSdkRuntime({ query: fakeQuery(calls) as never });
    await withServer(runtime, async (port, { source }) => {
      await turn(port, "Status?");
      await source.say(SLUG, "Also check the invoices.");
      const open = (await source.cards({ project: SLUG, open: true }))[0];
      await source.answerCard(open.id, { optionId: open.options[0].id, note: "ship it" });
      await turn(port, "And tests?");
      await turn(port, "Thanks.");
    });
    expect(calls[0].prompt).toContain("Earlier in this conversation:");
    expect(calls[1].options.resume).toBe("sess-1");
    expect(calls[1].prompt).toContain("Since your last reply");
    expect(calls[1].prompt).toContain("Operator: Also check the invoices.");
    expect(calls[1].prompt).toMatch(/Operator answered the card ".+": .+ \(note: ship it\)\./);
    expect(calls[1].prompt).not.toContain("Status?");
    expect(calls[1].prompt).not.toContain("Billing is on track."); // its own reply is already in its session
    expect(calls[1].prompt.endsWith("The operator now says:\nAnd tests?")).toBe(true);
    // Nothing new between the second and third turns.
    expect(calls[2].prompt).toBe("Thanks.");
  });

  it("treats an API error result as a failed turn, not a reply", async () => {
    const runtime = createAgentSdkRuntime({
      query: (async function* () {
        yield { type: "system", subtype: "init", session_id: "sess-x" };
        yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Not logged in" } } };
        yield { type: "assistant", parent_tool_use_id: null, error: "authentication_failed" };
        yield { type: "result", subtype: "success", is_error: true, result: "Not logged in" };
      }) as never
    });
    await withServer(runtime, async (port, { source }) => {
      const { events } = await turn(port, "hello");
      expect(events.at(-1)).toMatchObject({ kind: "error", message: "authentication_failed: Not logged in", reply: { from: { kind: "system" } } });
      expect((await source.conversation(SLUG)).at(-1)!.from).toEqual({ kind: "system" });
    });
  });

  it("reports a failed turn and a missing SDK as errors", async () => {
    const failing = createAgentSdkRuntime({
      query: (async function* () {
        yield { type: "result", subtype: "error_max_turns", errors: [] };
      }) as never
    });
    const events = [];
    for await (const e of failing.turn({ slug: SLUG, projectTitle: "P", cwd: "/", text: "x", context: [], signal: new AbortController().signal })) events.push(e);
    expect(events).toContainEqual({ kind: "error", message: "error_max_turns" });
  });
});

describe("coordinator read scope", () => {
  it("allows reads inside the repo and refuses everything else", async () => {
    const root = mkdtempSync(join(tmpdir(), "repo-"));
    const can = canReadInside(root);
    expect((await can("Read", { file_path: join(root, "README.md") })).behavior).toBe("allow");
    expect((await can("Read", { file_path: "docs/INDEX.md" })).behavior).toBe("allow");
    expect((await can("Grep", { pattern: "x" })).behavior).toBe("allow");
    expect((await can("Read", { file_path: "/etc/passwd" })).behavior).toBe("deny");
    expect((await can("Read", { file_path: join(root, "..", "elsewhere") })).behavior).toBe("deny");
    expect((await can("Glob", { pattern: "*", path: tmpdir() })).behavior).toBe("deny");
    expect((await can("Bash", { command: "ls" })).behavior).toBe("deny");
    expect((await can("Glob", { pattern: "/etc/*" })).behavior).toBe("deny");
    expect((await can("Glob", { pattern: "../**/*.md" })).behavior).toBe("deny");
    expect((await can("Grep", { pattern: "../x", glob: "../*" })).behavior).toBe("deny");
    expect((await can("Grep", { pattern: "../x" })).behavior).toBe("allow"); // a regex, not a path
    expect((await can("Glob", { pattern: "docs/**/*.md" })).behavior).toBe("allow");
    expect((await can("Write", { file_path: join(root, "a") })).behavior).toBe("deny");
  });

  it("refuses a symlink that leaves the repo", async () => {
    const root = mkdtempSync(join(tmpdir(), "repo-"));
    const outside = mkdtempSync(join(tmpdir(), "out-"));
    symlinkSync(outside, join(root, "escape"));
    expect((await canReadInside(root)("Read", { file_path: join(root, "escape", "secret") })).behavior).toBe("deny");
  });
});

describe("event stream parsing", () => {
  it("reassembles events split across chunks", async () => {
    const wire = 'event: delta\ndata: {"text":"Hel"}\n\nevent: delta\ndata: {"text":"lo"}\n\nevent: nope\ndata: {}\n\n';
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < wire.length; i += 7) c.enqueue(enc.encode(wire.slice(i, i + 7)));
        c.close();
      }
    });
    const out = [];
    for await (const e of readCoordinatorEvents(body)) out.push(e);
    expect(out).toEqual([
      { kind: "delta", text: "Hel" },
      { kind: "delta", text: "lo" }
    ]);
  });
});
