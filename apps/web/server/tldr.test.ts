import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Board, ConversationMessage, DecisionCard, LoopProject, LoopTask } from "../src/contract/operator.ts";
import { readCoordinatorEvents } from "../src/contract/coordinator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorRuntime, type CoordinatorTurnInput } from "./coordinator.ts";
import { coordinatorBrief } from "./agentSdkRuntime.ts";
import { operatorAppHandler } from "./host.ts";
import { isTldrAsk, spoken, TLDR_BRIEF, tldrSince, tldrSnapshot } from "./tldr.ts";

const NOW = new Date("2026-03-06T16:00:00Z");

describe("the TLDR ask", () => {
  it.each(["TLDR", "tldr", "tl;dr", "TL;DR?", " tl dr ", "TLDR please", "tldr."])("%j is a TLDR", (text) => expect(isTldrAsk(text)).toBe(true));
  it.each(["TLDR of the pricing thread", "what's the tldr on billing", "please", "", "tldrs"])("%j is an ordinary turn", (text) => expect(isTldrAsk(text)).toBe(false));
});

describe("the skill and the server carry one brief", () => {
  it("matches the text between the skill's markers", () => {
    const skill = readFileSync(join(import.meta.dirname, "../../../.agents/skills/arcadia-tldr/SKILL.md"), "utf8");
    const match = skill.match(/<!-- tldr-brief:start -->\n([\s\S]*?)\n<!-- tldr-brief:end -->/);
    expect(match?.[1]).toBe(TLDR_BRIEF);
  });

  it("joins the coordinator's instructions only on a TLDR turn", () => {
    expect(coordinatorBrief("Garden Club", false, "tldr")).toContain(TLDR_BRIEF);
    expect(coordinatorBrief("Garden Club")).not.toContain("TLDR");
  });
});

const msg = (at: string, text: string, from: ConversationMessage["from"] = { kind: "operator" }): ConversationMessage => ({ id: at, project: "garden", at, from, parts: [{ kind: "text", text }] });

describe("the window", () => {
  it("starts at the previous TLDR, kept between a day and a week back", () => {
    expect(tldrSince([], NOW).toISOString()).toBe("2026-03-05T16:00:00.000Z");
    expect(tldrSince([msg("2026-03-03T08:00:00Z", "tldr"), msg("2026-03-04T08:00:00Z", "TLDR of the seed order")], NOW).toISOString()).toBe("2026-03-03T08:00:00.000Z");
    expect(tldrSince([msg("2026-02-01T08:00:00Z", "TLDR")], NOW).toISOString()).toBe("2026-02-27T16:00:00.000Z");
    expect(tldrSince([msg("2026-03-06T15:00:00Z", "TLDR")], NOW).toISOString()).toBe("2026-03-05T16:00:00.000Z");
  });
});

function task(id: string, status: LoopTask["status"], endedAt: string | null, summary: string, links: string[] = []): LoopTask {
  return {
    id,
    planId: "p1",
    title: `Task ${id}`,
    acceptance: [],
    persona: "ellis",
    status,
    dependsOn: [],
    order: 1,
    openCardId: null,
    attempts: [{ id: `${id}-a1`, persona: "ellis", startedAt: "2026-03-06T09:00:00Z", endedAt, outcome: status === "running" ? null : (status as "done"), summary, links }]
  };
}

const project: LoopProject = {
  slug: "garden",
  title: "Garden Club",
  repoPath: "/tmp/garden",
  memoryIndex: "docs/INDEX.md",
  settings: {} as LoopProject["settings"],
  modules: [],
  proposals: [],
  plans: [{ id: "p2", moduleId: null, title: "Seed swap page", outcome: "", status: "draft", proposalId: null, priority: 1, approvedAt: null }],
  tasks: [
    task("t1", "done", "2026-03-06T10:00:00Z", "Member emails merged.", ["https://github.com/example/garden/pull/218"]),
    task("t2", "done", "2026-03-01T10:00:00Z", "An old result."),
    task("t3", "failed", "2026-03-06T11:00:00Z", "Import timed out twice."),
    task("t4", "running", null, "Halfway through the calendar."),
    task("t5", "needs-you", "2026-03-06T12:00:00Z", "Which plot map should the page use?")
  ]
};

