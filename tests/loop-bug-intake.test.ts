import { describe, expect, it } from "vitest";
import { bugSimilarity, fileBug, repoFromRemote, type IssueTracker, type TrackedIssue } from "../src/loop/bug.js";
import { githubIssueTracker } from "../src/loop/github.js";

const REPO = "acme/widgets";

/** An in-memory tracker: searches behave like GitHub's (open and closed, phrase or any word). */
function fakeTracker(seed: TrackedIssue[] = []) {
  const issues = seed.map((issue) => ({ ...issue }));
  const comments = new Map<number, string[]>();
  const writes: string[] = [];
  const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/);
  const tracker: IssueTracker = {
    searchPhrase: async (repo, phrase) => (repo === REPO ? issues.filter((issue) => `${issue.title}\n${issue.body}`.includes(phrase)) : []),
    searchWords: async (repo, wanted) => (repo === REPO ? issues.filter((issue) => wanted.some((word) => words(`${issue.title} ${issue.body}`).includes(word))) : []),
    comments: async (_repo, number) => [...(comments.get(number) ?? [])],
    createIssue: async (_repo, title, body) => {
      const number = 1000 + issues.length;
      const url = `https://github.com/${REPO}/issues/${number}`;
      issues.push({ number, url, title, state: "open", body });
      writes.push(`create #${number}`);
      return { number, url };
    },
    comment: async (_repo, number, body) => {
      comments.set(number, [...(comments.get(number) ?? []), body]);
      writes.push(`comment #${number}`);
      return { url: `https://github.com/${REPO}/issues/${number}#issuecomment-${writes.length}` };
    }
  };
  return { tracker, issues, comments, writes };
}

const issue = (number: number, title: string, state: "open" | "closed" = "open", body = "Hand-filed."): TrackedIssue =>
  ({ number, url: `https://github.com/${REPO}/issues/${number}`, title, state, body });

