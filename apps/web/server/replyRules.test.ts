import { describe, expect, it } from "vitest";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { awayMinutes, createCoordinatorChat, type CoordinatorTurnInput } from "./coordinator.ts";
import { coordinatorBrief, createAgentSdkRuntime, REPLY_RULES } from "./agentSdkRuntime.ts";

const SLUG = "ppn";
const msg = (at: string, kind: "operator" | "persona"): ConversationMessage =>
  ({ id: `m-${at}`, project: SLUG, at, from: kind === "operator" ? { kind } : { kind, persona: "rowan" }, parts: [{ kind: "text", text: "x" }] });

describe("Rowan's reply rules", () => {
  it("open with the outcome or the ask, and keep progress on the checklist", () => {
    for (const brief of [coordinatorBrief("PPN"), coordinatorBrief("PPN", true)]) {
      expect(brief).toContain("Your first sentence is the outcome or the ask");
      expect(brief).toContain("Progress goes on the task's checklist, not into messages.");
      for (const rule of REPLY_RULES) expect(brief).toContain(rule);
    }
  });

  it("stay under 80 words once the operator has been away 30 minutes or more", () => {
    expect(coordinatorBrief("PPN", true, undefined, false, 29)).not.toContain("under 80 words");
    expect(coordinatorBrief("PPN", true)).not.toContain("under 80 words");
    expect(coordinatorBrief("PPN", true, undefined, false, 30)).toContain("The operator has been away 30 minutes or more. Keep this reply under 80 words");
    expect(coordinatorBrief("PPN", false, undefined, false, Infinity)).toContain("under 80 words");
  });

  it("count away from the operator's last message, not Rowan's", () => {
    const now = new Date("2026-12-14T12:00:00Z");
    expect(awayMinutes([msg("2026-12-14T11:20:00Z", "operator"), msg("2026-12-14T11:59:00Z", "persona")], now)).toBe(40);
    expect(awayMinutes([msg("2026-12-14T11:50:30Z", "operator")], now)).toBe(9);
    expect(awayMinutes([msg("2026-12-14T11:00:00Z", "persona")], now)).toBe(Infinity);
    expect(awayMinutes([], now)).toBe(Infinity);
  });

  it("reach the model: each turn carries the time away and the brief says it", async () => {
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const before = await source.conversation(SLUG);
    const lastOperator = [...before].reverse().find((m) => m.from.kind === "operator")!;
    const now = new Date(Date.parse(lastOperator.at) + 45 * 60_000);
    const seen: CoordinatorTurnInput[] = [];
    const chat = createCoordinatorChat({
      source,
      log: { append: (m) => append(m) },
      now: () => now,
      runtime: {
        async *turn(input) {
          seen.push(input);
          yield { kind: "done", text: "Done." };
        }
      }
    });
    await chat.ask!(SLUG, "How is billing going?");
    expect(seen[0].awayMinutes).toBe(45);
    // The next message, straight after, is not away.
    await chat.ask!(SLUG, "And the email fix?");
    expect(seen[1].awayMinutes).toBe(0);

    const options: Record<string, unknown>[] = [];
    const runtime = createAgentSdkRuntime({
      query: ((p: { options: Record<string, unknown> }) => {
        options.push(p.options);
        return (async function* () {
          yield { type: "result", subtype: "success", result: "Done." };
        })();
      }) as never
    });
    for await (const _ of runtime.turn({ ...seen[0], signal: new AbortController().signal })) void _;
    expect((options[0].systemPrompt as { append: string }).append).toContain("under 80 words");
  });
});
