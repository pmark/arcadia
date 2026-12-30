import { describe, expect, it } from "vitest";
import type { Board, BoardStep, ConversationMessage, DecisionCard, LoopTask, Persona } from "../contract/operator.ts";
import type { DraftItem } from "../contract/drafts.ts";
import type { ProtectedFocus } from "../client/protectedFocus.ts";
import { ageWords, changesSince, isReturn, laterLook, lookOf, RETURN_AFTER_MS, seenKeys, workingRecord, type KeptRecord, type RecordInput } from "./workingRecord.ts";

const focus: ProtectedFocus = { kind: "step", id: "AR-7", project: "arcadia", title: "Fix the flaky launch check", since: "2026-12-27T16:00:00.000Z" };
const PR = "https://github.com/pmark/arcadia/pull/12";
const people = [{ id: "ellis", name: "Ellis" }, { id: "rowan", name: "Rowan" }] as Persona[];

const task = {
  id: "task_abc1234", planId: "plan_1", title: "Fix the flaky launch check", acceptance: ["The launch check passes three times in a row"],
  persona: "ellis", status: "failed", dependsOn: [], order: 0, openCardId: "card_1", boardCode: "AR-7",
  attempts: [
    { id: "a1", persona: "ellis", startedAt: "2026-12-27T10:00:00Z", endedAt: "2026-12-27T11:00:00Z", outcome: "failed", summary: "Retrying the check didn't help.", links: [], cause: "code" },
    { id: "a2", persona: "ellis", startedAt: "2026-12-27T12:00:00Z", endedAt: "2026-12-27T13:00:00Z", outcome: "needs-you", summary: "The check depends on the clock.", links: [PR],
      report: { checks: [{ criterion: "The launch check passes three times in a row", met: "partly", evidence: "2 of 3 runs green" }], concerns: ["Is a fake clock acceptable in this check?"] } }
  ]
} as unknown as LoopTask;
const helper = { id: "task_def5678", planId: "plan_1", title: "Write the release note", acceptance: ["x"], persona: "rowan", status: "ready", dependsOn: [], order: 1, attempts: [], openCardId: null } as unknown as LoopTask;
const step = {
  code: "AR-7", project: "arcadia", group: "g", kind: "agent", title: "Fix the flaky launch check", detail: "", taskId: task.id, prs: [PR],
  live: { readAt: "2026-12-27T16:00:00Z", prs: [{ url: PR, repo: "pmark/arcadia", number: 12, title: null, state: "open", checks: "failing", mergeable: "clean", mergedAt: null }] },
  task: { id: task.id, status: "failed", persona: "ellis", pendingMerges: [], openCardId: "card_1", attempts: 2, last: null }
} as unknown as BoardStep;
const card = { id: "card_1", project: "arcadia", taskId: task.id, title: "May the launch check use a fake clock?", createdAt: "2026-12-27T13:00:00Z" } as unknown as DecisionCard;
const message = (id: string, at: string, from: ConversationMessage["from"], text: string, key: string, title = "Fix the flaky launch check"): ConversationMessage =>
  ({ id, project: "arcadia", at, from, parts: [{ kind: "text", text }], thread: { key, title } });
const messages = [
  message("m1", "2026-12-27T14:00:00Z", { kind: "operator" }, "The network is ruled out, it fails offline too. Could it be the time zone?", "step:AR-7"),
  message("m2", "2026-12-27T14:05:00Z", { kind: "persona", persona: "rowan" }, "Unrelated: the docs build is green.", "topic:general", "General")
];
const draft = (id: string, text: string, ref?: string, createdRevision = 1): DraftItem =>
  ({ id, kind: "idea", text, ...(ref ? { ref } : {}), by: "operator", createdRevision, revision: createdRevision, fieldRevisions: {}, lastBy: "operator" }) as unknown as DraftItem;

function input(over: Partial<RecordInput> = {}): RecordInput & { board: Board } {
  return {
    focus, step, task, serves: { plan: "Reliable launches", outcome: "Every launch starts first time." },
    tasks: [task, helper], messages, drafts: [draft("d1", "Idea for elsewhere")], cards: [card], people,
    board: { projects: [], steps: [step] } as unknown as Board,
    ...over
  };
}

