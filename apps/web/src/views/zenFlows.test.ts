import { describe, expect, it } from "vitest";
import type { DecisionCard, PlainAsk, ProjectSummary } from "../contract/operator.ts";
import { fixtureCards, fixtureProjects } from "../fixtures/data.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { askForPlan } from "../client/zenPlan.ts";
import { parse } from "../voice/grammar.ts";
import {
  finishedLine,
  markName,
  markSaid,
  planReadBack,
  planRequest,
  sinceWords,
  suggestProjects,
  tellMe,
  ZEN_UNEXPLAINED,
  zenAskView,
  zenResult,
  zenState,
  zenWords
} from "./zen.ts";

/** The four walks of the Zen design (docs/design/zen/README.md §5), on Zen's own words and the calls under them. */

const project = (slug: string, title: string, extra: Partial<ProjectSummary> = {}): ProjectSummary => ({
  slug,
  title,
  brand: null,
  summary: "",
  health: "working",
  openCards: 0,
  counts: {} as ProjectSummary["counts"],
  paused: false,
  lastActivityAt: null,
  ...extra
});
const card = (id: string, extra: Partial<DecisionCard> = {}): DecisionCard => ({
  id,
  project: "number-trek",
  taskId: null,
  kind: "needs-you",
  questionKey: `q:${id}`,
  title: "Pick a sound library?",
  body: "",
  links: [],
  options: [],
  recommended: null,
  createdAt: "2026-12-13T00:00:00Z",
  batchId: null,
  answer: null,
  ...extra
});
const plain = (extra: Partial<PlainAsk> = {}): PlainAsk => ({
  sentence: "The builder wants to add a sound library",
  happens: "adds one package",
  undo: "easy",
  cost: "nothing",
  seenBy: "only you",
  tier: "check",
  safe: { label: "Don't allow", optionId: "deny" },
  request: "pnpm add howler",
  ...extra
});
const allowDeny = [
  { id: "allow", label: "Allow once", consequence: "The builder adds it." },
  { id: "deny", label: "Don't allow", consequence: "The builder carries on without it." }
];
const trek = project("number-trek", "Number Trek");
const projects = [trek, project("garden", "Garden"), project("ppn", "PPN")];

describe("plain words, enforced (§6)", () => {
  it("passes everyday words and refuses ids, links, paths, commands, personas, jargon and slugs", () => {
    for (const ok of ["The builder wants to add a sound library.", "Number Trek: start the sound plan?", "Let players save their progress in the garden.", "Arcadia needs a decision."]) {
      expect(zenWords(ok, projects), ok).toBe(ok);
    }
    for (const leak of [
      "Retry task_9d84ffb6c8",
      "Attempt att_dc81e6dca3 failed",
      "Answer card-12 first",
      "See https://github.com/pmark/arcadia",
      "Merged in #3536",
      "Merged in PR 12",
      "Edit src/loop/tick.ts",
      "Write /Users/op/notes",
      "On branch loop/task_9d84",
      "Run `pnpm test`",
      "pnpm add howler",
      "Use the --force flag",
      "Ellis wants to run a shell command (pnpm)",
      "Sage found a problem",
      "The next tick starts it",
      "The worker stopped",
      "Three criteria are unmet",
      "The Decision is waiting",
      "Commit 8022e78e6 is in",
      "number-trek is waiting"
    ]) {
      expect(zenWords(leak, projects), leak).toBeNull();
    }
    expect(zenWords("", projects)).toBeNull();
  });

  it("never shows a slug or id for a project whose name or summary would leak", () => {
    const odd = project("x-1", "plan-7 rewrite", { summary: "Fix src/app.ts" });
    expect(markName(odd, false, [odd])).toBe("a project, working");
    expect(markSaid(odd, [odd])).toBe("A project.");
    const state = zenState({ id: "p", title: "P", brand: null, projects: [trek] }, [card("a", { title: "Ellis wants to run a shell command (pnpm)", options: allowDeny })]);
    expect(state.line).toBe(`Number Trek: ${ZEN_UNEXPLAINED}`);
  });

  it("shows nothing that leaks for any card the fixtures hold", () => {
    const cards = fixtureCards();
    const all = fixtureProjects();
    const summaries = all.map((p) => project(p.slug, p.title));
    const ids = cards.flatMap((c) => [c.id, c.taskId ?? ""]).filter(Boolean);
    const slugs = all.filter((p) => p.slug !== p.title.toLowerCase()).map((p) => p.slug);
    const forbidden = [...ids, ...slugs, "Ellis", "Rowan", "Sage", "Mira", "Iris", "Nadia", "Quinn", "tick", "worker", "attempt", "criteria", "`", "http"];
    expect(cards.length).toBeGreaterThan(3);
    for (const c of cards) {
      const view = zenAskView(c, summaries);
      const shown = [view.sentence, view.line, ...view.facts.map((f) => f.value), ...view.big.map((b) => b.label), ...view.other.map((b) => b.label)];
      for (const choice of [...view.big, ...view.other]) shown.push(zenResult(c, choice, null, summaries));
      for (const words of shown) {
        for (const bad of forbidden) expect(words.includes(bad), `${c.id}: "${words}" shows "${bad}"`).toBe(false);
      }
    }
  });
});

