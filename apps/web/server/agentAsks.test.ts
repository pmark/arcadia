import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import type { AgentAskPendingItem } from "../../../src/commands/agentAsk.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { ASK_CARD_PREFIX, createAskCards, recentAsks, waitingAsks, type AskSettler } from "./agentAsks.ts";
import { createLoopSource } from "./loopSource.ts";

const NOW = new Date("2026-12-28T15:00:00Z");

const ask = (id: string, createdAt: string, over: Partial<AgentAskPendingItem> = {}): AgentAskPendingItem => ({
  proposalId: id,
  requestId: `request-${id}`,
  project: "arcadia",
  intent: "plan",
  desiredResult: `Add the ${id} skill family`,
  rationale: "So the app can launch and grow.",
  requestedAuthority: "propose",
  gateQuestion: null,
  options: [],
  requiredDecisions: [],
  effects: ["create plan"],
  createdAt,
  ...over
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "arcadia-operator-asks-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function setUp(pending: AgentAskPendingItem[], settle: AskSettler = async () => {}) {
  const api = new LoopApi(join(root, "state"));
  const asks = createAskCards({ read: () => pending, settle, now: () => NOW });
  const source = asks.source(createLoopSource(asks.api(api), { conversationsDir: join(root, "conversations") }));
  return { api, source, asks };
}

it("keeps only recent Asks that wait for a choice, newest first, so an old backlog doesn't flood Focus", () => {
  const old = ask("agentask_old", "2026-09-03T10:00:00Z");
  const items = Array.from({ length: 25 }, (_, i) => ask(`agentask_${String(i).padStart(2, "0")}`, `2026-12-${String(1 + i).padStart(2, "0")}T00:00:00Z`));
  const log = ask("agentask_log", "2026-12-27T00:00:00Z", { intent: "log" });
  const done = ask("agentask_done", "2026-12-27T00:00:00Z", { intent: "complete" });
  const inline = ask("agentask_auto", "2026-12-27T00:00:00Z", { intent: "auto" });
  const kept = recentAsks([old, log, done, inline, ...items], NOW, 30);
  expect(kept).toHaveLength(20);
  expect(kept[0].proposalId).toBe("agentask_auto");
  expect(kept.some((k) => ["agentask_old", "agentask_log", "agentask_done"].includes(k.proposalId))).toBe(false);
});

// Found 2026-12-31: 44 of 65 "needs you" cards were proposals whose Accept changes nothing.
it("leaves out a proposal that asks nothing, and keeps one that asks a question", () => {
  const at = "2026-12-27T00:00:00Z";
  const note = ask("agentask_note", at, { intent: "proposal", effects: ["create proposal"] });
  const question = ask("agentask_question", at, { intent: "proposal", gateQuestion: "Which one?" });
  const choice = ask("agentask_choice", at, { intent: "proposal", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] as never });
  const decision = ask("agentask_needs_decision", at, { intent: "proposal", requiredDecisions: ["scope"] as never });
  const ids = (env: NodeJS.ProcessEnv) => waitingAsks([note, question, choice, decision], NOW, 30, env).map((item) => item.proposalId);
  expect(ids({})).toEqual(["agentask_question", "agentask_choice", "agentask_needs_decision"]);
  expect(ids({ ARCADIA_OPERATOR_ASKS: "all" })).toContain("agentask_note");
});

it("shows an inline Ask (intent auto), and a Project's own Asks even when others fill the portfolio's twenty", async () => {
  const others = Array.from({ length: 22 }, (_, i) => ask(`agentask_p${i}`, `2026-12-27T${String(i).padStart(2, "0")}:00:00Z`, { project: "ppn" }));
  const inline = ask("agentask_inline", "2026-12-20T00:00:00Z", { intent: "auto", project: "midi-opener" });
  const { source } = setUp([...others, inline]);
  // Twenty per Project: ppn's newest twenty and midi-opener's one.
  expect(await source.cards({ open: true })).toHaveLength(21);
  expect((await source.cards({ project: "midi-opener", open: true })).map((c) => c.id)).toEqual([`${ASK_CARD_PREFIX}agentask_inline`]);
});

it("says what is left to do when a settle applied but didn't finish, and drops a stale card when the workspace can't be read", async () => {
  let readable = true;
  const pending = [ask("agentask_r", "2026-12-20T00:00:00Z")];
  const api = new LoopApi(join(root, "state"));
  let at = NOW.getTime();
  const asks = createAskCards({
    read: () => { if (!readable) throw new Error("locked"); return pending; },
    settle: async () => ({ reason: "the queue sync failed", remedy: "Run `arcadia docs sync`." }),
    now: () => new Date(at)
  });
  const source = asks.source(createLoopSource(asks.api(api), { conversationsDir: join(root, "conversations") }));
  await expect(source.answerCard(`${ASK_CARD_PREFIX}agentask_r`, { optionId: "accept" })).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/Accept was recorded, but it didn't finish: the queue sync failed Run `arcadia docs sync`\./) });
  expect(asks.settling()).toBe(0);
  readable = false;
  at += 60_000;
  expect(await source.cards({ open: true })).toEqual([]);
});

