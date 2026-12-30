/**
 * Rowan's model and effort from Settings (src/loop/agents.ts rowanChoice): read
 * at every turn, so a save applies to the next reply; unset keeps the host's
 * model and Claude Code's own effort, as before.
 */
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { createAgentSdkRuntime } from "./agentSdkRuntime.ts";

describe("Rowan's model and effort", () => {
  it("runs each turn on Settings' choice, and on the host's model when none is set", async () => {
    const seen: Record<string, unknown>[] = [];
    let choice: { model: string | null; effort: string | null } = { model: "opus", effort: "high" };
    const runtime = createAgentSdkRuntime({
      model: "sonnet",
      choice: () => choice,
      query: async function* (params: { options: Record<string, unknown> }) {
        seen.push(params.options);
        yield { type: "result", subtype: "success", result: "ok" };
      } as never
    });
    const turn = async () => {
      for await (const _ of runtime.turn({ slug: "demo", projectTitle: "Demo", cwd: tmpdir(), text: "Status?", context: [], signal: new AbortController().signal })) void _;
    };
    await turn();
    choice = { model: null, effort: null };
    await turn();
    choice = { model: null, effort: "low" };
    await turn();
    expect(seen[0]).toMatchObject({ model: "opus", extraArgs: { effort: "high" } });
    expect(seen[1].model).toBe("sonnet");
    expect(seen[1].extraArgs).toBeUndefined();
    expect(seen[2]).toMatchObject({ model: "sonnet", extraArgs: { effort: "low" } });
  });

  it("keeps answering on the host's model when the setting can't be read", async () => {
    const seen: Record<string, unknown>[] = [];
    const runtime = createAgentSdkRuntime({
      model: "sonnet",
      choice: () => {
        throw new Error("config unreadable");
      },
      query: async function* (params: { options: Record<string, unknown> }) {
        seen.push(params.options);
        yield { type: "result", subtype: "success", result: "ok" };
      } as never
    });
    const events = [];
    for await (const event of runtime.turn({ slug: "demo", projectTitle: "Demo", cwd: tmpdir(), text: "Status?", context: [], signal: new AbortController().signal })) events.push(event);
    expect(seen[0].model).toBe("sonnet");
    expect(events.at(-1)).toEqual({ kind: "done", text: "ok" });
  });
});