describe("answer it (§3.2, §3.3, §5.2)", () => {
  it("two options: the suggested one first, marked in words, the other second; the exact words stay behind the toggle", () => {
    const view = zenAskView(card("a", { questionKey: "permit:w:1", plain: plain(), options: allowDeny, recommended: "allow" }), projects);
    expect(view.sentence).toBe("The builder wants to add a sound library.");
    expect(view.facts).toEqual([
      { term: "Happens", value: "adds one package" },
      { term: "Undo", value: "easy" },
      { term: "Costs", value: "nothing" },
      { term: "Seen by", value: "only you" },
      { term: "Time waiting", value: "Unknown" },
      { term: "Time eligible for help", value: "Unknown" }
    ]);
    expect(view.big.map((b) => [b.label, b.suggested])).toEqual([
      ["Allow once", true],
      ["Don't allow", false]
    ]);
    expect(view).toMatchObject({ other: [], lookCloser: false, confirm: false, exact: "pnpm add howler" });
  });

  it("three or more: the suggested pick and the safe pick are big, the rest wait behind Other choices", () => {
    const options = [
      { id: "allow", label: "Allow once", consequence: "" },
      { id: "run", label: "Allow for this job", consequence: "" },
      { id: "deny", label: "Don't allow", consequence: "" },
      { id: "ask", label: "Ask me each time", consequence: "" }
    ];
    const view = zenAskView(card("a", { questionKey: "permit:w:1", plain: plain(), options, recommended: "allow" }), projects);
    expect(view.big.map((b) => b.optionId)).toEqual(["allow", "deny"]);
    expect(view.other.map((b) => b.optionId)).toEqual(["run", "ask"]);
    // No safe pick: the next option is the second big button.
    const loose = zenAskView(card("b", { options, recommended: "run" }), projects);
    expect(loose.big.map((b) => b.optionId)).toEqual(["run", "allow"]);
    expect(loose.other.map((b) => b.optionId)).toEqual(["deny", "ask"]);
  });

  it("a notice has one button, Got it", () => {
    const view = zenAskView(card("a", { kind: "done", title: "The level map is finished" }), projects);
    expect(view.big).toEqual([{ optionId: null, label: "Got it", consequence: "", suggested: false }]);
    expect(zenResult(card("a"), view.big[0], null)).toBe("Got it.");
  });

  it("offers to open the outage in Focus without offering an answer", () => {
    const view = zenAskView(card("a", {
      kind: "product-outage",
      title: "Example website is having a problem",
      body: "Customers are affected. HTTP 503. First seen 2026-12-21 18:05 UTC."
    }), projects);
    expect(view).toMatchObject({
      sentence: "Example website is having a problem.",
      line: "Customers are affected. HTTP 503. First seen 2026-12-21 18:05 UTC.",
      big: [],
      other: [],
      lookCloser: true
    });
  });

  it("never offers one tap on what it can't explain: the safe pick and Look closer only", () => {
    const unknown = zenAskView(
      card("a", { questionKey: "permit:w:1", plain: plain({ sentence: "The builder wants to do something technical I can't explain simply.", tier: "never-routine" }), options: allowDeny }),
      projects
    );
    expect(unknown.big.map((b) => b.optionId)).toEqual(["deny"]);
    expect(unknown.lookCloser).toBe(true);
    const risky = zenAskView(card("b", { questionKey: "permit:w:2", plain: plain({ sentence: "The builder wants to delete a folder", tier: "never-routine" }), options: allowDeny }), projects);
    expect(risky).toMatchObject({ sentence: "The builder wants to delete a folder.", lookCloser: true });
    expect(risky.big.map((b) => b.optionId)).toEqual(["deny"]);
    // An older permission ask without everyday words, or a title that would leak: Arcadia's own sentence, Look closer and Not now.
    const bare = zenAskView(card("c", { questionKey: "permit:w:3", title: "Ellis wants to run a shell command (pnpm)", body: "pnpm add howler", options: allowDeny }), projects);
    expect(bare).toMatchObject({ sentence: ZEN_UNEXPLAINED, line: "Look closer?", big: [], lookCloser: true, exact: "pnpm add howler" });
  });

  it("an always-ask pick is read back before it goes", () => {
    const view = zenAskView(
      card("a", { questionKey: "permit:w:1", plain: plain({ sentence: "The builder wants to publish the game", tier: "always-ask", safe: { label: "Not yet", optionId: "deny" } }), options: allowDeny }),
      projects
    );
    expect(view.confirm).toBe(true);
    expect(view.lookCloser).toBe(false);
  });

  it("says the result in plain words, and never the loop's jargon", () => {
    expect(zenResult(card("a", { options: allowDeny }), { optionId: "allow", consequence: "The builder adds it." }, trek)).toBe("Done. The builder adds it.");
    expect(zenResult(card("a"), { optionId: "x", consequence: "Starts on the next tick." }, trek)).toBe("Done.");
  });
});