it("shows a pending Ask as an open card that turns the weather amber", async () => {
  const pending = [ask("agentask_874164f9065017528d", "2026-12-16T20:33:00Z")];
  const { source } = setUp(pending);
  const cards = await ROUTES.cards.call(source, {}, new URLSearchParams("open=true")) as { id: string; options: { id: string }[]; project: string }[];
  expect(cards).toEqual([expect.objectContaining({ id: `${ASK_CARD_PREFIX}agentask_874164f9065017528d`, project: "arcadia" })]);
  expect(cards[0].options.map((o) => o.id)).toEqual(["accept", "reject"]);
  const weather = await source.weather();
  expect(weather.health).toBe("attention");
  expect(weather.line).toBe("1 card waits for you.");
});

it("settles the Ask on Accept, and the card is gone afterwards", async () => {
  const pending = [ask("agentask_a", "2026-12-20T00:00:00Z")];
  const calls: string[] = [];
  const { source } = setUp(pending, async (item, disposition) => {
    calls.push(`${item.proposalId}:${disposition}`);
    pending.splice(0, pending.length);
  });
  const answered = await source.answerCard(`${ASK_CARD_PREFIX}agentask_a`, { optionId: "accept" });
  expect(answered.answer).toMatchObject({ optionId: "accept", by: "operator" });
  expect(calls).toEqual(["agentask_a:accepted"]);
  expect(await source.cards({ open: true })).toEqual([]);
});

it("keeps the card while its settle runs, even when a reread no longer lists the Ask", async () => {
  const pending = [ask("agentask_s", "2026-12-20T00:00:00Z")];
  let release!: () => void;
  let at = NOW.getTime();
  const api = new LoopApi(join(root, "state"));
  const asks = createAskCards({
    read: () => pending,
    settle: () => new Promise((done) => { pending.splice(0, pending.length); release = () => done(null); }),
    now: () => new Date(at)
  });
  const source = asks.source(createLoopSource(asks.api(api), { conversationsDir: join(root, "conversations") }));
  const pressed = source.answerCard(`${ASK_CARD_PREFIX}agentask_s`, { optionId: "reject" });
  at += 60_000;
  expect((await source.cards({ open: true })).map((c) => c.id)).toEqual([`${ASK_CARD_PREFIX}agentask_s`]);
  release();
  await pressed;
  expect(await source.cards({ open: true })).toEqual([]);
});

it("refuses a choice other than Accept or Reject, and reports a refused settlement without hiding the card", async () => {
  const pending = [ask("agentask_b", "2026-12-20T00:00:00Z")];
  const { source } = setUp(pending, async () => {
    throw new Error("VALIDATION_ERROR: Agent Ask preview fingerprint is stale.");
  });
  const id = `${ASK_CARD_PREFIX}agentask_b`;
  await expect(source.answerCard(id, { optionId: "later" })).rejects.toMatchObject({ code: "invalid" });
  await expect(source.answerCard(id, { optionId: "reject" })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("fingerprint is stale") });
  expect((await source.cards({ open: true })).map((c) => c.id)).toEqual([id]);
});

it("shows no Ask cards when the workspace can't be read, and leaves loop cards alone", async () => {
  const api = new LoopApi(join(root, "state"));
  const asks = createAskCards({ read: () => { throw new Error("no workspace"); }, settle: async () => {}, now: () => NOW });
  const source = asks.source(createLoopSource(asks.api(api), { conversationsDir: join(root, "conversations") }));
  expect(await source.cards({ open: true })).toEqual([]);
  await expect(source.answerCard("card-missing", { optionId: "x" })).rejects.toMatchObject({ code: "not_found" });
});

it("shows the last list while a slow read runs, asks for it once, and drops an Ask settled meanwhile", async () => {
  const first = ask("agentask_one", "2026-12-20T00:00:00Z");
  const second = ask("agentask_two", "2026-12-21T00:00:00Z");
  const ids = (cards: { id: string }[]) => cards.map((card) => card.id.slice(ASK_CARD_PREFIX.length)).sort();
  let at = NOW.getTime();
  let reads = 0;
  let list: AgentAskPendingItem[] | Promise<AgentAskPendingItem[]> = [first];
  const api = new LoopApi(join(root, "state"));
  const asks = createAskCards({ read: () => { reads += 1; return list; }, settle: async () => {}, now: () => new Date(at) });
  const source = asks.source(createLoopSource(asks.api(api), { conversationsDir: join(root, "conversations") }));
  expect(ids(await source.cards({ open: true }))).toEqual(["agentask_one"]);
  at += 60_000;
  let finish!: (items: AgentAskPendingItem[]) => void;
  list = new Promise((done) => { finish = done; });
  const [cards, weather] = await Promise.all([source.cards({ open: true }), source.weather()]);
  expect(ids(cards)).toEqual(["agentask_one"]);
  expect(weather.health).toBe("attention");
  expect(reads).toBe(2);
  // Settled while the slow read, begun before it, still holds it.
  await source.answerCard(`${ASK_CARD_PREFIX}agentask_one`, { optionId: "accept" });
  expect(asks.cards()).toEqual([]);
  list = [second];
  finish([first, second]);
  await vi.waitFor(() => expect(ids(asks.cards())).toEqual(["agentask_two"]));
  expect(reads).toBe(3);
});
