import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { readCoordinatorEvents } from "../src/contract/coordinator.ts";
import { CATCH_UP_WORDS } from "../src/contract/speech.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorRuntime, type CoordinatorTurnInput } from "./coordinator.ts";
import { coordinatorBrief } from "./agentSdkRuntime.ts";
import { operatorAppHandler } from "./host.ts";
import { RECAP_BRIEF, isRecapAsk, recapSince } from "./tldr.ts";

const NOW = new Date("2026-03-06T16:00:00Z");
const msg = (at: string, text: string, from: ConversationMessage["from"] = { kind: "operator" }): ConversationMessage => ({ id: at, project: "garden", at, from, parts: [{ kind: "text", text }] });

describe("the recap ask", () => {
  it.each([CATCH_UP_WORDS, "catch me up", "Catch me up please.", "Recap", "recap?", "What did I miss?", "What's been happening", "please catch me up"])("%j is a recap", (text) => expect(isRecapAsk(text)).toBe(true));
  it.each(["Catch me up on the pricing thread", "recap the seed order", "TLDR", "", "what did I miss in the build"])("%j is an ordinary turn", (text) => expect(isRecapAsk(text)).toBe(false));
});

describe("the skill and the server carry one recap brief", () => {
  it("matches the text between the skill's markers", () => {
    const skill = readFileSync(join(import.meta.dirname, "../../../.agents/skills/arcadia-recap/SKILL.md"), "utf8");
    const match = skill.match(/<!-- recap-brief:start -->\n([\s\S]*?)\n<!-- recap-brief:end -->/);
    expect(match?.[1]).toBe(RECAP_BRIEF);
  });

  it("joins the coordinator's instructions only on a recap turn", () => {
    expect(coordinatorBrief("Garden Club", false, "recap")).toContain(RECAP_BRIEF);
    expect(coordinatorBrief("Garden Club", false, "tldr")).not.toContain(RECAP_BRIEF);
    expect(coordinatorBrief("Garden Club")).not.toContain("recap form");
  });
});

describe("the recap window", () => {
  it("is at least a week, back to when the operator was last active, and at most two", () => {
    expect(recapSince([], NOW).toISOString()).toBe("2026-02-27T16:00:00.000Z");
    // Active an hour ago: still the week's story.
    expect(recapSince([msg("2026-03-06T15:00:00Z", "hi")], NOW).toISOString()).toBe("2026-02-27T16:00:00.000Z");
    // Away ten days: back to their last word.
    expect(recapSince([msg("2026-02-24T08:00:00Z", "see you"), msg("2026-02-25T08:00:00Z", "done", { kind: "persona", persona: "rowan" })], NOW).toISOString()).toBe("2026-02-24T08:00:00.000Z");
    // Away a month: two weeks.
    expect(recapSince([msg("2026-02-01T08:00:00Z", "bye")], NOW).toISOString()).toBe("2026-02-20T16:00:00.000Z");
  });
});

describe("a recap turn through the coordinator", () => {
  it("hands the runtime the recap skin and the snapshot, with no verbs", async () => {
    const seen: CoordinatorTurnInput[] = [];
    const runtime: CoordinatorRuntime = {
      async *turn(input) {
        seen.push(input);
        yield { kind: "done", text: "This past week, about ten things moved." };
      }
    };
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const actions = () => [{ name: "merge" } as never];
    const coordinator = createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime, actions });
    const server = createServer(operatorAppHandler({ source, coordinator, distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as AddressInfo).port;
      const slug = (await source.portfolio()).projects[0].slug;
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/projects/${slug}/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: CATCH_UP_WORDS }) });
      expect(res.ok).toBe(true);
      for await (const _ of readCoordinatorEvents(res.body!)) void _;
    } finally {
      server.close();
    }
    expect(seen[0].skin).toBe("recap");
    expect(seen[0].actions).toBeUndefined();
    expect(seen[0].snapshot?.[0]).toMatch(/^Recap snapshot for /);
  });

  async function recapWith(triage: (since?: string) => Promise<unknown>): Promise<{ snapshot: string[]; asked: (string | undefined)[] }> {
    const seen: CoordinatorTurnInput[] = [];
    const asked: (string | undefined)[] = [];
    const runtime: CoordinatorRuntime = {
      async *turn(input) {
        seen.push(input);
        yield { kind: "done", text: "This past week, about ten things moved." };
      }
    };
    let append: (m: ConversationMessage) => void = () => {};
    const fixture = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const source = { ...fixture, triage: (since?: string) => { asked.push(since); return triage(since); } } as typeof fixture;
    const coordinator = createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime, actions: () => [] });
    const server = createServer(operatorAppHandler({ source, coordinator, distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as AddressInfo).port;
      const slug = (await source.portfolio()).projects[0].slug;
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/projects/${slug}/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: CATCH_UP_WORDS }) });
      for await (const _ of readCoordinatorEvents(res.body!)) void _;
    } finally {
      server.close();
    }
    return { snapshot: seen[0].snapshot ?? [], asked };
  }

  it("tells the recap what Arcadia finished without the operator, from the triage record over the recap's window", async () => {
    const handled = { since: "2026-03-01T16:00:00.000Z", count: 2, entries: [] };
    const { snapshot, asked } = await recapWith(() => Promise.resolve({ items: [], handled }));
    expect(asked).toHaveLength(1);
    expect(Number.isFinite(Date.parse(asked[0]!))).toBe(true);
    expect(snapshot.at(-1)).toMatch(/, Arcadia finished 2 things without you\.$/);
  });

  it("says the record couldn't be read, never zero, when it couldn't", async () => {
    for (const triage of [() => Promise.resolve({ items: [], handled: null }), () => Promise.reject(new Error("down"))]) {
      const { snapshot } = await recapWith(triage);
      expect(snapshot.at(-1)).toBe("Arcadia couldn't read its record of what it finished without you, so it can't say how many.");
    }
    const off = await recapWith(() => Promise.resolve(null));
    expect(off.snapshot.join("\n")).not.toMatch(/without you/);
  });
});