describe("start a plan (§4.4 to §4.8, §5.3)", () => {
  it("suggests the project the words name, then the last one used, then the latest active", () => {
    const list = [
      project("a", "Garden Log", { lastActivityAt: "2026-12-13T01:00:00Z" }),
      project("b", "Number Trek", { lastActivityAt: "2026-12-12T01:00:00Z" }),
      project("c", "PPN", { lastActivityAt: "2026-12-13T05:00:00Z" })
    ];
    expect(suggestProjects(list, "let players save in number trek").map((p) => p.slug)).toEqual(["b", "c", "a"]);
    expect(suggestProjects(list, "let players save", "a").map((p) => p.slug)).toEqual(["a", "c", "b"]);
    expect(suggestProjects(list, "let players save").map((p) => p.slug)).toEqual(["c", "a", "b"]);
  });

  it("reads back before sending and sends a request for a draft, never a start", () => {
    expect(planReadBack("Number Trek", "let players save their progress.")).toBe("Ask Arcadia to plan this for Number Trek: “let players save their progress”.");
    expect(planRequest(" let players save their progress ")).toBe("Please draft a plan for this, for me to start when it's ready: let players save their progress");
  });

  it("with no live planner, the words wait in the project's conversation, and nothing is approved", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    const slug = (await source.portfolio()).projects[0].slug;
    const approved = async () => (await source.project(slug)).plans.filter((p) => p.status === "approved").map((p) => p.id);
    const before = await approved();
    expect(await askForPlan(source, false, slug, "let players save their progress")).toBe("waiting");
    const said = await source.conversation(slug);
    expect(said.some((m) => m.from.kind === "operator" && m.parts.some((p) => p.kind === "text" && p.text === planRequest("let players save their progress")))).toBe(true);
    expect(await approved()).toEqual(before);
  });

  it("with a live planner, the turn starts and Zen doesn't wait for the draft", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      sent.push(String(init?.body));
      const said = { kind: "said", message: { id: "m1", project: "x", at: "2026-12-13T00:00:00Z", from: { kind: "operator" }, parts: [] } };
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`event: said\ndata: ${JSON.stringify(said)}\n\n`));
          // The planner's reply never comes in this test: Zen must not wait for it.
        }
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    try {
      expect(await askForPlan(source, true, "nt", "let players save", async () => true)).toBe("planning");
      expect(JSON.parse(sent[0])).toEqual({ text: planRequest("let players save") });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("the draft comes back as a Start it? ask, and Start approves it through the same answer call", async () => {
    const source = createFixtureSource({ latencyMs: 0 });
    const slug = (await source.portfolio()).projects[0].slug;
    const plan = await source.draftPlan!(slug, {
      title: "Save your progress",
      outcome: "Players keep their place.",
      acceptance: ["A saved game reopens"],
      steps: [{ title: "Save the player's level", acceptance: ["saved"] }]
    });
    const portfolio = await source.portfolio();
    const ask = (await source.cards({ open: true })).find((c) => c.questionKey === `momentum:asked:${plan.id}`)!;
    expect(ask).toBeDefined();
    const view = zenAskView(ask, portfolio.projects);
    expect(view.sentence).toBe('Start "Save your progress"?');
    expect(view.line).toBe("1 step. The first: Save the player's level.");
    expect(view.big.map((b) => [b.label, b.suggested])).toEqual([
      ["Start it", true],
      ["Not now", false]
    ]);
    const here = portfolio.projects.find((p) => p.slug === slug)!;
    // While the answer waits with Undo, nothing has been approved yet, so Zen doesn't say "Started".
    expect(zenResult(ask, view.big[0], here, portfolio.projects)).toBe("Starting it.");
    expect(zenResult(ask, view.big[1], here, portfolio.projects)).toBe("Not now. It waits until you start it.");
    const answered = await source.answerCard(ask.id, { optionId: "start-all" });
    expect((await source.project(slug)).plans.find((p) => p.id === plan.id)?.status).toBe("approved");
    expect(zenResult(answered, view.big[0], here, portfolio.projects)).toBe("Started. The builder takes the first step next.");
    expect(zenResult(answered, view.big[0], { ...here, paused: true }, portfolio.projects)).toMatch(/^It's ready, but .+ is paused, so nothing starts yet\.$/);
  });

  it("a Start the host refused says the plan stays a draft, never Started", () => {
    const ask = card("s2", {
      questionKey: "momentum:asked:plan-9",
      title: 'Start "Save your progress"?',
      options: [
        { id: "start-all", label: "Start it", consequence: "It is approved." },
        { id: "later", label: "Not now", consequence: "Nothing starts." }
      ]
    });
    const refused = { ...ask, answer: { optionId: "start-all", note: null, answeredAt: "2026-12-14T03:00:00Z", by: "operator" as const, refused: ['Task "Save" has no acceptance criteria; every task needs at least one before approval.'] } };
    const start = { optionId: "start-all", consequence: "It is approved." };
    expect(zenResult(refused, start, null)).toBe("It didn't start: Arcadia couldn't approve the plan. It waits as a draft in Plans.");
    // The dry-project card names several drafts; one refused among them doesn't mean none started.
    const several = { ...refused, questionKey: "momentum:drafts:plan-1,plan-9" };
    expect(zenResult(several, start, null)).toBe("Not everything started: Arcadia couldn't approve one plan. It waits as a draft in Plans.");
    expect(zenResult({ ...several, answer: { ...refused.answer, refused: ["a", "b"] } }, start, null)).toBe("Not everything started: Arcadia couldn't approve 2 plans. They wait as drafts in Plans.");
    // A refusal outranks a paused project's "It's ready".
    expect(zenResult(refused, start, { slug: "nt", title: "Number Trek", paused: true })).not.toMatch(/ready|Started/);
  });
});

