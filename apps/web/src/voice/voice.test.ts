import { describe, expect, it } from "vitest";
import { matchProject, normalize, parse, resolveOption } from "./grammar.ts";
import { cardSentence, confirmSentence, planStartResult, planStartSentence, portfolioSummary, projectSentence, routeSentence } from "./sentences.ts";
import { frontsOf, needCount, needsOf } from "../views/one.ts";
import { taskWords } from "./VoiceProvider.tsx";
import { coalesce, diffActivity, type Snapshot } from "./activity.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import type { DecisionCard, LoopPlan, LoopTask, Portfolio } from "../contract/operator.ts";

const projects = [
  { slug: "ppn", title: "Private Practice Now" },
  { slug: "numbertrek", title: "NumberTrek" },
  { slug: "midi-opener", title: "MIDI Opener" },
  { slug: "arcadia", title: "Arcadia" }
];

describe("grammar", () => {
  it("normalizes punctuation, case and please", () => {
    expect(normalize("  What's NEW, please? ")).toBe("whats new");
  });

  it.each([
    ["What's new?", { kind: "summary" }],
    ["catch me up", { kind: "summary" }],
    ["read the card", { kind: "read-card" }],
    ["next card", { kind: "next-card" }],
    ["option two", { kind: "choose", option: { index: 2 } }],
    ["option to", { kind: "choose", option: { index: 2 } }],
    ["choose option 3", { kind: "choose", option: { index: 3 } }],
    ["pick the first", { kind: "choose", option: { index: 1 } }],
    ["the recommended one", { kind: "choose", option: { recommended: true } }],
    ["approve ship it", { kind: "choose", option: { label: "ship it" } }],
    ["yes", { kind: "confirm" }],
    ["never mind", { kind: "cancel" }],
    ["stop", { kind: "stop" }],
    ["undo", { kind: "undo" }],
    ["pause", { kind: "pause", slug: null }],
    ["pause PPN", { kind: "pause", slug: "ppn" }],
    ["resume private practice now", { kind: "resume", slug: "ppn" }],
    ["how is NumberTrek", { kind: "project-summary", slug: "numbertrek" }],
    ["go to midi opener", { kind: "go", target: { kind: "project", slug: "midi-opener" } }],
    ["Number Trek", { kind: "go", target: { kind: "project", slug: "numbertrek" } }],
    ["go home", { kind: "go", target: { kind: "portfolio" } }],
    ["show docs", { kind: "go", target: { kind: "tab", tab: "docs" } }],
    ["seen", { kind: "seen" }],
    ["open messages", { kind: "companion", open: true }],
    ["messages", { kind: "companion", open: true }],
    ["close messages", { kind: "companion", open: false }],
    ["show chat", { kind: "go", target: { kind: "tab", tab: "talk" } }]
  ])("%s", (said, want) => {
    expect(parse(said, projects)).toEqual(want);
  });

  it.each([
    ["show it on the big screen", "stage"],
    ["Show on big screen", "stage"],
    ["put this on the TV", "stage"],
    ["on the laptop", "stage"],
    ["big screen", "stage"],
    ["send it back to the big screen", "stage"],
    ["bring it to my phone", "phone"],
    ["Bring to phone", "phone"],
    ["on my phone", "phone"],
    ["show it here", "here"],
    ["bring it back here", "here"],
    ["show here", "here"],
    ["put it on the other screen", "other"],
    ["switch screens", "other"],
    ["move it to the big screen", "stage"],
    ["move it to my phone", "phone"],
    ["move this to the TV", "stage"]
  ])("moves the view: %s", (said, to) => {
    expect(parse(said, projects)).toEqual({ kind: "move-view", to });
  });

  it.each([
    ["show me midi opener", { kind: "go", target: { kind: "project", slug: "midi-opener" } }],
    ["take me to ppn", { kind: "go", target: { kind: "project", slug: "ppn" } }],
    ["open the remote", { kind: "go", target: { kind: "remote" } }]
  ])("still goes places: %s", (said, want) => {
    expect(parse(said, projects)).toEqual(want);
  });

  it("keeps the operator's casing for a new task", () => {
    expect(parse("Add a task: Export invoices as PDF", projects)).toEqual({ kind: "add-task", text: "Export invoices as PDF", slug: null });
  });

  it.each([
    ["what needs me", { kind: "summary" }],
    ["What needs me?", { kind: "summary" }],
    ["answer A", { kind: "choose", option: { index: 1 } }],
    ["Answer B.", { kind: "choose", option: { index: 2 } }],
    ["answer see", { kind: "choose", option: { index: 3 } }],
    ["option b", { kind: "choose", option: { index: 2 } }],
    ["answer two", { kind: "choose", option: { index: 2 } }],
    ["start plan", { kind: "start-plan", name: null, slug: null }],
    ["start the plan", { kind: "start-plan", name: null, slug: null }],
    ["start the billing plan", { kind: "start-plan", name: "billing", slug: null }],
    ["Start plan Export notes as PDF", { kind: "start-plan", name: "export notes as pdf", slug: null }],
    ["start the billing plan in PPN", { kind: "start-plan", name: "billing", slug: "ppn" }],
    ["start plan billing in private practice now", { kind: "start-plan", name: "billing", slug: "ppn" }],
    ["start a new project", { kind: "go", target: { kind: "new-project" } }],
    ["add task", { kind: "unknown", text: "add task" }],
    ["add a task to PPN: PDF export", { kind: "add-task", text: "PDF export", slug: "ppn" }],
    ["Add a task to Private Practice Now send receipts", { kind: "add-task", text: "send receipts", slug: "ppn" }],
    ["add a task in the arcadia project tidy logs", { kind: "add-task", text: "tidy logs", slug: "arcadia" }],
    ["add a task to export invoices", { kind: "add-task", text: "export invoices", slug: null }],
    ["new task fix the logo", { kind: "add-task", text: "fix the logo", slug: null }]
  ])("understands %s", (said, want) => {
    expect(parse(said, projects)).toEqual(want);
  });

  it("keeps the quick-task syntax out of a dictated task", () => {
    expect(taskWords("Billing: PDF export -- one page @ellis")).toBe("Billing PDF export one page at ellis");
    expect(taskWords("  PDF   export ")).toBe("PDF export");
  });

  it("sends words to the coordinator verbatim", () => {
    expect(parse("Ask Rowan why the build failed", projects)).toEqual({ kind: "tell", text: "Ask Rowan why the build failed" });
  });

  it("does not guess at unknown words", () => {
    expect(parse("make me a sandwich", projects)).toEqual({ kind: "unknown", text: "make me a sandwich" });
    expect(parse("pause the moon", projects).kind).toBe("unknown");
  });

  it("refuses a project name that matches two equally", () => {
    expect(matchProject("opener", [...projects, { slug: "door", title: "Door Opener" }])).toBeNull();
  });

  it("resolves option references", () => {
    const options = [
      { id: "a", label: "Ship it" },
      { id: "b", label: "Hold for review" }
    ];
    expect(resolveOption({ index: 2 }, options, "a")?.id).toBe("b");
    expect(resolveOption({ index: 5 }, options, "a")).toBeNull();
    expect(resolveOption({ recommended: true }, options, "a")?.id).toBe("a");
    expect(resolveOption({ label: "hold" }, options, null)?.id).toBe("b");
    expect(resolveOption({ label: "two" }, options, null)?.id).toBe("b");
  });
});

