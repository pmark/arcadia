import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConversationMessage, OperatorSource } from "../src/contract/operator.ts";
import type { ThreadEvent } from "../src/contract/threads.ts";
import { replayRoutes } from "./routeReplay.ts";
import type { ThreadClassifier } from "./threadRoute.ts";

const at = (min: number) => new Date(Date.UTC(2027, 0, 1, 0, min)).toISOString();
const word = "invented-utterance";
const topic = "topic:notices";

function fixture(count: number) {
  const messages: ConversationMessage[] = Array.from({ length: count }, (_, i) => ({
    id: `example-${i}`, from: { kind: "operator" }, project: "orchard", at: at(i + 1),
    parts: [{ kind: "text", text: `${word} ${i}` }]
  }));
  const source = {
    portfolio: async () => ({ projects: [{ slug: "orchard", title: "Orchard" }, { slug: "meadow", title: "Meadow" }] }),
    board: async () => ({ steps: [] }),
    conversation: async (slug: string) => slug === "orchard" ? messages : [],
    project: async () => ({ tasks: [] }),
    cards: async () => []
  } as unknown as OperatorSource;
  const events: ThreadEvent[] = [
    { kind: "topic", project: "orchard", key: topic, title: "Garden notices", at: at(0) },
    ...messages.map((m): ThreadEvent => ({ kind: "move", project: "orchard", at: at(count + 1), messageId: m.id, to: topic }))
  ];
  return { source, events, messages, last: 300 };
}

describe("route replay", () => {
  it("uses the live routers, excludes future corrections and reports aggregate-only totals and costs", async () => {
    const data = fixture(4);
    data.events.pop(); // Score the unchanged placement too, with its weaker label visible.
    const result = await replayRoutes({
      ...data, model: "haiku",
      projectClassifier: (cost) => vi.fn(async ({ text }) => {
        cost(0.002);
        return { slug: text.endsWith("1") ? "meadow" : "orchard", code: null, sure: !text.endsWith("2") };
      }),
      threadClassifier: (cost) => vi.fn<ThreadClassifier>(async ({ text, candidates, corrections }) => {
        expect(candidates.map((c) => c.key)).toContain(topic);
        expect(corrections).toEqual([]);
        cost(0.001);
        return { key: /[13]$/.test(text) ? "topic:general" : topic, sure: !text.endsWith("2") };
      })
    });
    expect(result.projects).toMatchObject({ scored: 4, rightPct: 50, wrongButSurePct: 25, askedPct: 25, costPerMessageUsd: 0.002, modelCalls: 4 });
    expect(result.threads).toMatchObject({ scored: 4, right: 2, wrongButSure: 1, asked: 1, costPerMessageUsd: 0.001, modelCalls: 4, manuallyMoved: 3 });
    expect(result.passes).toBe(false);
    expect(result.fixTrial).toMatchObject({ projects: { asked: 4, wrongButSure: 0 }, threads: { asked: 4, wrongButSure: 0 } });
    for (const secret of [word, data.messages[0].id, "orchard", topic, "Garden notices"]) {
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  it.each([[20, 17, false], [40, 34, true], [40, 33, false]])("scores %i with %i correct and one wrong-but-sure", async (total, right, passes) => {
    let projectCalls = 0;
    let threadCalls = 0;
    const result = await replayRoutes({
      ...fixture(total), model: "haiku",
      projectClassifier: () => async () => {
        const i = projectCalls++;
        return { slug: i < right ? "orchard" : "meadow", code: null, sure: i <= right };
      },
      threadClassifier: () => async () => {
        const i = threadCalls++;
        return { key: i < right ? topic : "topic:general", sure: i <= right };
      }
    });
    expect(result.projects).toMatchObject({ right, wrongButSure: 1, costPerMessageUsd: null });
    expect(result.threads).toMatchObject({ right, wrongButSure: 1, costPerMessageUsd: null });
    expect(result.passes).toBe(passes);
    expect(result.fixTrial === undefined).toBe(passes);
    expect(projectCalls).toBe(total);
    expect(threadCalls).toBe(total);
  });

  it("keeps asking when the model fails or did not run", async () => {
    const result = await replayRoutes({ ...fixture(1), events: [], model: "haiku", projectClassifier: () => async () => null });
    expect(result.projects).toMatchObject({ modelCalls: 1, modelFailures: 1, asked: 1, costPerMessageUsd: null });
    expect(result.threads).toMatchObject({ scored: 1, manuallyMoved: 0, rightPct: 0, askedPct: 100, costPerMessageUsd: 0 });
    expect(result.passes).toBe(false);
  });

  it("never counts a Project name mentioned in passing as sure, and lets the model decide", async () => {
    const data = fixture(1);
    data.messages[0].parts = [{ kind: "text", text: "Follow up about the box from Meadow" }];
    const result = await replayRoutes(data);
    expect(result.projects).toMatchObject({ wrongButSure: 0, asked: 1, modelCalls: 0 });
    const withModel = await replayRoutes({ ...data, model: "haiku", projectClassifier: () => async () => ({ slug: "orchard", code: null, sure: true }) });
    expect(withModel.projects).toMatchObject({ right: 1, wrongButSure: 0, modelCalls: 1 });
  });

  it("leaves the input directory and ledger untouched and removes the snapshot", () => {
    const dir = mkdtempSync(join(tmpdir(), "route-replay-test-"));
    try {
      const live = join(dir, "loop");
      const ledger = join(live, "operators", "operator", "threads.jsonl");
      const scratch = join(dir, "tmp");
      const out = join(dir, "score.json");
      mkdirSync(join(live, "projects"), { recursive: true });
      mkdirSync(join(live, "operators", "operator"), { recursive: true });
      mkdirSync(scratch);
      writeFileSync(ledger, '{"torn":"invented ledger text"\n');
      const cli = fileURLToPath(new URL("./routeReplay.ts", import.meta.url));
      const output = execFileSync(process.execPath, ["--import", "tsx", cli, live, "--json", out], {
        env: { ...process.env, TMPDIR: scratch }, encoding: "utf8"
      });
      expect(JSON.parse(output)).toMatchObject({ window: 0, passes: false });
      expect(readFileSync(out, "utf8")).toBe(output);
      expect(readFileSync(ledger, "utf8")).toBe('{"torn":"invented ledger text"\n');
      expect(readdirSync(live).sort()).toEqual(["operators", "projects"]);
      expect(readdirSync(scratch).filter((name) => name.startsWith("route-replay-"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