describe("a Start it? ask whose plan title would leak", () => {
  const start = (title: string, project = "number-trek") =>
    card("s1", {
      project,
      questionKey: "momentum:asked:plan-9",
      title: `Start "${title}"?`,
      body: "1 step. The first: Wire the worker into the repo.",
      options: [
        { id: "start-all", label: "Start it", consequence: `"${title}" is approved and its first step starts on the next tick.` },
        { id: "later", label: "Not now", consequence: "Nothing starts. The plan waits as a draft in Plans." }
      ],
      recommended: "start-all"
    });

  it.each(["Teach the worker to retry", "Clean up the repo", "Hand it to Rowan", "Rename number-trek", "Fix plan-3 ids"])("still offers Start in plain words: %s", (title) => {
    const view = zenAskView(start(title), projects);
    expect(view.sentence).toBe("Start the plan you asked for in Number Trek?");
    expect(view.line).toBe("");
    expect(view.lookCloser).toBe(false);
    expect(view.big.map((b) => [b.optionId, b.label, b.suggested])).toEqual([
      ["start-all", "Start it", true],
      ["later", "Not now", false]
    ]);
    for (const said of [view.sentence, view.line, ...view.big.map((b) => b.label)]) expect(said === "" || zenWords(said, projects) !== null).toBe(true);
    const answered = { ...start(title), answer: { optionId: "start-all", note: null, answeredAt: "2026-12-14T03:00:00Z", by: "operator" as const } };
    expect(zenResult(answered, view.big[0], trek, projects)).toBe("Started. The builder takes the first step next.");
  });

  it("leaves out a project name that would leak too", () => {
    const leaky = project("ops-x", "Worker ops");
    expect(zenAskView(start("Hand it to Rowan", "ops-x"), [leaky]).sentence).toBe("Start the plan you asked for?");
  });

  it("an ordinary ask whose words leak still offers no one-tap answer", () => {
    const view = zenAskView(card("o1", { title: "Let Rowan merge?", options: allowDeny, recommended: "allow" }), projects);
    expect(view.sentence).toBe(ZEN_UNEXPLAINED);
    expect(view.big).toEqual([]);
  });
});

