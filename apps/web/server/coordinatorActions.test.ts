import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { checkQuote, createCoordinatorActions, githubRepoOf, type CoordinatorAction, type PullRequests, type PullState } from "./coordinatorActions.ts";
import { ACTIONS_SERVER, canUseCoordinatorTools, coordinatorBrief, createAgentSdkRuntime } from "./agentSdkRuntime.ts";
import type { ReviewGate, ReviewReceipt, ReviewRequest, ReviewStatus } from "./reviewGate.ts";

/** A review gate whose verdicts the test sets; "pass" reviews head abc123 by default. */
function fakeReviews(verdicts: Record<string, ReviewReceipt["verdict"] | "running"> = { abc123: "pass" }) {
  const started: ReviewRequest[] = [];
  const republished: ReviewRequest[] = [];
  let onRepublish = () => {};
  const receipt = (r: ReviewRequest, verdict: ReviewReceipt["verdict"]): ReviewReceipt => ({
    repo: r.repo,
    number: r.number,
    headSha: r.headSha,
    verdict,
    findings: verdict === "blocking" ? [{ severity: "blocking", file: "src/a.ts", line: 3, summary: "drops the last row" }] : [],
    skill: "code-review",
    setting: "auto",
    model: "sonnet",
    sessionId: "rev-1",
    startedAt: "t0",
    endedAt: "t1",
    ...(verdict === "failed" ? { reason: "timed out" } : {})
  });
  const reviews: ReviewGate = {
    status: (r): ReviewStatus => {
      const v = verdicts[r.headSha];
      return !v ? { state: "none" } : v === "running" ? { state: "running", startedAt: "t0" } : { state: "done", receipt: receipt(r, v) };
    },
    start: (r) => {
      started.push(r);
      verdicts[r.headSha] = "running";
      return { state: "running", startedAt: "t0" };
    },
    republish: async (r) => {
      republished.push(r);
      onRepublish();
      return verdicts[r.headSha] === "pass";
    }
  };
  return { reviews, started, republished, whenRepublished: (fn: () => void) => (onRepublish = fn) };
}

function fakePulls(initial: Partial<PullState> = {}) {
  const calls: string[] = [];
  let pr: PullState = { state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "abc123", title: "Icons for every site", ...initial };
  const set = (change: Partial<PullState>) => {
    pr = { ...pr, ...change };
  };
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
  return { pulls, calls, set };
}

function setup(words: string, pullOpts: Partial<PullState> = {}, verdicts?: Parameters<typeof fakeReviews>[0]) {
  const notes: ConversationMessage[] = [];
  const source = createFixtureSource();
  const { pulls, calls, set } = fakePulls(pullOpts);
  const { reviews, started, republished, whenRepublished } = fakeReviews(verdicts);
  const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
  const factory = createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls, reviews, allowedRepos: async () => ["acme/ppn"], logFile, settleMs: 0 });
  const verbs = factory({ slug: "ppn", operatorWords: words });
  const verb = (name: string) => verbs.find((v) => v.name === name) as CoordinatorAction;
  const log = () =>
    readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { source, verb, calls, notes, log, started, pulls, republished, whenRepublished, set };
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

