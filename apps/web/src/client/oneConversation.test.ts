import { describe, expect, it } from "vitest";
import type { ConversationMessage } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { moveAcross, oneConversation } from "./oneConversation.ts";

const msg = (id: string, project: string, at: string): ConversationMessage => ({ id, project, at, from: { kind: "operator" }, parts: [{ kind: "text", text: id }] });

describe("the one conversation", () => {
  it("reads every Project's messages in time order, each under its own Project", () => {
    const feed = oneConversation({
      orchard: [msg("a", "orchard", "2027-01-01T10:00:00Z"), msg("c", "orchard", "2027-01-01T12:00:00Z")],
      meadow: [msg("b", "meadow", "2027-01-01T11:00:00Z")],
      broken: null
    });
    expect(feed.map((f) => [f.slug, f.message.id])).toEqual([["orchard", "a"], ["meadow", "b"], ["orchard", "c"]]);
  });

  it("Move takes the message to another Project with no copy, and Undo puts it back in its thread", async () => {
    const source = createFixtureSource();
    const said = await source.say("midi", "Write the spring issue intro");
    const before = (await source.conversation("midi")).find((m) => m.id === said.id)!;
    const moved = await moveAcross(source, "midi", said.id, "rebuster");
    expect(moved.project).toBe("rebuster");
    expect((await source.conversation("midi")).some((m) => m.id === said.id)).toBe(false);
    const there = (await source.conversation("rebuster")).filter((m) => m.id === said.id);
    expect(there).toHaveLength(1);
    expect(there[0]).toMatchObject({ project: "rebuster", thread: { key: moved.key } });
    // Every Project read together still holds it exactly once.
    const all = oneConversation({ midi: await source.conversation("midi"), rebuster: await source.conversation("rebuster") });
    expect(all.filter((f) => f.message.id === said.id).map((f) => f.slug)).toEqual(["rebuster"]);

    await moved.undo();
    expect((await source.conversation("rebuster")).some((m) => m.id === said.id)).toBe(false);
    expect((await source.conversation("midi")).find((m) => m.id === said.id)?.thread?.key).toBe(before.thread?.key);
  });
});
