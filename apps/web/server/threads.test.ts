import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { About, ConversationMessage } from "../src/contract/operator.ts";
import { readCoordinatorEvents } from "../src/contract/coordinator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, createEchoRuntime, type CoordinatorRuntime } from "./coordinator.ts";
import { createCoordinatorActions, type PullRequests } from "./coordinatorActions.ts";
import type { ReviewGate } from "./reviewGate.ts";
import { operatorAppHandler } from "./host.ts";

const SLUG = "ppn";
const GENERAL: About = { kind: "topic", id: "general" };

function chat(runtime: CoordinatorRuntime) {
  const log: ConversationMessage[] = [];
  const source = createFixtureSource();
  const coordinator = createCoordinatorChat({ source, log: { append: (m) => void log.push(m) }, runtime });
  return { source, coordinator, log };
}

async function turn(runtime: CoordinatorRuntime, body: { text: string; about?: About }) {
  const s = chat(runtime);
  const server = createServer(operatorAppHandler({ source: s.source, coordinator: s.coordinator, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/projects/${SLUG}/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.body) for await (const _ of readCoordinatorEvents(res.body)) void _;
    return s.log;
  } finally {
    server.close();
  }
}

const failing: CoordinatorRuntime = {
  async *turn() {
    yield { kind: "error", message: "model unavailable" };
  }
};

describe("the host writes about on what Rowan says", () => {
  it("puts the operator's words and Rowan's reply in the thread asked about", async () => {
    const taskId = (await createFixtureSource().project(SLUG)).tasks[0].id;
    const log = await turn(createEchoRuntime({ delayMs: 0 }), { text: "How is this going?", about: { kind: "task", id: taskId } });
    expect(log.map((m) => [m.from.kind, m.about])).toEqual([
      ["operator", { kind: "task", id: taskId }],
      ["persona", { kind: "task", id: taskId }]
    ]);
  });

  it("puts a turn that names nothing in General", async () => {
    const log = await turn(createEchoRuntime({ delayMs: 0 }), { text: "Anything new?" });
    expect(log.map((m) => m.about)).toEqual([GENERAL, GENERAL]);
  });

  it("puts a failed turn's note in the thread too", async () => {
    const log = await turn(failing, { text: "And this card?", about: { kind: "card", id: "card-ppn-email" } });
    expect(log.at(-1)).toMatchObject({ from: { kind: "system" }, about: { kind: "card", id: "card-ppn-email" } });
    expect(JSON.stringify(log.at(-1)!.parts)).toContain("couldn't answer");
  });

  it("puts a report on a task in that task's thread, its fallback note included", async () => {
    const s = chat(failing);
    expect(await s.coordinator.report(SLUG, { text: "Tell them", fallback: "It ended.", about: { kind: "task", id: "t-x" } })).toBe("fallback");
    expect(s.log.at(-1)).toMatchObject({ from: { kind: "system" }, about: { kind: "task", id: "t-x" } });
    const echo = chat(createEchoRuntime({ delayMs: 0 }));
    await echo.coordinator.report(SLUG, { text: "Tell them", fallback: "It ended.", about: { kind: "task", id: "t-y" } });
    expect(echo.log.at(-1)).toMatchObject({ from: { kind: "persona" }, about: { kind: "task", id: "t-y" } });
  });
});

describe("action notes know their thread", () => {
  const pulls: PullRequests = {
    read: async () => ({ state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "abc123", title: "Fix the typo" }),
    markReady: async () => {},
    merge: async () => {}
  };
  const passed = { state: "done" as const, receipt: { repo: "pmark/example", number: 3399, headSha: "abc123", verdict: "pass" as const, findings: [], skill: "code-review", setting: "auto", model: "sonnet", sessionId: "r", startedAt: "t0", endedAt: "t1" } };
  const reviews: ReviewGate = { status: () => passed, start: () => ({ state: "running", startedAt: "t0" }), republish: async () => true };

  function verbs(words: string, about?: About) {
    const notes: ConversationMessage[] = [];
    const source = createFixtureSource();
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
    const factory = createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls, reviews, allowedRepos: async () => ["pmark/example"], logFile, settleMs: 0 });
    const list = factory({ slug: SLUG, operatorWords: words, about });
    return { notes, source, run: (name: string, args: Record<string, unknown>) => list.find((v) => v.name === name)!.run(args) };
  }

  it("a merge note goes to the task that opened the pull request", async () => {
    const v = verbs("merge the typo fix please", GENERAL);
    expect(await v.run("merge_pull_request", { url: "https://github.com/pmark/example/pull/3399", quote: "merge the typo fix please" })).toMatch(/^Merged/);
    const owner = (await v.source.project(SLUG)).tasks.find((t) => t.pendingMerges?.includes("https://github.com/pmark/example/pull/3399"))!;
    expect(v.notes.at(-1)!.about).toEqual({ kind: "task", id: owner.id });
  });

  it("an answer goes to its card, a launch to its step", async () => {
    const v = verbs("short and warm, then launch PPN-1");
    await v.run("answer_card", { cardId: "card-ppn-email", optionId: "short", quote: "short and warm" });
    expect(v.notes.at(-1)!.about).toEqual({ kind: "card", id: "card-ppn-email" });
    await v.run("launch_step", { code: "PPN-1", quote: "launch PPN-1" });
    expect(v.notes.at(-1)!.about).toEqual({ kind: "step", code: "PPN-1" });
  });

  it("a note that names nothing joins the turn's thread", async () => {
    const v = verbs("turn auto mode on", { kind: "topic", id: "billing" });
    await v.run("set_auto_mode", { on: true, quote: "turn auto mode on" });
    expect(v.notes.at(-1)!.about).toEqual({ kind: "topic", id: "billing" });
  });
});
