/**
 * Asking about something: pictures held then kept in the workspace asset
 * store, the item's context read from the records, the ask router, and the
 * coordinator's step rewrite.
 */
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { checkTurnInput } from "../src/contract/ask.ts";
import { readCoordinatorEvents, type CoordinatorEvent } from "../src/contract/coordinator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorRuntime, type CoordinatorTurnInput } from "./coordinator.ts";
import { createCoordinatorActions, parseInstructionLines } from "./coordinatorActions.ts";
import { createAgentSdkClassifier, createAgentSdkRuntime, withAbout } from "./agentSdkRuntime.ts";
import { createAskRouter, parseGuess, type RouteClassifier } from "./askRoute.ts";
import { createPictureStore, sniffPicture } from "./pictures.ts";
import { operatorAppHandler } from "./host.ts";
import { workspaceAssetReader } from "./workspaceAssets.ts";

/** A 1x1 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const NOW = () => new Date("2026-12-11T19:00:00Z");

function capture(): { runtime: CoordinatorRuntime; turns: CoordinatorTurnInput[] } {
  const turns: CoordinatorTurnInput[] = [];
  return {
    turns,
    runtime: {
      async *turn(input) {
        turns.push(input);
        await new Promise((r) => setTimeout(r, 30));
        yield { kind: "delta", text: "Seen." };
        yield { kind: "done", text: "Seen." };
      }
    }
  };
}

async function serve(fn: (base: string, s: { source: ReturnType<typeof createFixtureSource>; turns: CoordinatorTurnInput[]; assets: string }) => Promise<void>) {
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (f) => (append = f) });
  const assets = mkdtempSync(join(tmpdir(), "assets-"));
  const pictures = createPictureStore({ assetsDir: assets, now: NOW });
  const { runtime, turns } = capture();
  const coordinator = createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime, pictures });
  const askRouter = createAskRouter({ source, held: (id) => pictures.held(id) });
  const server = createServer(operatorAppHandler({ source, coordinator, pictures, askRouter, assets: workspaceAssetReader(assets), distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`, { source, turns, assets });
  } finally {
    server.close();
  }
}

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function stream(base: string, slug: string, body: unknown) {
  const res = await fetch(`${base}/projects/${slug}/conversation/stream`, json(body));
  const events: CoordinatorEvent[] = [];
  if (res.ok && res.body) for await (const ev of readCoordinatorEvents(res.body)) events.push(ev);
  return { status: res.status, events, body: res.ok ? null : await res.json() };
}

describe("pictures", () => {
  it("takes only real raster pictures of the claimed type", () => {
    const store = createPictureStore();
    expect(sniffPicture(PNG)).toBe("image/png");
    expect(() => store.hold("image/svg+xml", Buffer.from("<svg/>"))).toThrow(/PNG, JPEG/);
    expect(() => store.hold("image/jpeg", PNG)).toThrow(/isn't the kind of picture/);
    expect(() => store.hold("image/png", Buffer.from("not a picture"))).toThrow(/isn't the kind/);
    const held = store.hold("image/png", PNG);
    expect(held).toMatchObject({ type: "image/png", bytes: PNG.length });
    expect(held.id).toMatch(/^[0-9a-f]{32}$/);
  });

  it("keeps a sent picture in the Project's workspace asset store, named by its content", () => {
    const dir = mkdtempSync(join(tmpdir(), "assets-"));
    const store = createPictureStore({ assetsDir: dir, now: NOW });
    const a = store.keep("ppn", store.hold("image/png", PNG).id);
    const b = store.keep("ppn", store.hold("image/png", PNG).id);
    expect(a.key).toMatch(/^chat\/2026-12-11\/[0-9a-f]{16}\.png$/);
    expect(b.key).toBe(a.key);
    expect(readFileSync(join(dir, "ppn", a.key))).toEqual(PNG);
    expect(workspaceAssetReader(dir).read("ppn", a.key)?.type).toBe("image/png");
    expect(() => store.keep("ppn", "0".repeat(32))).toThrow(/expired|never added/);
  });
});

describe("asking about an item, over HTTP", () => {
  it("holds a picture, then sends it with the step to the coordinator, read from the board", async () => {
    await serve(async (base, { source, turns, assets }) => {
      const status = await (await fetch(`${base}/coordinator`)).json();
      expect(status).toMatchObject({ live: true, pictures: true, route: true });

      const held = await (await fetch(`${base}/pictures`, json({ type: "image/png", data: PNG.toString("base64") }))).json();
      expect(held.id).toMatch(/^[0-9a-f]{32}$/);

      const { events } = await stream(base, "ppn", { text: "I don't see any logs here", about: { kind: "step", code: "PPN-2", at: 1 }, pictures: [held.id] });
      expect(events.at(-1)?.kind).toBe("reply");
      const t = turns[0];
      expect(t.about?.[0]).toContain('Focus Board step PPN-2, "Check the nightly cleanup job ran"');
      expect(t.about?.join("\n")).toContain("2. Go to Workers, then the outbox worker, then Logs.  <- the operator is on this one");
      expect(t.about?.join("\n")).toContain("text to copy: retention: deleted");
      expect(t.pictures?.[0]).toMatchObject({ type: "image/png", data: PNG.toString("base64"), ref: expect.stringMatching(/^asset:ppn\/chat\/2026-12-11\/[0-9a-f]{16}\.png$/) });

      const said = (await source.conversation("ppn")).find((m) => m.from.kind === "operator" && m.parts.some((p) => p.kind === "picture"))!;
      expect(said.parts).toEqual([
        { kind: "text", text: "I don't see any logs here" },
        { kind: "about", about: { kind: "step", code: "PPN-2", at: 1 } },
        { kind: "picture", project: "ppn", key: expect.stringMatching(/^chat\//), type: "image/png", alt: expect.stringContaining("asset:ppn/chat/") }
      ]);
      const key = (said.parts[2] as { key: string }).key;
      expect(existsSync(join(assets, "ppn", key))).toBe(true);
      const served = await fetch(`${base}/assets/ppn/${key}`);
      expect(served.headers.get("content-type")).toBe("image/png");
    });
  });

  it("refuses an item from another Project, an unknown picture, and a bad body", async () => {
    await serve(async (base) => {
      expect((await stream(base, "arcadia", { text: "hm", about: { kind: "step", code: "PPN-2" } })).status).toBe(400);
      expect((await stream(base, "ppn", { text: "hm", pictures: ["f".repeat(32)] })).status).toBe(404);
      expect((await stream(base, "ppn", { text: "hm", pictures: ["../../etc/passwd"] })).status).toBe(400);
      expect((await stream(base, "ppn", { text: "hm", about: { kind: "plan", id: "x" } })).status).toBe(400);
      expect((await fetch(`${base}/pictures`, json({ type: "image/png", data: "bm90IGEgcGljdHVyZQ==" }))).status).toBe(400);
    });
  });

  it("runs one turn per Project at a time, even while the item is being read: the second waits and is answered after", async () => {
    await serve(async (base, { turns }) => {
      const body = { text: "hm", about: { kind: "step", code: "PPN-2" } };
      const [a, b] = await Promise.all([stream(base, "ppn", body), stream(base, "ppn", { ...body, text: "and then" })]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(turns.map((t) => t.text).sort()).toEqual(["and then", "hm"]);
    });
  });

  it("gives a card's question, options and state", async () => {
    await serve(async (base, { source, turns }) => {
      const card = (await source.cards({ project: "ppn", open: true }))[0];
      await stream(base, "ppn", { text: "Which should I pick?", about: { kind: "card", id: card.id } });
      expect(turns[0].about?.[0]).toContain(`the card "${card.title}"`);
      expect(turns[0].about?.join("\n")).toContain("Still open.");
    });
  });
});

describe("the turn body", () => {
  it("checks the item and picture ids", () => {
    expect(checkTurnInput({ text: "hi" }, 100)).toEqual({ text: "hi" });
    expect(checkTurnInput({ text: "" }, 100)).toBe("text is required");
    expect(checkTurnInput({ text: "hi", about: { kind: "step", code: "PPN-2", at: 3 } }, 100)).toEqual({ text: "hi", about: { kind: "step", code: "PPN-2", at: 3 } });
    expect(checkTurnInput({ text: "hi", about: { kind: "step", code: "a b" } }, 100)).toMatch(/about must/);
    expect(checkTurnInput({ text: "hi", pictures: ["a".repeat(32)] }, 100)).toEqual({ text: "hi", pictures: ["a".repeat(32)] });
    expect(checkTurnInput({ text: "hi", pictures: Array(5).fill("a".repeat(32)) }, 100)).toMatch(/up to 4/);
  });
});

describe("working out the Project", () => {
  const router = (classify?: RouteClassifier) => createAskRouter({ source: createFixtureSource(), held: () => null, classify, mode: "auto" });

  it("takes a step code in the words without a model", async () => {
    const seen: string[] = [];
    const r = await router(async () => (seen.push("model"), null)).route({ text: "ppn-2 doesn't work", pictures: [] });
    expect(r).toEqual({ kind: "sure", slug: "ppn", about: { kind: "step", code: "PPN-2", at: 0 }, why: "You named PPN-2." });
    expect(seen).toEqual([]);
  });

  it("asks about one named Project, that one first, since a name can be said in passing", async () => {
    const source = createFixtureSource();
    const title = (await source.portfolio()).projects.find((p) => p.slug === "numbertrek")!.title;
    expect(await router().route({ text: `the ${title} page is blank`, pictures: [] })).toMatchObject({ kind: "ask", choices: [{ slug: "numbertrek" }, {}, {}, {}] });
  });

  it("asks one short question when nothing names it and there is no model", async () => {
    const r = await router().route({ text: "this looks wrong", pictures: [] });
    expect(r.kind).toBe("ask");
    if (r.kind === "ask") {
      expect(r.choices.length).toBeGreaterThanOrEqual(2);
      expect(r.choices.length).toBeLessThanOrEqual(4);
    }
  });

  it("trusts a sure model only on a real step or Project, and puts its guesses first otherwise", async () => {
    expect(await router(async () => ({ slug: null, code: "MO-2", sure: true })).route({ text: "this", pictures: [] })).toMatchObject({ kind: "sure", slug: "midi", about: { kind: "step", code: "MO-2" } });
    expect((await router(async () => ({ slug: "nope", code: "ZZ-9", sure: true })).route({ text: "this", pictures: [] })).kind).toBe("ask");
    const r = await router(async () => ({ slug: "midi", code: null, sure: false, maybe: ["midi", "NT-1"] })).route({ text: "this", pictures: [] });
    expect(r.kind === "ask" && r.choices.slice(0, 2).map((c) => c.about?.kind === "step" ? c.about.code : c.slug)).toEqual(["midi", "NT-1"]);
  });

  it("parses the classifier's reply", () => {
    expect(parseGuess('Sure. {"slug":"ppn","code":"PPN-2","sure":true,"maybe":["ppn"]}')).toEqual({ slug: "ppn", code: "PPN-2", sure: true, maybe: ["ppn"] });
    expect(parseGuess("no idea")).toBeNull();
  });

  it("runs the classifier with no tools and the pictures as image blocks", async () => {
    const calls: { prompt: unknown; options: Record<string, unknown> }[] = [];
    const blocks: unknown[] = [];
    const costs: number[] = [];
    const classify = createAgentSdkClassifier({
      onCost: (usd) => costs.push(usd),
      query: async function* (params: { prompt: unknown; options: Record<string, unknown> }) {
        calls.push(params);
        if (typeof params.prompt !== "string") {
          const it = (params.prompt as AsyncIterable<{ message: { content: unknown[] } }>)[Symbol.asyncIterator]();
          blocks.push(...(await it.next()).value.message.content);
        }
        yield { type: "result", subtype: "success", total_cost_usd: 0.002, result: '{"slug":"ppn","code":null,"sure":true}' };
      } as never
    });
    const guess = await classify({ text: "", pictures: [{ type: "image/png", bytes: PNG }], candidates: { projects: [{ slug: "ppn", title: "P" }], steps: [] } });
    expect(guess).toMatchObject({ slug: "ppn", sure: true });
    expect(calls[0].options).toMatchObject({ tools: [], maxTurns: 1, settingSources: [], mcpServers: {}, persistSession: false });
    expect(costs).toEqual([0.002]);
    expect(blocks[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
  });
});

describe("pictures reach the model", () => {
  it("sends image blocks before the words, holding the input open until the result", async () => {
    const seen: unknown[] = [];
    let closedBeforeResult = false;
    const runtime = createAgentSdkRuntime({
      query: async function* (params: { prompt: unknown }) {
        const it = (params.prompt as AsyncIterable<{ message: { content: unknown[] } }>)[Symbol.asyncIterator]();
        seen.push(...(await it.next()).value.message.content);
        // The input must not end before the result, or the SDK's callbacks lose their channel.
        const raced = await Promise.race([it.next().then(() => "ended"), new Promise((r) => setTimeout(() => r("open"), 20))]);
        closedBeforeResult = raced === "ended";
        yield { type: "result", subtype: "success", result: "I see the Cloudflare panel." };
      } as never
    });
    const events = [];
    for await (const ev of runtime.turn({ slug: "ppn", projectTitle: "P", cwd: tmpdir(), text: "Logs?", context: [], signal: new AbortController().signal, about: ["The operator is asking about step X."], pictures: [{ type: "image/png", data: PNG.toString("base64"), ref: "asset:ppn/chat/x.png" }] })) events.push(ev);
    expect(closedBeforeResult).toBe(false);
    expect(seen[0]).toMatchObject({ type: "image", source: { media_type: "image/png" } });
    expect((seen[1] as { text: string }).text).toContain("The operator is asking about step X.");
    expect(events.at(-1)).toEqual({ kind: "done", text: "I see the Cloudflare panel." });
  });

  it("frames the item and pictures before the operator's words", () => {
    expect(withAbout(undefined, undefined, "hi")).toBe("hi");
    const out = withAbout(["About step X."], ["asset:ppn/chat/a.png"], "help");
    expect(out).toMatch(/^What the operator is looking at[^\n]*\nAbout step X\.\nThey added a picture/);
    expect(out.endsWith("Their words:\nhelp")).toBe(true);
  });
});

describe("revise_step", () => {
  function verbsFor(stepCode?: string) {
    const source = createFixtureSource();
    const notes: ConversationMessage[] = [];
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "a.jsonl");
    const factory = createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls: {} as never, reviews: {} as never, allowedRepos: async () => [], logFile });
    const verbs = factory({ slug: "ppn", operatorWords: "this step is wrong", stepCode });
    return { source, notes, logFile, verb: verbs.find((v) => v.name === "revise_step") };
  }

  it("is offered only for the step being asked about", () => {
    expect(verbsFor().verb).toBeUndefined();
    expect(verbsFor("PPN-2").verb?.description).toContain("PPN-2");
  });

  it("rewrites the words, keeps the earlier ones, clears ticks, and notes it", async () => {
    const { source, notes, logFile, verb } = verbsFor("PPN-2");
    await source.markStep("PPN-2", { checked: [0] });
    const out = await verb!.run({
      why: "Workers Logs are off for this worker, so there is nothing to find yet.",
      instructions: "Wait for the fix that turns logs on, then open the dashboard | link: https://example.com/dashboard\nOpen Workers, the outbox worker, then Logs\nSearch for this | copy: retention: deleted"
    });
    expect(out).toMatch(/^Rewrote PPN-2/);
    const step = (await source.board()).steps.find((s) => s.code === "PPN-2")!;
    expect(step.instructions).toEqual([
      { text: "Wait for the fix that turns logs on, then open the dashboard", link: "https://example.com/dashboard" },
      { text: "Open Workers, the outbox worker, then Logs" },
      { text: "Search for this", command: "retention: deleted" }
    ]);
    expect(step.checked).toEqual([]);
    expect(step.revisions?.[0]).toMatchObject({ why: expect.stringContaining("Workers Logs"), instructions: expect.arrayContaining([expect.objectContaining({ text: "Go to Workers, then the outbox worker, then Logs." })]) });
    expect(notes.at(-1)?.parts[0]).toMatchObject({ kind: "text", text: expect.stringContaining("rewrote [PPN-2](#/p/ppn/thread/step%3APPN-2)") });
    expect(readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l).outcome)).toEqual(["attempt", "done"]);
  });

  it("refuses without a reason, and refuses http links", async () => {
    const { verb } = verbsFor("PPN-2");
    expect(await verb!.run({ title: "x" })).toMatch(/^Not done. why is required/);
    expect(await verb!.run({ why: "w", instructions: "Open it | link: http://example.com" })).toMatch(/https/);
  });

  it("parses instruction lines", () => {
    expect(parseInstructionLines("1. Open it | link: https://a.example\n- Copy | copy: npm test\n\nPlain")).toEqual([
      { text: "Open it", link: "https://a.example" },
      { text: "Copy", command: "npm test" },
      { text: "Plain" }
    ]);
  });
});