const card: DecisionCard = {
  id: "c1",
  project: "garden",
  taskId: "t6",
  kind: "needs-you",
  questionKey: "q",
  title: "Monthly or annual dues first?",
  body: "Dues pay for the shared tools.",
  links: [],
  options: [
    { id: "m", label: "Monthly" },
    { id: "a", label: "Annual" }
  ] as DecisionCard["options"],
  recommended: "a",
  createdAt: "2026-03-06T13:00:00Z",
  batchId: null,
  answer: null
};

const board = {
  steps: [
    { code: "GC-1", project: "garden", group: "", kind: "you", title: "Restart the app on the Mac", detail: "", minutes: 2, task: null },
    { code: "GC-2", project: "garden", group: "", kind: "agent", title: "Build the seed page", detail: "", doneAt: "2026-03-06T14:00:00Z", doneBy: "merged", prs: ["https://github.com/example/garden/pull/220"], task: null },
    { code: "OT-1", project: "other", group: "", kind: "you", title: "Somebody else's step", detail: "", task: null }
  ],
  killed: false
} as unknown as Board;

describe("the snapshot", () => {
  const lines = tldrSnapshot({ project, cards: [card], board, since: new Date("2026-03-05T16:00:00Z"), now: NOW });
  const text = lines.join("\n");
  const section = (heading: string) => text.split(heading)[1]?.split(/\n(?=[A-Z][^\n]*:\n)/)[0] ?? "";

  it("puts decisions, waiting tasks, draft plans and the operator's own steps under waiting", () => {
    const needs = section("Waiting on the operator:");
    expect(needs).toContain("Monthly / Annual (recommended)");
    expect(needs).toContain("Dues pay for the shared tools.");
    expect(needs).toContain('Task "Task t5"');
    expect(needs).toContain('Plan "Seed swap page"');
    expect(needs).toContain("Restart the app on the Mac");
    expect(needs).not.toContain("Somebody else's step");
  });

  it("lists only what finished in the window, with links", () => {
    const done = section("Finished in the window:");
    expect(done).toContain("pull/218");
    expect(done).toContain("GC-2");
    expect(done).not.toContain("An old result");
  });

  it("reports failures and leaves running work out", () => {
    expect(section("Failed or stuck:")).toContain("Import timed out twice");
    expect(text).not.toContain("Halfway through the calendar");
  });

  it("says when the board couldn't be read and when a list is empty", () => {
    const bare = tldrSnapshot({ project: { ...project, tasks: [], plans: [] }, cards: [], board: null, since: new Date("2026-03-05T16:00:00Z"), now: NOW });
    expect(bare[0]).toContain("couldn't be read");
    expect(bare.filter((l) => l === "- none")).toHaveLength(3);
  });

  it("lists Plan approval cards from Focus under waiting and stuck", () => {
    const lines = tldrSnapshot({ project: { ...project, tasks: [], plans: [] }, cards: [], board: null, since: new Date("2026-03-05T16:00:00Z"), now: NOW, approvals: { needs: ["Plan approval waiting on the operator: \"X\"."], stuck: ["Plan approval \"Y\" didn't go through."] } });
    expect(lines).toContain("- Plan approval waiting on the operator: \"X\".");
    expect(lines).toContain("- Plan approval \"Y\" didn't go through.");
  });
});

