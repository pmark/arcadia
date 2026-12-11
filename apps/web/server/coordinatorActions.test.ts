import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { checkQuote, createCoordinatorActions, githubRepoOf, type CoordinatorAction, type PullRequests, type PullState } from "./coordinatorActions.ts";
import { ACTIONS_SERVER, canUseCoordinatorTools, coordinatorBrief, createAgentSdkRuntime } from "./agentSdkRuntime.ts";

function fakePulls(initial: Partial<PullState> = {}) {
  const calls: string[] = [];
  let pr: PullState = { state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "abc123", title: "Icons for every site", ...initial };
  const pulls: PullRequests = {
    read: async (repo, n) => {
      calls.push(`read ${repo}#${n}`);
      return { ...pr };
    },
    markReady: async (repo, n) => {
      calls.push(`ready ${repo}#${n}`);
      pr = { ...pr, draft: false, mergeableState: "clean" };
    },
    merge: async (repo, n, sha) => {
      calls.push(`merge ${repo}#${n}@${sha}`);
      pr = { ...pr, merged: true, state: "closed" };
    }
  };
  return { pulls, calls };
}

function setup(words: string, pullOpts: Partial<PullState> = {}) {
  const notes: ConversationMessage[] = [];
  const source = createFixtureSource();
  const { pulls, calls } = fakePulls(pullOpts);
  const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
  const factory = createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls, allowedRepos: async () => ["acme/ppn"], logFile, settleMs: 0 });
  const verbs = factory({ slug: "ppn", operatorWords: words });
  const verb = (name: string) => verbs.find((v) => v.name === name) as CoordinatorAction;
  const log = () =>
    readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { source, verb, calls, notes, log };
}

describe("the quote gate", () => {
  it("accepts the operator's own words, loosely spaced and cased", () => {
    expect(checkQuote("Merge  it", "Yes, merge it please")).toBeNull();
    expect(checkQuote("“yes”", "yes")).toBeNull();
  });
  it("refuses missing, tiny or invented words", () => {
    expect(checkQuote(undefined, "merge it")).toMatch(/No quote/);
    expect(checkQuote("y", "y")).toMatch(/too short/);
    expect(checkQuote("merge everything", "merge #12")).toMatch(/aren't in/);
  });
  it("matches whole words only", () => {
    expect(checkQuote("on", "What is the condition?")).toMatch(/aren't in/);
    expect(checkQuote("on", "turn it on")).toBeNull();
    expect(checkQuote("on", "Le ne\u0301on est allumé")).toMatch(/aren't in/);
    expect(checkQuote("on", "o\u0301 on")).toBeNull();
    expect(checkQuote("merge #1009", "ok, merge #1009.")).toBeNull();
  });
});

describe("which repositories count", () => {
  it("reads only github.com origins", () => {
    expect(githubRepoOf("https://github.com/Acme/PPN.git")).toBe("acme/ppn");
    expect(githubRepoOf("git@github.com:acme/ppn.git")).toBe("acme/ppn");
    expect(githubRepoOf("ssh://git@github.com/acme/ppn")).toBe("acme/ppn");
    expect(githubRepoOf("https://notgithub.com/acme/ppn.git")).toBeNull();
    expect(githubRepoOf("https://github.comacme/ppn.git")).toBeNull();
    expect(githubRepoOf("git@github.comacme/ppn.git")).toBeNull();
    expect(githubRepoOf("https://github.com.evil.io/acme/ppn")).toBeNull();
  });
});

describe("merge_pull_request", () => {
  it("marks a draft ready, merges at the head sha, logs it and notes it in the conversation", async () => {
    const s = setup("They look right. Mark it ready and merge #1009.", { draft: true, mergeableState: "draft" });
    const out = await s.verb("merge_pull_request").run({ url: "https://github.com/Acme/PPN/pull/1009", quote: "mark it ready and merge #1009" });
    expect(out).toMatch(/^Merged acme\/ppn#1009 .* \(marked ready first\)\.$/);
    expect(s.calls).toEqual(["read acme/ppn#1009", "ready acme/ppn#1009", "read acme/ppn#1009", "merge acme/ppn#1009@abc123"]);
    expect(s.log()).toEqual([expect.objectContaining({ outcome: "attempt" }), expect.objectContaining({ project: "ppn", verb: "merge_pull_request", outcome: "done", quote: "mark it ready and merge #1009" })]);
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0]).toMatchObject({ from: { kind: "system" }, project: "ppn" });
    expect(JSON.stringify(s.notes[0].parts)).toContain("on your words");
  });

  it("does nothing without the operator's words, and logs the refusal", async () => {
    const s = setup("What's the status of #1009?");
    const out = await s.verb("merge_pull_request").run({ url: "https://github.com/acme/ppn/pull/1009", quote: "merge it" });
    expect(out).toMatch(/^Not done\./);
    expect(s.calls).toEqual([]);
    expect(s.notes).toEqual([]);
    expect(s.log()[0]).toMatchObject({ outcome: "refused" });
  });

  it("refuses other repositories, red checks and conflicts", async () => {
    const other = setup("merge it");
    expect(await other.verb("merge_pull_request").run({ url: "https://github.com/evil/repo/pull/1", quote: "merge it" })).toMatch(/isn't one of this host's Project repositories/);
    expect(other.calls).toEqual([]);
    const red = setup("merge it", { mergeableState: "blocked" });
    expect(await red.verb("merge_pull_request").run({ url: "https://github.com/acme/ppn/pull/2", quote: "merge it" })).toMatch(/blocked/);
    expect(red.calls.some((c) => c.startsWith("merge"))).toBe(false);
    const dirty = setup("merge it", { mergeableState: "dirty" });
    expect(await dirty.verb("merge_pull_request").run({ url: "https://github.com/acme/ppn/pull/3", quote: "merge it" })).toMatch(/conflicts/);
    expect(dirty.log().map((l) => l.outcome)).toEqual(["attempt", "failed"]);
  });
});

describe("the record", () => {
  it("runs nothing when the log can't be written", async () => {
    const { pulls, calls } = fakePulls();
    const dir = mkdtempSync(join(tmpdir(), "acts-"));
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => {} }, pulls, allowedRepos: async () => ["acme/ppn"], logFile: dir, settleMs: 0 })({ slug: "ppn", operatorWords: "merge it" });
    expect(await verbs[0].run({ url: "https://github.com/acme/ppn/pull/1", quote: "merge it" })).toMatch(/log couldn't be written/);
    expect(calls).toEqual([]);
  });

  it("keeps a done action done when the conversation note fails", async () => {
    const { pulls } = fakePulls();
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "a.jsonl");
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => { throw new Error("disk"); } }, pulls, allowedRepos: async () => ["acme/ppn"], logFile, settleMs: 0 })({ slug: "ppn", operatorWords: "merge it" });
    const out = await verbs[0].run({ url: "https://github.com/acme/ppn/pull/1", quote: "merge it" });
    expect(out).toMatch(/^Merged .*Done, but its note couldn't be added/);
    expect(readFileSync(logFile, "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { outcome: string }).outcome)).toEqual(["attempt", "done"]);
  });
});