describe("hear status (§4.1, §5.4)", () => {
  const now = new Date(2026, 11, 13, 15, 0);
  const morning = new Date(2026, 11, 13, 8, 0);

  it("names when, in everyday words", () => {
    expect(sinceWords(morning, now)).toBe("this morning");
    expect(sinceWords(new Date(2026, 11, 13, 13, 0), now)).toBe("earlier today");
    expect(sinceWords(new Date(2026, 11, 12, 20, 0), now)).toBe("yesterday");
    expect(sinceWords(new Date(2026, 11, 1, 20, 0), now)).toBeNull();
  });

  it("says what finished since the operator last looked: at most two, then how many more", () => {
    const at = (h: number) => new Date(2026, 11, 13, h, 0).toISOString();
    const list = [
      project("nt", "Number Trek", { lastDone: { title: "Finish the level map", at: at(10) } }),
      project("g", "Garden", { lastDone: { title: "Water plan", at: at(9) } }),
      project("p", "PPN", { lastDone: { title: "Edit src/app.ts", at: at(11) } }),
      project("old", "Old", { lastDone: { title: "Long ago", at: at(7) } }),
      project("m", "MIDI", { lastDone: { title: "Sounds", at: at(12) } }),
      project("none", "Nothing yet", { lastDone: null })
    ];
    expect(finishedLine(list, morning, now)).toBe("Since this morning: MIDI finished “Sounds”, and PPN finished a step, and two more.");
    expect(finishedLine(list.slice(0, 1), morning, now)).toBe("Since this morning: Number Trek finished “Finish the level map”.");
    expect(finishedLine(list, new Date(2026, 11, 13, 13, 0), now)).toBe("");
  });

  it("Tell me says the home's own words, then what finished", () => {
    expect(tellMe({ sentence: "All calm.", line: "Two projects moving. Nothing needs you." }, "Since this morning: Number Trek finished “the level map”.")).toBe(
      "All calm. Two projects moving. Nothing needs you. Since this morning: Number Trek finished “the level map”."
    );
    expect(tellMe({ sentence: "All calm.", line: "" }, "")).toBe("All calm.");
  });

  it("the voice phrases: how's it going, what needs me, tell me about a project, start something", () => {
    const names = [{ slug: "nt", title: "Number Trek" }];
    expect(parse("How's it going?", names)).toEqual({ kind: "summary" });
    expect(parse("tell me", names)).toEqual({ kind: "summary" });
    expect(parse("what needs me", names)).toEqual({ kind: "summary" });
    expect(parse("tell me about Number Trek", names)).toEqual({ kind: "project-summary", slug: "nt" });
    expect(parse("Start something: let players save their progress", names)).toEqual({ kind: "plan", text: "let players save their progress" });
    expect(parse("make a plan to Add a sound library", names)).toEqual({ kind: "plan", text: "Add a sound library" });
    // "Start something" with no words asks for nothing.
    expect(parse("start something", names).kind).not.toBe("plan");
    // Words ending in "plan" stay a request for a new plan, not "start the … plan".
    expect(parse("Start something: a billing plan", names)).toEqual({ kind: "plan", text: "a billing plan" });
    expect(parse("start the billing plan", names)).toEqual({ kind: "start-plan", name: "billing", slug: null });
  });
});