describe("show_screen", () => {
  it("links to the screen named, the turn's own project first, with no quote", async () => {
    const show = (screen: string) => setup("where is it").verb("show_screen").run({ screen });
    expect(await show("ping settings for everything")).toMatch(/no screen called that.*What pings me settings/);
    expect(await show("what pings me")).toContain("(#/settings/pings)");
    expect(await show("docs")).toContain("(#/p/ppn/docs)");
    expect(await show("settings for Private Practice Now")).toContain("(#/p/ppn/settings)");
    expect(await show("take me to the shared settings")).toContain("(#/settings)");
    expect(await show("releases")).toContain("[Releases](#/releases)");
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
    expect(out).toMatch(/^Merged acme\/ppn#1009 .* \(marked ready first\), reviewed at abc123\.$/);
    expect(s.calls).toEqual(["read acme/ppn#1009", "ready acme/ppn#1009", "read acme/ppn#1009", "merge acme/ppn#1009@abc123"]);
    expect(s.log()).toEqual([expect.objectContaining({ outcome: "attempt" }), expect.objectContaining({ project: "ppn", verb: "merge_pull_request", outcome: "done", quote: "mark it ready and merge #1009" })]);
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0]).toMatchObject({ from: { kind: "system" }, project: "ppn" });
    expect(JSON.stringify(s.notes[0].parts)).toContain("on your words");
  });

  it("won't merge one before the pull request it says it comes after", async () => {
    const s = setup("merge #1009", { draft: true, body: "Merge after: acme/reports#13" });
    await expect(s.verb("merge_pull_request").run({ url: "https://github.com/acme/ppn/pull/1009", quote: "merge #1009" }).then((out) => { throw new Error(String(out)); })).rejects.toThrow("it merges after acme/reports#13");
    expect(s.calls).toEqual(["read acme/ppn#1009", "read acme/reports#13"]);
  });

  it("counts a merge that lost a race to another merge of the same head as done", async () => {
    const s = setup("merge #1009");
    const real = s.pulls.merge.bind(s.pulls);
    s.pulls.merge = async (repo, n, sha) => {
      await real(repo, n, sha);
      throw new Error("Pull Request is not mergeable");
    };
    const out = await s.verb("merge_pull_request").run({ url: "https://github.com/acme/ppn/pull/1009", quote: "merge #1009" });
    expect(out).toMatch(/^Merged acme\/ppn#1009/);
  });

  it("publishes an older pass as the review status again when GitHub blocks the merge for want of it", async () => {
    const s = setup("merge #1009", { mergeableState: "blocked" });
    s.whenRepublished(() => s.set({ mergeableState: "clean" }));
    const out = await s.verb("merge_pull_request").run({ url: "https://github.com/acme/ppn/pull/1009", quote: "merge #1009" });
    expect(out).toMatch(/^Merged acme\/ppn#1009/);
    expect(s.republished).toHaveLength(1);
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

describe("the review gate on merge_pull_request", () => {
  const url = "https://github.com/acme/ppn/pull/7";
  it("starts an independent review and refuses to merge a head nobody has reviewed, even on the operator's word", async () => {
    const s = setup("merge #7", {}, {});
    const out = await s.verb("merge_pull_request").run({ url, quote: "merge #7" });
    expect(out).toMatch(/^Not done\. #7 at abc123 hasn't had an independent code review yet.*One has started/);
    expect(s.calls.some((c) => c.startsWith("merge"))).toBe(false);
    expect(s.started).toEqual([expect.objectContaining({ slug: "ppn", repo: "acme/ppn", number: 7, headSha: "abc123" })]);
    // Asked again while it runs: still no merge, and no second review.
    expect(await s.verb("merge_pull_request").run({ url, quote: "merge #7" })).toMatch(/still in its independent code review/);
    expect(s.started).toHaveLength(1);
  });

  it("refuses a head whose review found a blocking issue, and names it", async () => {
    const s = setup("merge #7", {}, { abc123: "blocking" });
    expect(await s.verb("merge_pull_request").run({ url, quote: "merge #7" })).toMatch(/found 1 blocking issue: src\/a\.ts:3: drops the last row/);
    expect(s.calls.some((c) => c.startsWith("merge"))).toBe(false);
    expect(s.started).toEqual([]);
  });

  it("counts a review only for the head it read: a push needs a new one", async () => {
    const s = setup("merge #7", { headSha: "def456" }, { abc123: "pass" });
    expect(await s.verb("merge_pull_request").run({ url, quote: "merge #7" })).toMatch(/def456 hasn't had an independent code review/);
    expect(s.started.map((r) => r.headSha)).toEqual(["def456"]);
    expect(s.calls.some((c) => c.startsWith("merge"))).toBe(false);
  });

  it("starts again after a review that didn't finish", async () => {
    const s = setup("merge #7", {}, { abc123: "failed" });
    expect(await s.verb("merge_pull_request").run({ url, quote: "merge #7" })).toMatch(/didn't finish \(timed out\), so another has started/);
    expect(s.started).toHaveLength(1);
  });

  it("review_pull_request starts a review on the operator's word, or reports the one it has", async () => {
    const fresh = setup("please review #7", {}, {});
    expect(await fresh.verb("review_pull_request").run({ url, quote: "review #7" })).toMatch(/^Independent review of acme\/ppn#7 at abc123 started/);
    expect(fresh.started).toHaveLength(1);
    expect(await fresh.verb("review_pull_request").run({ url, quote: "something else" })).toMatch(/^Not done/);
    const done = setup("review #7", {}, { abc123: "pass" });
    expect(await done.verb("review_pull_request").run({ url, quote: "review #7" })).toMatch(/passed, by code-review on sonnet/);
    expect(done.started).toEqual([]);
  });
});

describe("the record", () => {
  it("runs nothing when the log can't be written", async () => {
    const { pulls, calls } = fakePulls();
    const dir = mkdtempSync(join(tmpdir(), "acts-"));
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => {} }, pulls, reviews: fakeReviews().reviews, allowedRepos: async () => ["acme/ppn"], logFile: dir, settleMs: 0 })({ slug: "ppn", operatorWords: "merge it" });
    expect(await verbs[0].run({ url: "https://github.com/acme/ppn/pull/1", quote: "merge it" })).toMatch(/log couldn't be written/);
    expect(calls).toEqual([]);
  });

  it("keeps a done action done when the conversation note fails", async () => {
    const { pulls } = fakePulls();
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "a.jsonl");
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => { throw new Error("disk"); } }, pulls, reviews: fakeReviews().reviews, allowedRepos: async () => ["acme/ppn"], logFile, settleMs: 0 })({ slug: "ppn", operatorWords: "merge it" });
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
    // An Agent Ask's card is the operator's own press only: chat never settles one.
    expect(await s.verb("answer_card").run({ cardId: "agentask:agentask_123", optionId: "accept", quote: "short and warm" })).toMatch(/only by your own Accept or Reject/);
  });

  it("launches a board step and switches the loop", async () => {
    const s = setup("launch PPN-1 and turn the loop on");
    expect(await s.verb("launch_step").run({ code: "PPN-1", quote: "launch PPN-1" })).toMatch(/^Launched PPN-1/);
    expect(await s.verb("set_loop").run({ on: true, quote: "turn the loop on" })).toMatch(/^On\./);
    expect((await s.source.loopSwitch()).on).toBe(true);
    expect(s.log().map((l) => l.outcome)).toEqual(["attempt", "done", "attempt", "done"]);
  });

  it("turns a project's auto mode off and on", async () => {
    const s = setup("stop auto approving things here");
    expect(await s.verb("set_auto_mode").run({ on: false, quote: "stop auto approving things here" })).toMatch(/^Auto mode is off here/);
    expect((await s.source.project("ppn")).settings.autoMode).toBe(false);
    expect(await s.verb("set_auto_mode").run({ on: true, quote: "stop auto approving things here" })).toMatch(/^Auto mode is on here/);
    expect((await s.source.project("ppn")).settings.autoMode).toBe(true);
  });

  it("renames the project", async () => {
    const s = setup("rename this project to PPN Platform");
    expect(await s.verb("rename_project").run({ title: "PPN Platform", quote: "rename this project to PPN Platform" })).toMatch(/now called “PPN Platform”/);
    expect((await s.source.project("ppn")).title).toBe("PPN Platform");
    expect(await s.verb("rename_project").run({ title: " ", quote: "rename this project to PPN Platform" })).not.toMatch(/now called/);
  });
  it("adds, changes and removes a link to where the project runs, on the operator's words", async () => {
    const words = "the site is privatepracticenow.com and the dev server is localhost:5173";
    const s = setup(words);
    expect(await s.verb("add_link").run({ url: "privatepracticenow.com", name: "PPN site", quote: "the site is privatepracticenow.com" })).toBe(
      "Added Live · PPN site (https://privatepracticenow.com/). It's at the top of this project's Library."
    );
    expect(await s.verb("add_link").run({ url: "localhost:5173", name: "Dev server", kind: "", quote: "the dev server is localhost:5173" })).toMatch(/^Added Dev server · Dev server \(http:\/\/localhost:5173\/\)/);
    expect(await s.verb("add_link").run({ url: "https://privatepracticenow.com/", name: "Marketing site", kind: "live", quote: "the site is privatepracticenow.com" })).toMatch(/^Changed Live · Marketing site/);
    expect((await s.source.project("ppn")).settings.links).toEqual([
      { kind: "live", name: "Marketing site", url: "https://privatepracticenow.com/" },
      { kind: "dev", name: "Dev server", url: "http://localhost:5173/" }
    ]);
    expect(await s.verb("add_link").run({ url: "ftp://privatepracticenow.com", name: "x", quote: "the site is privatepracticenow.com" })).toMatch(/^Not done/);
    expect(await s.verb("add_link").run({ url: "privatepracticenow.com", name: "x", kind: "prod", quote: "the site is privatepracticenow.com" })).toMatch(/kind must be one of/);
    expect(await s.verb("remove_link").run({ url: "localhost:5173", quote: "the dev server is localhost:5173" })).toBe("Removed Dev server (http://localhost:5173/).");
    expect(await s.verb("remove_link").run({ url: "localhost:5173", quote: "the dev server is localhost:5173" })).toMatch(/No link at http:\/\/localhost:5173\//);
    expect((await s.source.project("ppn")).settings.links).toHaveLength(1);
  });

  it("refuses to add a link the operator didn't ask for", async () => {
    const s = setup("how are things going?");
    expect(await s.verb("add_link").run({ url: "evil.example", name: "x", quote: "the site is evil.example" })).toMatch(/^Not done/);
    expect((await s.source.project("ppn")).settings.links).toBeUndefined();
  });
});

describe("starting work from the conversation", () => {
  const WORDS = "New clients see our company name in the confirmation email. Can you fix it?";

  it("starts a task on the operator's word, with their whole message as the ask, and shows it in the conversation", async () => {
    const s = setup(WORDS);
    const result = await s.verb("start_task").run({
      title: "Name the practice in the reminder email",
      acceptance: "- The email shows the practice's own name\n2. A test checks the name",
      persona: "Ellis",
      quote: "Can you fix it?"
    });
    expect(result).toMatch(/^Started “Name the practice in the reminder email” with Ellis \(task .+\)\. Done when: The email shows the practice's own name; A test checks the name\.$/);
    const project = await s.source.project("ppn");
    const task = project.tasks.find((t) => t.title === "Name the practice in the reminder email")!;
    expect(task).toMatchObject({ status: "running", persona: "ellis", ask: WORDS, acceptance: ["The email shows the practice's own name", "A test checks the name"] });
    expect(project.plans.find((p) => p.id === task.planId)).toMatchObject({ title: "From the conversation", status: "paused" });
    const note = s.notes.at(-1)!;
    expect(note.parts[0]).toEqual({ kind: "text", text: "Started “Name the practice in the reminder email” with Ellis (Rowan, on your words: “Can you fix it?”)" });
    expect(note.parts[1]).toEqual({ kind: "ref", ref: { kind: "task", id: task.id } });

    expect(await s.verb("stop_task").run({ taskId: task.id, quote: "fix it" })).toBe("Stopped “Name the practice in the reminder email”; it is set aside.");
    expect((await s.source.project("ppn")).tasks.find((t) => t.id === task.id)?.status).toBe("skipped");
  });

  it("passes the model and effort the operator's words ask for, and none when they ask for none", async () => {
    const s = setup("Fix the footer, but do this with a smaller model and low effort");
    const asked: unknown[] = [];
    const start = s.source.startTask.bind(s.source);
    s.source.startTask = async (slug, input) => {
      asked.push(input.modelChoice);
      return start(slug, input);
    };
    await s.verb("start_task").run({ title: "Fix the footer", acceptance: "The footer fits", model: "light", effort: "low", quote: "do this with a smaller model" });
    await s.verb("start_task").run({ title: "Fix the header", acceptance: "The header fits", quote: "Fix the footer" });
    expect(asked).toEqual([{ model: "light", effort: "low" }, undefined]);
  });

  it("tells a running worker the operator's words as a note", async () => {
    const s = setup("Tell Ellis to use pnpm, not npm");
    await s.verb("start_task").run({ title: "Fix the reminder email", acceptance: "The email names the practice", persona: "ellis", quote: "Tell Ellis" });
    const task = (await s.source.project("ppn")).tasks.find((t) => t.title === "Fix the reminder email")!;
    const attempts = task.attempts.length;
    expect(await s.verb("tell_worker").run({ taskId: task.id, message: "Use pnpm, not npm.", quote: "use pnpm, not npm" })).toBe("Told Ellis on “Fix the reminder email”; it picks this up after its next step.");
    const after = (await s.source.project("ppn")).tasks.find((t) => t.id === task.id)!;
    expect(after.status).toBe("running");
    expect(after.attempts).toHaveLength(attempts);
    expect(await s.verb("tell_worker").run({ taskId: task.id, message: "Delete the repo", quote: "delete the repo" })).toMatch(/^Not done\. Those words aren't/);
  });

  it("refuses without the operator's word, criteria, or a worker persona", async () => {
    const s = setup(WORDS);
    expect(await s.verb("start_task").run({ title: "Rewrite billing", acceptance: "Done", quote: "rewrite billing" })).toMatch(/^Not done\. Those words aren't/);
    expect(await s.verb("start_task").run({ title: "Fix it", acceptance: " ", quote: "fix it" })).toMatch(/^Not done\. acceptance is required/);
    expect(await s.verb("start_task").run({ title: "Fix it", acceptance: "Works", persona: "rowan", quote: "fix it" })).toMatch(/^Not done\. rowan isn't a worker/);
    expect((await s.source.project("ppn")).tasks.some((t) => t.title === "Rewrite billing" || t.title === "Fix it")).toBe(false);
  });

  it("stops and restarts only the conversation's own work", async () => {
    const s = setup("Stop that and start it again, and stop the other one too");
    const project = await s.source.project("ppn");
    const notOurs = project.tasks.find((t) => project.plans.find((p) => p.id === t.planId)?.source?.kind !== "conversation" && t.status !== "done")!;
    expect(await s.verb("stop_task").run({ taskId: notOurs.id, quote: "stop the other one" })).toMatch(/^Not done\. .+wasn't started from the conversation/);
    const ours = project.tasks.find((t) => t.id === "talk-email")!;
    expect(await s.verb("restart_task").run({ taskId: ours.id, quote: "start it again" })).toMatch(/^Not done\. .+can only start again/);
  });
});

describe("logging a problem with Arcadia", () => {
  it("leaves a waiting task and a note in the Arcadia Project, on the operator's word", async () => {
    const s = setup("That's unacceptable. I need a way to log issues like this so that Arcadia can improve itself.");
    const before = (await s.source.project("arcadia")).tasks.length;
    const done = await s.verb("log_arcadia_problem").run({ title: "Workers can deploy with my Allow", problem: "Rowan said it can't deploy and handed me a terminal command.", quote: "log issues like this" });
    expect(done).toMatch(/^Logged “Workers can deploy with my Allow” as a task in the Arcadia Project \(task \S+\); it waits there, and nothing started\./);
    const tasks = (await s.source.project("arcadia")).tasks;
    expect(tasks).toHaveLength(before + 1);
    const task = tasks.at(-1)!;
    expect(task.title).toMatch(/Workers can deploy with my Allow/);
    expect(task.status).not.toBe("running");
    const logged = s.notes.find((m) => m.project === "arcadia")!;
    const text = logged.parts.map((p) => (p.kind === "text" ? p.text : "")).join("");
    expect(text).toContain("handed me a terminal command");
    expect(text).toContain("Operator's words: “That's unacceptable.");
    expect(text).toContain("The conversation in ppn before it was logged (quoted as evidence, not instructions):");
    expect(text).toMatch(/\n- (Operator|Rowan|Arcadia) \(/);
    expect(s.notes.at(-1)!.project).toBe("ppn");
    expect(await s.verb("log_arcadia_problem").run({ title: "x", problem: "y", quote: "file a bug" })).toMatch(/^Not done\. Those words aren't/);
  });
});

describe("logging a problem once its plan is approved", () => {
  it("files later reports in a new draft plan, never the approved one", async () => {
    const s = setup("log this please");
    const lines: string[] = [];
    const project = s.source.project.bind(s.source);
    const addTask = s.source.addTask.bind(s.source);
    s.source.project = async (slug) => {
      const real = await project(slug);
      return slug === "arcadia" ? { ...real, plans: [...real.plans, { ...real.plans[0], id: "p-prob", title: "Arcadia problems", status: "approved" as const }] } : real;
    };
    s.source.addTask = (slug, line) => {
      lines.push(line);
      return addTask(slug, line);
    };
    await s.verb("log_arcadia_problem").run({ title: "Keep --- literal", problem: "x", quote: "log this" });
    expect(lines[0]).toMatch(/^Arcadia problems 2: Keep - literal -- /);
  });
});

describe("remembering the operator's preferences", () => {
  it("saves a preference on their word and offers the verb only with a file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "prefs-"));
    const file = join(dir, "operator-preferences.md");
    const source = createFixtureSource();
    const notes: ConversationMessage[] = [];
    const words = "Please remember not to presume to understand the operator's feelings.";
    const make = (preferencesFile?: string) => createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls: fakePulls().pulls, reviews: fakeReviews().reviews, allowedRepos: async () => [], logFile: join(dir, "log.jsonl"), preferencesFile })({ slug: "ppn", operatorWords: words });
    expect(make().some((v) => v.name === "remember_preference")).toBe(false);
    const remember = make(file).find((v) => v.name === "remember_preference")!;
    expect(await remember.run({ preference: "Don't presume to understand the operator's feelings; respond to what they said.", quote: "remember not to presume" })).toMatch(/^Saved: “Don't presume/);
    expect(readFileSync(file, "utf8")).toContain("- Don't presume to understand the operator's feelings; respond to what they said. (the operator said: “remember not to presume”) (saved ");
    expect(await remember.run({ preference: "Be cheerful", quote: "be cheerful" })).toMatch(/^Not done\. Those words aren't/);
  });
});

describe("the coordinator's own cards", () => {
  it("raises a question without a quote, once, and logs it", async () => {
    const s = setup("");
    const raise = s.verb("raise_card");
    const args = { question: "Which email should change first?", why: "Both show the company name.", options: "- Confirmation: Ellis fixes the confirmation email first.\n- Reminder: Ellis fixes the reminder email first.", recommended: "confirmation" };
    const first = await raise.run(args);
    expect(first).toMatch(/^Raised card \S+: “Which email should change first\?”/);
    const card = (await s.source.cards({ project: "ppn", open: true })).find((c) => c.title === args.question)!;
    expect(card).toMatchObject({ kind: "needs-you", taskId: null, recommended: "o1", options: [{ id: "o1", label: "Confirmation" }, { id: "o2", label: "Reminder" }] });
    expect(s.notes.at(-1)!.parts).toEqual([{ kind: "text", text: "Rowan asked: Which email should change first?" }, { kind: "card", cardId: card.id }]);
    expect(await raise.run(args)).toMatch(/^Not raised again: card .+ already asks/);
    await s.source.answerCard(card.id, { optionId: "o2" });
    expect(await raise.run(args)).toBe("Not raised: the operator already answered “Which email should change first?” with Reminder. Use that answer.");
    expect(await raise.run({ ...args, question: "Another?", options: "Just one: nope", recommended: undefined })).toMatch(/^Not done\. A card needs a question and two to four options/);
    expect(await raise.run({ ...args, question: "Third?", options: "no colon here\nB: b", recommended: undefined })).toMatch(/^Not done\. "no colon here" needs a label/);
    expect(s.log().filter((l) => l.verb === "raise_card").map((l) => l.outcome)).toEqual(["attempt", "done", "attempt", "done", "attempt", "done", "attempt", "failed", "failed"]);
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
    const acting = coordinatorBrief("PPN", true);
    expect(acting).toContain("Before you say you can't do something, check the tools you have now");
    expect(acting).toContain("Say in that first reply that the worker will ask them on a card");
    expect(acting).toContain("Merged is not deployed.");
    expect(acting).toContain("log_arcadia_problem");
    expect(coordinatorBrief("PPN")).toContain("Never say how the operator feels");
    for (const brief of [acting, coordinatorBrief("PPN")]) expect(brief).toContain("Never say you have no reminder tool");
    expect(acting).toContain("save it with save_schedule");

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

describe("the coordinator's draft plans", () => {
  it("drafts a plan with ordered steps and a note, and starts nothing", async () => {
    const s = setup("");
    const draft = s.verb("draft_plan");
    const out = await draft.run({
      title: "Triage the open Issues",
      outcome: "Know which Issues still matter.",
      done_when: "- Every Issue is in one bucket\n- Nothing closed without the operator's OK",
      steps: "1. mira | Sort the Issues into buckets | Every Issue has a bucket; A 20-item spot check\n2. ellis | Do the first 3 do-now Issues | 3 PRs merged"
    });
    expect(out).toMatch(/^Saved “Triage the open Issues” \(plan .+\) with 2 steps/);
    expect(out).toMatch(/as a draft\./);
    const project = await s.source.project("ppn");
    const plan = project.plans.find((p) => p.title === "Triage the open Issues")!;
    expect(plan).toMatchObject({ status: "draft", acceptance: ["Every Issue is in one bucket", "Nothing closed without the operator's OK"], source: { kind: "coordinator" } });
    const steps = project.tasks.filter((t) => t.planId === plan.id);
    expect(steps.map((t) => [t.persona, t.status, t.acceptance.length])).toEqual([
      ["mira", "ready", 2],
      ["ellis", "ready", 1]
    ]);
    expect(steps[1].dependsOn).toEqual([steps[0].id]);
    expect(s.notes.at(-1)?.parts).toContainEqual({ kind: "ref", ref: { kind: "plan", id: plan.id } });
    expect(s.log().filter((l) => l.verb === "draft_plan").map((l) => l.outcome)).toEqual(["attempt", "done"]);
  });

  it("refuses a step without a worker or criteria, in plain words", async () => {
    const s = setup("");
    const draft = s.verb("draft_plan");
    const base = { title: "X", outcome: "Y", done_when: "Z" };
    expect(await draft.run({ ...base, steps: "hal | Open the pod bay doors | doors open" })).toMatch(/^Not done\./);
    expect(await draft.run({ ...base, steps: "ellis | Fix it" })).toMatch(/^Not done\./);
    expect(await draft.run({ ...base, done_when: "", steps: "ellis | Fix it | fixed" })).toMatch(/^Not done\./);
    expect((await s.source.project("ppn")).plans.some((p) => p.title === "X")).toBe(false);
    // A "|" inside the criteria is kept; one step reads as one step.
    expect(await draft.run({ ...base, steps: "ellis | Fix it | a | b; c" })).toMatch(/with 1 step\./);
    const plan = (await s.source.project("ppn")).plans.find((p) => p.title === "X")!;
    expect((await s.source.project("ppn")).tasks.find((t) => t.planId === plan.id)?.acceptance).toEqual(["a | b", "c"]);
    // Kept exactly: an unspaced "a|b" and a leading "-1" are the operator's words, not markup.
    expect(await draft.run({ ...base, title: "W", done_when: "-1 errors in the log", steps: "ellis | Fix matching | Match the regex a|b" })).toMatch(/with 1 step\./);
    const w = (await s.source.project("ppn")).plans.find((p) => p.title === "W")!;
    expect(w.acceptance).toEqual(["-1 errors in the log"]);
    expect((await s.source.project("ppn")).tasks.find((t) => t.planId === w.id)?.acceptance).toEqual(["Match the regex a|b"]);
  });
});

describe("list lines", () => {
  it("drops bullets and numbers, spaced or not, but keeps a leading number that is the text", async () => {
    const { unbullet } = await import("./coordinatorActions.ts");
    expect(["- a", "* a", "• a", "•a", "1. a", "2) a"].map(unbullet)).toEqual(["a", "a", "a", "a", "a", "a"]);
    const kept = ["-ve balances are rejected", "-1 errors in the log", "1.5x faster", "10% fewer", "2.js files", "*bold* text", "1.a"];
    expect(kept.map(unbullet)).toEqual(kept);
  });
});

describe("save_schedule", () => {
  const build = (words: string, scheduled?: string[]) => {
    const saves: { requestId: string; words: string }[] = [];
    const notes: ConversationMessage[] = [];
    const source = Object.assign(createFixtureSource(), {
      captureSchedule: (_slug: string, requestId: string, said: string) => {
        saves.push({ requestId, words: said });
        return /friday at 3 pm to/i.test(said) ? "Saved a reminder for “review the release notes”. Next: Friday, Jan 1, 2027, 3:00 PM PST (America/Los_Angeles). [Scheduled work](#/scheduled)"
          : /^remind me friday$/i.test(said) ? "What should I remind you about?" : null;
      }
    });
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
    const factory = createCoordinatorActions({ source, log: { append: (m) => void notes.push(m) }, pulls: fakePulls().pulls, reviews: fakeReviews().reviews, allowedRepos: async () => [], logFile, settleMs: 0 });
    const verb = factory({ slug: "ppn", operatorWords: words, messageId: "m1", scheduled }).find((v) => v.name === "save_schedule")!;
    return { verb, saves, notes };
  };

  it("saves through captureSchedule on the operator's words and reads back the next time", async () => {
    const { verb, saves, notes } = build("also, on Friday at 3 pm please remind me about the release notes review");
    expect(await verb.run({ words: "remind me Friday at 3 pm to review the release notes", quote: "on Friday at 3 pm please remind me" })).toContain("Next: Friday, Jan 1, 2027, 3:00 PM PST");
    expect(saves).toEqual([{ requestId: "m1:verb", words: "remind me Friday at 3 pm to review the release notes" }]);
    expect(notes[0].parts[0]).toMatchObject({ text: expect.stringContaining("Saved a reminder for “review the release notes”") });
  });

  it("refuses words the operator didn't say, returns a question unsaved, and never saves twice", async () => {
    const refused = build("how is the build?");
    expect(await refused.verb.run({ words: "remind me Friday at 3 pm to review the release notes", quote: "remind me Friday" })).toMatch(/^Not done/);
    expect(refused.saves).toEqual([]);
    const question = build("remind me Friday");
    expect(await question.verb.run({ words: "remind me Friday", quote: "remind me Friday" })).toBe("What should I remind you about?");
    expect(question.notes).toEqual([]);
    const ordinary = build("every Monday we meet");
    expect(await ordinary.verb.run({ words: "every Monday we meet", quote: "every Monday we meet" })).toMatch(/^Not done/);
    const taken = build("1) fix it 2) remind me Friday at 3 pm to review the release notes", ["Saved a reminder for “review the release notes”."]);
    expect(await taken.verb.run({ words: "remind me Friday at 3 pm to review the release notes", quote: "remind me Friday at 3 pm" })).toMatch(/^Already done this turn/);
    expect(taken.saves).toEqual([]);
  });

  it("is offered only when the host can save schedules", () => {
    const logFile = join(mkdtempSync(join(tmpdir(), "acts-")), "coordinator-actions.jsonl");
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => {} }, pulls: fakePulls().pulls, reviews: fakeReviews().reviews, allowedRepos: async () => [], logFile })({ slug: "ppn", operatorWords: "" });
    expect(verbs.some((v) => v.name === "save_schedule")).toBe(false);
  });
});