describe("the other verbs", () => {
  it("answers an open card with one of its options", async () => {
    const s = setup("Go with short and warm");
    expect(await s.verb("answer_card").run({ cardId: "card-ppn-email", optionId: "nope", quote: "short and warm" })).toMatch(/has no option nope/);
    expect(await s.verb("answer_card").run({ cardId: "card-ppn-email", optionId: "short", quote: "short and warm" })).toBe("Answered “" + (await s.source.cards({ project: "ppn" })).find((c) => c.id === "card-ppn-email")!.title + "”: Short and warm.");
    const card = (await s.source.cards({ project: "ppn" })).find((c) => c.id === "card-ppn-email")!;
    expect(card.answer).toMatchObject({ optionId: "short" });
    expect(await s.verb("answer_card").run({ cardId: "card-ppn-email", optionId: "short", quote: "short and warm" })).toMatch(/already answered/);
  });

  it("launches a board step and switches the loop", async () => {
    const s = setup("launch PPN-1 and turn the loop on");
    expect(await s.verb("launch_step").run({ code: "PPN-1", quote: "launch PPN-1" })).toMatch(/^Launched PPN-1/);
    expect(await s.verb("set_loop").run({ on: true, quote: "turn the loop on" })).toMatch(/^On\./);
    expect((await s.source.loopSwitch()).on).toBe(true);
    expect(s.log().map((l) => l.outcome)).toEqual(["attempt", "done", "attempt", "done"]);
  });
});

describe("the Agent SDK adapter with verbs", () => {
  it("adds only the arcadia server, allows only its verbs, and briefs the coordinator", async () => {
    const s = setup("merge it");
    const verbs = ["merge_pull_request", "answer_card"].map(s.verb);
    const can = canUseCoordinatorTools("/tmp", verbs);
    expect((await can(`mcp__${ACTIONS_SERVER}__merge_pull_request`, {})).behavior).toBe("allow");
    expect((await can(`mcp__${ACTIONS_SERVER}__launch_step`, {})).behavior).toBe("deny");
    expect((await can("Bash", { command: "ls" })).behavior).toBe("deny");
    expect(coordinatorBrief("PPN", true)).toContain("pass their exact words as quote");
    expect(coordinatorBrief("PPN")).toContain("cannot approve plans, answer cards, merge or start work");

    const options: Record<string, unknown>[] = [];
    const built: string[][] = [];
    const runtime = createAgentSdkRuntime({
      query: ((p: { options: Record<string, unknown> }) => {
        options.push(p.options);
        return (async function* () {
          yield { type: "result", subtype: "success", result: "Done." };
        })();
      }) as never,
      mcp: async (actions) => {
        built.push(actions.map((a) => a.name));
        return { type: "sdk", name: ACTIONS_SERVER };
      }
    });
    const events = [];
    for await (const ev of runtime.turn({ slug: "ppn", projectTitle: "PPN", cwd: "/tmp", text: "merge it", context: [], signal: new AbortController().signal, actions: verbs })) events.push(ev);
    expect(built).toEqual([["merge_pull_request", "answer_card"]]);
    expect(options[0].mcpServers).toEqual({ [ACTIONS_SERVER]: { type: "sdk", name: ACTIONS_SERVER } });
    expect(options[0].tools).toEqual(["Read", "Grep", "Glob"]);
    for await (const _ of runtime.turn({ slug: "ppn", projectTitle: "PPN", cwd: "/tmp", text: "hi", context: [], signal: new AbortController().signal })) void _;
    expect(options[1].mcpServers).toEqual({});
  });
});