describe("cards about finished work", () => {
  const info = (over: Partial<DecisionCard>): DecisionCard => ({ ...card, id: "i", kind: "done", options: [], recommended: null, body: "Result.", ...over });
  const since = new Date("2026-03-05T16:00:00Z");
  const snap = (cards: DecisionCard[]) => tldrSnapshot({ project, cards, board: null, since, now: NOW, timeZone: "America/Los_Angeles" }).join("\n");

  it("tells a finished task once, through its card", () => {
    const text = snap([info({ taskId: "t1", title: "Done: Task t1" })]);
    expect(text.match(/Task t1/g)).toHaveLength(1);
  });

  it("puts an unacknowledged ready-to-merge card under waiting, and keeps acknowledged results", () => {
    const text = snap([info({ id: "m", taskId: "t9", title: "Ready to merge: Seed page" }), info({ id: "k", taskId: "t8", title: "Done: Tool shed", answer: { optionId: "ack" } as DecisionCard["answer"] })]);
    expect(text.split("Finished in the window:")[0]).toContain("Ready to merge: Seed page");
    expect(text.split("Finished in the window:")[1]).toContain("Done: Tool shed");
  });

  it("goes by the board's unmerged pull requests when it knows them", () => {
    const merged = { steps: [{ code: "GC-9", project: "garden", kind: "agent", title: "x", detail: "", task: { id: "t9", pendingMerges: [] } }], killed: false } as unknown as Board;
    const text = tldrSnapshot({ project, cards: [info({ id: "m", taskId: "t9", title: "Ready to merge: Seed page" })], board: merged, since, now: NOW }).join("\n");
    expect(text.split("Finished in the window:")[1]).toContain("Ready to merge: Seed page");
  });

  it("keeps an old merge wait, drops a ready card whose task is no longer done, and still shows a waiting task", () => {
    const old = info({ id: "o", taskId: "t9", title: "Ready to merge: Old page", createdAt: "2026-02-20T10:00:00Z" });
    const reopened = info({ id: "r", taskId: "t3", title: "Ready to merge: Task t3" });
    const doneThenAsked = info({ id: "d", taskId: "t5", title: "Done: Task t5" });
    const text = snap([old, reopened, doneThenAsked]);
    expect(text.split("Finished in the window:")[0]).toContain("Ready to merge: Old page");
    expect(text).not.toContain("Ready to merge: Task t3");
    expect(text.split("Finished in the window:")[0]).toContain('Task "Task t5"');
  });

  it("lets only a task's newest ready-to-merge card speak", () => {
    const first = info({ id: "f1", taskId: "t1", title: "Ready to merge: first try", createdAt: "2026-03-06T08:00:00Z" });
    const second = info({ id: "f2", taskId: "t1", title: "Ready to merge: second try", createdAt: "2026-03-06T11:00:00Z" });
    const text = snap([second, first]);
    expect(text).toContain("second try");
    expect(text).not.toContain("first try");
  });

  it("lets the newest result card speak, and trusts the task's own unmerged list over acknowledgement", () => {
    const ready = info({ id: "a", taskId: "t1", title: "Ready to merge: first try", createdAt: "2026-03-06T08:00:00Z" });
    const doneAgain = info({ id: "b", taskId: "t1", title: "Done: second try", createdAt: "2026-03-06T11:00:00Z" });
    const text = snap([ready, doneAgain]);
    expect(text).not.toContain("first try");
    expect(text.match(/second try/g)).toHaveLength(1);
    const merged = { ...project, tasks: project.tasks.map((t) => (t.id === "t1" ? { ...t, pendingMerges: [] } : t)) };
    const out = tldrSnapshot({ project: merged, cards: [ready], board: null, since, now: NOW }).join("\n");
    expect(out.split("Finished in the window:")[1]).toContain("first try");
  });

  it("keeps a merge wait when a resumed task's newest card is a plain Done", () => {
    const resumed = { ...project, tasks: project.tasks.map((t) => (t.id === "t1" ? { ...t, pendingMerges: ["https://github.com/example/garden/pull/218"] } : t)) };
    const cardsNow = [info({ id: "a", taskId: "t1", title: "Ready to merge: first try", createdAt: "2026-03-06T08:00:00Z" }), info({ id: "b", taskId: "t1", title: "Done: resumed", createdAt: "2026-03-06T11:00:00Z" })];
    const out = tldrSnapshot({ project: resumed, cards: cardsNow, board: null, since, now: NOW }).join("\n");
    expect(out.split("Finished in the window:")[0]).toContain("Done: resumed");
  });

  it("drops an old Done card once its task failed again", () => {
    const text = snap([info({ id: "x", taskId: "t3", title: "Done: before the failure" })]);
    expect(text).not.toContain("before the failure");
    expect(text.split("Failed or stuck:")[1]).toContain("Import timed out twice");
  });

  it("keeps an older task record's unacknowledged merge wait, even where the board says none", () => {
    const board0 = { steps: [{ code: "GC-1", project: "garden", kind: "agent", title: "x", detail: "", task: { id: "t1", pendingMerges: [] } }], killed: false } as unknown as Board;
    const out = tldrSnapshot({ project, cards: [info({ id: "a", taskId: "t1", title: "Ready to merge: legacy" })], board: board0, since, now: NOW }).join("\n");
    expect(out.split("Finished in the window:")[0]).toContain("Ready to merge: legacy");
  });

  it("names the waiting pull request when the newest card has no link", () => {
    const url = "https://github.com/example/garden/pull/218";
    const resumed = { ...project, tasks: project.tasks.map((t) => (t.id === "t1" ? { ...t, pendingMerges: [url] } : t)) };
    const out = tldrSnapshot({ project: resumed, cards: [info({ id: "b", taskId: "t1", title: "Done: resumed", links: [] })], board: null, since, now: NOW }).join("\n");
    expect(out.split("Finished in the window:")[0]).toContain(url);
  });

  it("never lists a done task with unmerged pull requests as finished, card or not", () => {
    const url = "https://github.com/example/garden/pull/230";
    const waiting = { ...project, tasks: project.tasks.map((t) => (t.id === "t1" ? { ...t, pendingMerges: [url] } : t)) };
    const out = tldrSnapshot({ project: waiting, cards: [], board: null, since, now: NOW }).join("\n");
    expect(out.split("Finished in the window:")[0]).toContain(`Unmerged: ${url}`);
    expect(out.split("Finished in the window:")[1]).not.toContain("Task t1");
  });

  it("dates a wait older than six days", () => {
    const text = snap([info({ id: "o2", taskId: "t9", title: "Ready to merge: Old page", createdAt: "2026-02-20T18:00:00Z" })]);
    expect(text).toContain("Fri, Feb 20, 10:00 AM");
  });

  it("gives times in the operator's zone, as a voice reads them", () => {
    expect(spoken("2026-03-06T05:18:00Z", "America/Los_Angeles")).toBe("Thu 9:18 PM");
    expect(snap([])).toContain("(America/Los_Angeles)");
    expect(snap([])).toContain("window since Thu, Mar 5, 8:00 AM");
    expect(() => spoken("2026-03-06T05:18:00Z", "Not/AZone")).not.toThrow();
  });
});

describe("a TLDR turn through the coordinator", () => {
  it("hands the runtime the skin and the snapshot; an ordinary turn gets neither", async () => {
    const seen: CoordinatorTurnInput[] = [];
    const runtime: CoordinatorRuntime = {
      async *turn(input) {
        seen.push(input);
        yield { kind: "done", text: "Nothing needs you." };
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
      for (const text of ["TLDR", "Check the layout on a phone.", "How is it going?"]) {
        const res = await fetch(`http://127.0.0.1:${port}/api/v1/projects/${slug}/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
        expect(res.ok).toBe(true);
        for await (const _ of readCoordinatorEvents(res.body!)) void _;
      }
    } finally {
      server.close();
    }
    expect(seen[0].skin).toBe("tldr");
    expect(seen[0].actions).toBeUndefined();
    expect(seen[1].actions).toHaveLength(1);
    expect(seen[2].actions).toBeUndefined();
    expect(seen[0].snapshot?.join("\n")).toContain("Waiting on the operator:");
    expect(seen[0].context.join("\n")).not.toContain("TLDR snapshot");
    expect(seen[1].skin).toBeUndefined();
    expect(seen[1].snapshot).toBeUndefined();
  });
});
