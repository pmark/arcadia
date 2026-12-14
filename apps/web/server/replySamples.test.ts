import { describe, expect, it } from "vitest";
import { checkReply, replyWords } from "./replyCheck.ts";
import { BREAKS, KEEPS } from "./replySamples.ts";

describe("sample Rowan replies against the reply rules", () => {
  it.each(KEEPS.map((s) => [s.name, s] as const))("keeps every rule: %s", (_name, sample) => {
    expect(checkReply(sample.text, { awayMinutes: sample.awayMinutes })).toEqual([]);
  });

  it.each(BREAKS.map((s) => [s.name, s] as const))("names the broken rule: %s", (_name, sample) => {
    const rules = checkReply(sample.text, { awayMinutes: sample.awayMinutes }).map((b) => b.rule);
    expect(rules.sort()).toEqual([...sample.rules].sort());
  });

  it("puts the word limit at under 80, counting a link by its text", () => {
    const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
    expect(checkReply(words(79), { awayMinutes: 30 })).toEqual([]);
    expect(checkReply(words(80), { awayMinutes: 30 }).map((b) => b.rule)).toEqual(["short-when-away"]);
    expect(checkReply(words(80), { awayMinutes: 29 })).toEqual([]);
    expect(replyWords("See [the billing page](#/p/ppn/thread/task:billing_abc123) now.")).toHaveLength(5);
  });

  it("covers every rule with at least one broken sample", () => {
    const covered = new Set(BREAKS.flatMap((s) => s.rules));
    expect([...covered].sort()).toEqual(["names-not-ids", "no-progress-narration", "opens-with-outcome", "short-when-away"]);
  });
});