describe("the working record (F07)", () => {
  it("fills every part from the step, its thread, worker reports and kept drafts", () => {
    const record = workingRecord(input());
    expect(record.intent.map((l) => l.text)).toEqual(["Fix the flaky launch check", "Reliable launches: Every launch starts first time.", "Done when: The launch check passes three times in a row"]);
    expect(record.evidence.map((l) => l.text)).toEqual(expect.arrayContaining([
      "PR #12 · open · checks failing",
      "The launch check passes three times in a row: met partly. 2 of 3 runs green",
      "The check depends on the clock."
    ]));
    expect(record.ruledOut).toEqual(expect.arrayContaining([
      { text: "Attempt 1 didn't work (where the problem lives: code): Retrying the check didn't help.", basis: "fact", source: "Ellis's report" },
      { text: "The network is ruled out, it fails offline too.", basis: "guess", source: "You in the thread; said, not checked" }
    ]));
    expect(record.openQuestion.map((l) => [l.text, l.basis])).toEqual([
      ["May the launch check use a fake clock?", "fact"],
      ["Is a fake clock acceptable in this check?", "fact"],
      ["Could it be the time zone?", "guess"]
    ]);
    expect(record.nextAction).toEqual({ text: "Answer: May the launch check use a fake clock?", basis: "fact", source: "an open decision waiting on you" });
    expect(record.withoutYou).toEqual([{ text: "Write the release note · Rowan · ready to start", basis: "fact", source: "its plan" }]);
    // Another thread's words never enter this step's record.
    expect(JSON.stringify(record)).not.toContain("docs build");
  });

  it("takes a “Next:” kept beside a board step that has no task or pull request", () => {
    const step = { ...input({}).step!, prs: [], instructions: [{ text: "Open the settings" }] };
    const record = workingRecord(input({ step, task: null, drafts: [draft("d1", "Next: compare both icons", `step:${step.code}`)] }));
    expect(record.nextAction?.text).toBe("compare both icons");
  });

  it("takes the operator's own kept “Next:” beside the step over anything inferred", () => {
    const record = workingRecord(input({ drafts: [draft("d1", "Next: pin the clock in the check and rerun it", task.id, 2), draft("d2", "Next: an older one", PR, 1), draft("d3", "Next: not beside it")] }));
    expect(record.nextAction).toEqual({ text: "pin the clock in the check and rerun it", basis: "fact", source: "your own words, kept beside the step" });
  });

  it("labels an inferred next action a guess, and says nothing it doesn't know", () => {
    const bare = { ...task, openCardId: null, status: "done", attempts: [] } as unknown as LoopTask;
    const quiet = { ...step, task: null } as unknown as BoardStep;
    const record = workingRecord(input({ task: bare, step: quiet, cards: [], messages: [], drafts: [], tasks: [bare] }));
    expect(record.nextAction).toEqual({ text: "Look at why PR #12 fails its checks", basis: "guess", source: "the pull request as last read" });
    expect(record.ruledOut).toEqual([]);
    expect(record.openQuestion).toEqual([]);
    expect(record.withoutYou).toEqual([]);

    const none = workingRecord(input({ task: bare, step: { ...quiet, live: null, prs: [] } as unknown as BoardStep, cards: [], messages: [], drafts: [], tasks: [bare] }));
    expect(none.nextAction).toBeNull();
  });

  it("an operator step's next action is its first unchecked instruction", () => {
    const you = { code: "AR-8", project: "arcadia", kind: "you", title: "Check the log", detail: "", checked: [0], instructions: [{ text: "Open the dashboard" }, { text: "Find last night's line" }], task: null } as unknown as BoardStep;
    const record = workingRecord(input({ focus: { ...focus, id: "AR-8" }, step: you, task: null, cards: [] }));
    expect(record.nextAction).toEqual({ text: "Instruction 2: Find last night's line", basis: "fact", source: "the step's first unchecked instruction" });
    expect(record.evidence[0].text).toBe("1 of 2 instructions checked");
  });
});

describe("coming back (F07)", () => {
  const snapshot: KeptRecord = { focus, at: "2026-12-27T16:52:00.000Z", record: workingRecord(input()), seen: seenKeys(input()) };
  const kept = lookOf(snapshot);

  it("counts as a return only after a while away", () => {
    expect(isReturn(kept, Date.parse(kept.at) + RETURN_AFTER_MS - 1)).toBe(false);
    expect(isReturn(kept, Date.parse("2026-12-28T09:00:00Z"))).toBe(true);
    expect(isReturn(null, Date.now())).toBe(false);
  });

  it("compares with the later of the host's look and this device's, the host's winning a tie", () => {
    const phone = { ...kept, at: "2026-12-28T08:30:00.000Z" };
    expect(laterLook(kept, phone)).toBe(phone);
    expect(laterLook(phone, kept)).toBe(phone);
    expect(laterLook(kept, { ...kept })).toBe(kept);
    expect(laterLook(null, phone)).toBe(phone);
    expect(laterLook(kept, null)).toBe(kept);
  });

  it("says how old a snapshot is", () => {
    const at = Date.parse(snapshot.at);
    expect(ageWords(snapshot.at, at + 20_000)).toBe("less than a minute old");
    expect(ageWords(snapshot.at, at + 60_000)).toBe("1 minute old");
    expect(ageWords(snapshot.at, at + 16 * 3_600_000 + 8 * 60_000)).toBe("16 hours old");
    expect(ageWords(snapshot.at, at + 3 * 86_400_000)).toBe("3 days old");
  });

  it("lists what changed since, oldest first, marking what touches this step", () => {
    const later = [...messages,
      message("m3", "2026-12-27T21:05:00Z", { kind: "persona", persona: "rowan" }, "PR #14 merged, so PR #12's base moved.", "step:AR-7"),
      message("m4", "2026-12-27T22:00:00Z", { kind: "persona", persona: "rowan" }, "NumberTrek checkout checks passed.", "topic:general", "General")];
    const answered = { ...task, openCardId: null, status: "running" } as unknown as LoopTask;
    const now = input({ messages: later, task: answered, cards: [], drafts: [draft("d1", "Idea for elsewhere"), draft("d9", "Next: rebase PR #12", task.id, 3)] });
    const { changes, unknown } = changesSince(kept, workingRecord(now), now);
    expect(changes.map((c) => [c.text, c.touches])).toEqual([
      ["Rowan in “Fix the flaky launch check”: PR #14 merged, so PR #12's base moved.", true],
      ["Rowan in “General”: NumberTrek checkout checks passed.", false],
      ["Kept an idea: Next: rebase PR #12", true],
      ["The next action changed. It was: Answer: May the launch check use a fake clock?", true]
    ]);
    expect(unknown).toEqual([]);
  });

  it("says which sources couldn't be read rather than reporting no change", () => {
    const now = input({ messages: null, drafts: null });
    const { changes, unknown } = changesSince(kept, workingRecord(now), now);
    expect(changes).toEqual([]);
    expect(unknown).toEqual([
      "The project's conversation couldn't be read, so what was said since is unknown.",
      "Kept drafts couldn't be read, so ideas kept since are unknown."
    ]);
  });
});