describe("arcadia bug: dedupe-first intake (#2379)", () => {
  it("files a new Issue when nothing open or closed matches", async () => {
    const { tracker, writes, issues } = fakeTracker([issue(1, "Dashboard shows the wrong timezone")]);
    const receipt = await fileBug(tracker, { repo: REPO, text: "Loop tick crashes when the plan file is missing", evidence: ["logs/tick.log"] });
    expect(receipt.outcome).toBe("created");
    expect(receipt.recurrence).toBe(1);
    expect(writes).toEqual(["create #1001"]);
    expect(issues.at(-1)?.title).toBe("Loop tick crashes when the plan file is missing");
    expect(issues.at(-1)?.body).toContain(`bug-${receipt.bugKey}`);
    expect(issues.at(-1)?.body).toContain("- logs/tick.log");
  });

  it("the same bug in different words lands on the first Issue as recurrence 2, not a duplicate", async () => {
    const { tracker, writes, comments } = fakeTracker();
    const first = await fileBug(tracker, { repo: REPO, text: "Loop tick crashes when the plan file is missing" });
    const second = await fileBug(tracker, { repo: REPO, text: "loop tick crash: missing plan files" });
    expect(first.outcome).toBe("created");
    expect(second.outcome).toBe("appended");
    expect(second.issue?.number).toBe(first.issue?.number);
    expect(second.matched?.how).toBe("words");
    expect(second.recurrence).toBe(2);
    expect(writes).toEqual(["create #1000", "comment #1000"]);
    expect(comments.get(1000)?.[0]).toContain("recurrence 2");
    const third = await fileBug(tracker, { repo: REPO, text: "Loop tick crashes when the plan file is missing", evidence: ["run 42"] });
    expect(third).toMatchObject({ outcome: "appended", recurrence: 3 });
    expect(third.matched?.how).toBe("key");
  });

  it("appends to a hand-filed open Issue whose title matches", async () => {
    const { tracker, writes } = fakeTracker([issue(7, "Settlement refuses a clean preview after rebase")]);
    const receipt = await fileBug(tracker, { repo: REPO, text: "settlement refuses clean preview after a rebase" });
    expect(receipt).toMatchObject({ outcome: "appended", recurrence: 2, issue: { number: 7 } });
    expect(writes).toEqual(["comment #7"]);
  });

  it("replaying the same text and evidence writes nothing and gives the same receipt", async () => {
    const { tracker, writes } = fakeTracker();
    const report = { repo: REPO, text: "Worker hangs on an empty brief", evidence: ["a.log", "b.log"] };
    const first = await fileBug(tracker, report);
    const replay = await fileBug(tracker, { ...report, text: "  worker hangs on an EMPTY brief ", evidence: ["b.log", "a.log"] });
    expect(replay.outcome).toBe("unchanged");
    expect(replay.issue?.number).toBe(first.issue?.number);
    expect(replay.reportKey).toBe(first.reportKey);
    expect(writes).toEqual(["create #1000"]);
    const appended = await fileBug(tracker, { ...report, evidence: ["c.log"] });
    const appendReplay = await fileBug(tracker, { ...report, evidence: ["c.log"] });
    expect(appended.outcome).toBe("appended");
    expect(appendReplay).toMatchObject({ outcome: "unchanged", recurrence: 2 });
    expect(writes).toEqual(["create #1000", "comment #1000"]);
  });

  it("a match that is only closed gets a new Issue linking it as a possible regression, never a reopen", async () => {
    const { tracker, writes, issues } = fakeTracker([issue(3, "Notifier sends duplicate pings", "closed")]);
    const receipt = await fileBug(tracker, { repo: REPO, text: "notifier sends duplicate pings again" });
    expect(receipt.outcome).toBe("regression");
    expect(receipt.matched).toMatchObject({ number: 3, state: "closed" });
    expect(writes).toEqual(["create #1001"]);
    expect(issues.find((item) => item.number === 3)?.state).toBe("closed");
    expect(issues.at(-1)?.body).toContain("Possible regression of #3");
    // The next report of it goes to the new open Issue, not the closed one.
    const next = await fileBug(tracker, { repo: REPO, text: "Notifier sends duplicate pings" });
    expect(next).toMatchObject({ outcome: "appended", issue: { number: 1001 } });
  });

  it("prefers an open match over a closed one", async () => {
    const { tracker } = fakeTracker([issue(2, "Board refresh drops checks", "closed"), issue(9, "Board refresh drops checks")]);
    const receipt = await fileBug(tracker, { repo: REPO, text: "board refresh drops checks" });
    expect(receipt).toMatchObject({ outcome: "appended", issue: { number: 9 } });
  });

  it("leaves unrelated Issues that share a word alone", async () => {
    const { tracker } = fakeTracker([issue(4, "Loop status shows stale counts")]);
    const receipt = await fileBug(tracker, { repo: REPO, text: "Loop import drops acceptance criteria with colons" });
    expect(receipt.outcome).toBe("created");
    expect(receipt.matched).toBeNull();
  });

  it("a dry run searches and decides but writes nothing", async () => {
    const { tracker, writes } = fakeTracker([issue(5, "Timer misses the 9 PM press")]);
    const appended = await fileBug(tracker, { repo: REPO, text: "timer misses the 9 PM press", dryRun: true });
    const created = await fileBug(tracker, { repo: REPO, text: "Installer forgets the phone token", dryRun: true });
    expect(appended).toMatchObject({ outcome: "appended", dryRun: true, commentUrl: null });
    expect(created).toMatchObject({ outcome: "created", issue: null });
    expect(writes).toEqual([]);
  });

  it("refuses a malformed repository or an empty report", async () => {
    const { tracker } = fakeTracker();
    await expect(fileBug(tracker, { repo: "not a repo", text: "something broke" })).rejects.toThrow("owner/name");
    await expect(fileBug(tracker, { repo: REPO, text: "  !! " })).rejects.toThrow("few words");
  });

  it("the real gh tracker refuses to post under a test runner", async () => {
    const tracker = githubIssueTracker({ VITEST: "true" });
    await expect(tracker.createIssue(REPO, "t", "b")).rejects.toThrow("test runner");
    await expect(tracker.comment(REPO, 1, "b")).rejects.toThrow("test runner");
  });

  it("reads owner/name from GitHub remotes and scores words deterministically", () => {
    expect(repoFromRemote("https://github.com/pmark/arcadia.git")).toBe("pmark/arcadia");
    expect(repoFromRemote("git@github.com:pmark/arcadia.git\n")).toBe("pmark/arcadia");
    expect(repoFromRemote("https://gitlab.com/a/b.git")).toBeNull();
    expect(bugSimilarity("crashes on files", "crash on file")).toBe(1);
  });
});