const card: DecisionCard = {
  id: "c1",
  project: "ppn",
  taskId: null,
  kind: "needs-you",
  questionKey: "q",
  title: "Which invoice layout",
  body: "",
  links: [],
  options: [
    { id: "a", label: "Simple", consequence: "One page, totals only" },
    { id: "b", label: "Detailed", consequence: "Line items and tax" }
  ],
  recommended: "b",
  createdAt: "2026-12-10T00:00:00Z",
  batchId: null,
  answer: null
};

describe("sentences", () => {
  it("reads a card as question, numbered options, recommendation", () => {
    expect(cardSentence(card, "Private Practice Now")).toBe(
      "Private Practice Now. Which invoice layout? Option 1, Simple: One page, totals only. Option 2, Detailed: Line items and tax. Recommended: option 2."
    );
    expect(confirmSentence(card, 1)).toBe("Option 2, Detailed. Line items and tax. Say yes to answer, or cancel.");
  });

  it("reads a card with everyday words by its sentence, facts, technical title and safe pick", () => {
    const permit = {
      ...card,
      title: "Ellis wants to run a shell command (cd, pnpm)",
      options: [
        { id: "allow", label: "Allow once", consequence: "The worker may run it this once" },
        { id: "deny", label: "Don't allow", consequence: "The worker is told no" }
      ],
      recommended: null,
      plain: { sentence: "The builder wants to put PPN live", happens: "The new version replaces the old", undo: "Usually", cost: "Usually nothing", seenBy: "Everyone who visits", tier: "always-ask" as const, safe: { label: "Not yet", optionId: "deny" }, request: "npx wrangler deploy" }
    };
    expect(cardSentence(permit, "PPN")).toBe(
      "PPN. The builder wants to put PPN live. It happens: The new version replaces the old. Undo: Usually. Costs: Usually nothing. Seen by: Everyone who visits. In technical words: Ellis wants to run a shell command (cd, pnpm). Rule: always ask. Option 1, Allow once: The worker may run it this once. Option 2, Don't allow: The worker is told no. Safe pick: Not yet, option 2."
    );
    expect(cardSentence({ ...permit, answer: { optionId: "deny", note: null, answeredAt: "2026-12-12T00:00:00Z", by: "operator" as const } })).toBe("The builder wants to put PPN live. Already answered: Don't allow.");
    // A worker ask's risk and the reason it reached the operator are read too, after the four facts.
    expect(cardSentence({ ...permit, plain: { ...permit.plain, risk: "High: it reaches the live project", why: "Going live always asks you" } })).toContain(
      "Seen by: Everyone who visits. Risk: High: it reaches the live project. Why you're asked: Going live always asks you. In technical words:"
    );
  });

  it("reads words without the exact request as an older card, like the screen", () => {
    const old = { ...card, title: "Ellis wants to run a shell command", options: [{ id: "deny", label: "Don't allow", consequence: "The worker is told no" }], recommended: null,
      plain: { sentence: "The builder wants to tidy up", happens: "x", undo: "x", cost: "x", seenBy: "x", tier: "check" as const, safe: { label: "Don't allow", optionId: "deny" } } };
    expect(cardSentence(old)).not.toContain("tidy up");
  });

  it("reads an informational card with how to clear it", () => {
    expect(cardSentence({ ...card, kind: "done", title: "PDF export merged", options: [], body: "PR 12 merged. More detail." })).toBe(
      "PDF export merged. PR 12 merged. Say seen to clear it."
    );
  });

  it("reads a card Arcadia closed as closed, with its reason", () => {
    const closed = { ...card, answer: { optionId: null, note: "The worker has ended.", answeredAt: "2026-12-12T00:00:00Z", by: "arcadia" as const } };
    expect(cardSentence(closed)).toMatch(/Closed by Arcadia: The worker has ended\.$/);
  });

  it("reads a route as stop k of n", () => {
    const plan: LoopPlan = { id: "p", moduleId: null, title: "Billing", outcome: "", status: "approved", proposalId: null, priority: 1, approvedAt: null };
    const task = (id: string, order: number, status: LoopTask["status"]): LoopTask => ({
      id, planId: "p", title: `Task ${id}`, acceptance: [], persona: "ellis", status, dependsOn: [], order, attempts: [], openCardId: null
    });
    expect(routeSentence(plan, [task("a", 1, "done"), task("b", 2, "running"), task("c", 3, "ready")])).toBe("Billing: stop 2 of 3. Ellis is working on Task b.");
    expect(routeSentence(plan, [task("a", 1, "done"), task("b", 2, "done")])).toBe("Billing: all 2 stops done.");
    expect(routeSentence({ ...plan, status: "draft" }, [])).toBe("Billing: a draft, waiting for your approval.");
  });

  it("summarizes the fixture portfolio, leading with what needs you", async () => {
    const source = createFixtureSource();
    const portfolio = await source.portfolio();
    const open = await source.cards({ open: true });
    const { fronts } = frontsOf(open, null, { on: true, waiting: 2 });
    const line = portfolioSummary(portfolio, needsOf(fronts, new Set(), true));
    // The home screen's own count: each finished change is one.
    expect(line).toMatch(new RegExp(`^${needCount(fronts, new Set())} things need you\\. First, in .+: `));
    expect(line).toMatch(/projects?:/);
    const project = await source.project("ppn");
    expect(projectSentence(project, 1)).toMatch(/^Private Practice Now: /);
  });

  it("says what the home screen says once things are put off, or can't be read", async () => {
    const source = createFixtureSource();
    const portfolio = await source.portfolio();
    const { fronts } = frontsOf(await source.cards({ open: true }), null, { on: true, waiting: 2 });
    const all = new Set(fronts.map(({ key }) => key));
    // All but one put off: the one left is counted and named.
    const last = fronts[fronts.length - 1];
    const one = portfolioSummary(portfolio, needsOf([...fronts.slice(0, -1), { ...last, key: "left" }], all, true));
    expect(one).toMatch(last.kind === "merge" ? /^2 things need you\. First: / : /^1 thing needs you\. First/);
    expect(portfolioSummary(portfolio, needsOf(fronts, all, true))).toMatch(/^Nothing else needs you\. (?!First)/);
    // A zero it isn't sure of is never said as calm.
    expect(portfolioSummary(portfolio, needsOf([], new Set(), false))).toMatch(/^Arcadia can't tell yet whether anything needs you\./);
  });
});

describe("plan start sentences", () => {
  const plan: LoopPlan = { id: "p", moduleId: null, title: "Billing", outcome: "", status: "draft", proposalId: null, priority: 1, approvedAt: null };
  const task = (id: string, order: number, status: LoopTask["status"]): LoopTask => ({
    id, planId: "p", title: `Task ${id}`, acceptance: ["works"], persona: "ellis", status, dependsOn: [], order, attempts: [], openCardId: null
  });

  it("reads back a draft: it approves the plan and names the first step and who works it", () => {
    expect(planStartSentence(plan, [task("a", 1, "ready"), task("b", 2, "ready")], "PPN")).toBe(
      "Start Billing in PPN. This approves it and starts its first step, Task a, now. Ellis will work on it. 2 steps. Say yes to start it, or cancel."
    );
  });

  it("reads back an approved plan part way through, and one with nothing ready", () => {
    expect(planStartSentence({ ...plan, status: "approved" }, [task("a", 1, "done"), task("b", 2, "ready")], "PPN")).toBe(
      "Start Billing in PPN. This starts its next step, Task b, now. Ellis will work on it. 2 steps. Say yes to start it, or cancel."
    );
    expect(planStartSentence({ ...plan, status: "approved" }, [task("a", 1, "running")], "PPN")).toBe(
      "Start Billing in PPN. No step is ready to start yet, so nothing starts now. 1 step. Say yes to start it, or cancel."
    );
  });

  it("says who started, or the loop's reason nothing did", () => {
    expect(planStartResult({ plan: { ...plan, status: "approved" }, taskId: "a", note: null }, [task("a", 1, "running")])).toBe("Started Billing. Ellis is on Task a.");
    expect(planStartResult({ plan: { ...plan, status: "approved" }, taskId: null, note: "The project is paused" }, [])).toBe("Billing is approved, but nothing started. The project is paused.");
  });
});

describe("activity", () => {
  const base: Portfolio = {
    id: "p",
    title: "P",
    brand: null,
    projects: [
      { slug: "ppn", title: "PPN", brand: null, summary: "", health: "working", openCards: 0, counts: { ready: 2, running: 1, "needs-you": 0, done: 1, failed: 0, skipped: 0 }, paused: false, lastActivityAt: null }
    ]
  };
  const snap = (patch: Partial<Portfolio["projects"][0]>, open: DecisionCard[] = []): Snapshot => ({
    portfolio: { ...base, projects: [{ ...base.projects[0], ...patch }] },
    open
  });

  it("says nothing on the first reading", () => {
    expect(diffActivity(null, snap({}))).toEqual([]);
  });

  it("reports a new card, a finished task and a pause in words", () => {
    const a = snap({});
    const b = snap({ counts: { ...base.projects[0].counts, done: 2, running: 0 } }, [{ ...card, project: "ppn" }]);
    const events = diffActivity(a, b);
    expect(events.map((e) => [e.status, e.text])).toEqual([
      ["attention", "New card in PPN: Which invoice layout"],
      ["done", "PPN: a task done"]
    ]);
    expect(diffActivity(b, snap({ paused: true })).map((e) => e.text)).toEqual(["Answered in PPN: Which invoice layout", "PPN paused"]);
  });

  it("coalesces many updates into one sentence", () => {
    const ev = (text: string, status: "done" | "attention" = "done") => ({ id: text, at: "", status, text, project: null });
    expect(coalesce([ev("A"), ev("B")])).toBe("A. B.");
    expect(coalesce([ev("A", "attention"), ev("B"), ev("C")])).toBe("1 new card. 3 updates. Latest: C.");
  });
});
