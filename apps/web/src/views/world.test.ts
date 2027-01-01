import { describe, expect, it } from "vitest";
import type { DecisionCard, DirectSessionView, LoopTask, PersonaId, RankedWork, Trouble, ProjectSummary, ProjectWorkStatus } from "../contract/operator.ts";
import type { FlowLanded, FlowPr } from "../contract/prFlow.ts";
import { fixturePrs } from "../fixtures/prFlow.ts";
import { triesOf } from "../design/activeTasks.ts";
import { frontsOf, frontTitle, inPlainWords, withStopped, type Front } from "./one.ts";
import { DRAWN, baseOf, drawnRovers, linksOf, worldGroups, worldOf, worldWords } from "./world.ts";

const counts = { ready: 0, running: 0, "needs-you": 0, done: 0, failed: 0, skipped: 0 };
const project = (slug: string, extra: Partial<ProjectSummary> = {}): ProjectSummary => ({ slug, title: `Project ${slug}`, brand: null, summary: "", health: "idle", openCards: 0, counts, paused: false, lastActivityAt: null, ...extra });
const status = (slug: string, cause: ProjectWorkStatus["cause"], extra: Partial<ProjectWorkStatus> = {}): ProjectWorkStatus => ({ project: slug, title: slug, cause, text: "", next: { kind: "refresh", label: "", consequence: "" }, paused: false, milestone: { planId: "p", title: "Launch the garden", done: 2, total: 5 }, moving: [], ...extra });
const card = (id: string, slug: string, extra: Partial<DecisionCard> = {}): DecisionCard => ({ id, project: slug, taskId: null, kind: "needs-you", questionKey: id, title: `Which photo for ${id}?`, body: "", links: [], options: [{ id: "a", label: "A", consequence: "" }], recommended: null, createdAt: "2026-12-20T00:00:00Z", batchId: null, answer: null, ...extra });
const world = (projects: ProjectSummary[], statuses: ProjectWorkStatus[] = [], fronts: Front[] = [], extra: { later?: string[]; since?: string; unchecked?: boolean } = {}) =>
  worldOf({ portfolio: { id: "p", title: "P", brand: null, projects }, statuses, fronts, later: new Set(extra.later), since: extra.since ?? null, unchecked: !!extra.unchecked });
const fronts = (...cards: DecisionCard[]) => frontsOf(cards, null, { on: false, waiting: 0 }).fronts;
const trouble = (extra: Partial<Trouble> = {}): Trouble => ({ taskId: "t", title: "Add the photos", who: "arcadia", canRetry: false, ...extra });
const working = { id: "t", title: "Work", persona: "ellis" as const, state: "working" as const, pending: [] };

describe("what each rover is doing", () => {
  it("reads each state from the project's own records", () => {
    const { rovers } = world(
      [project("a", { activeTasks: [working, { ...working, id: "u" }] }), project("b"), project("c", { paused: true }), project("d"), project("e"), project("f", { troubles: [trouble()] }), project("g", { unavailable: "Can't be read." }), project("h", { tries: { t: 3 }, troubles: [trouble()] })],
      [status("a", "moving"), status("b", "capacity"), status("c", "paused"), status("d", "complete"), status("e", "waiting"), status("f", "failed"), status("h", "failed")]
    );
    expect(rovers.map(({ state }) => state)).toEqual(["drive", "short", "parked", "arrived", "still", "broken", "storm", "hill"]);
    expect(rovers.map(({ bots }) => bots)).toEqual([2, 0, 0, 0, 0, 0, 0, 0]);
    expect(rovers.some(({ you }) => you)).toBe(false);
  });

  it("lights a beacon only for what is the operator's, on every project alike", () => {
    const { rovers } = world(
      [project("a"), project("b", { tries: { t: 4 } }), project("c", { tries: { t: 1 } }), project("d", { health: "failed", troubles: [trouble()] })],
      [status("d", "failed")],
      fronts(card("1", "a"), card("2", "b", { kind: "failed", taskId: "t" }), card("3", "c", { kind: "failed", taskId: "t" }))
    );
    expect(rovers.map(({ state, you }) => [state, you])).toEqual([["crevasse", true], ["hill", true], ["broken", true], ["broken", false]]);
  });

  it("dims to a lantern only when everything there was put off, and opens what is still asked first", () => {
    const asked = fronts(card("1", "a"), card("2", "a"));
    expect(world([project("a")], [], asked, { later: ["card:1"] }).rovers[0]).toMatchObject({ later: false, front: "card:2", more: 1 });
    expect(world([project("a")], [], asked, { later: ["card:1", "card:2"] }).rovers[0]).toMatchObject({ you: true, later: true });
  });

  it("replays only this goal's steps finished since the last look", () => {
    const done = (id: string, planId: string | undefined, endedAt: string) => ({ id, planId, title: id, persona: "ellis" as const, outcome: "done" as const, startedAt: endedAt, endedAt, summary: null, links: [], session: false });
    const recentTasks = [done("1", "p", "2026-12-20T09:00:00Z"), done("2", "other", "2026-12-20T09:00:00Z"), done("3", undefined, "2026-12-20T09:00:00Z"), done("4", "p", "2026-12-20T01:00:00Z")];
    expect(world([project("a", { recentTasks })], [status("a", "waiting")], [], { since: "2026-12-20T05:00:00Z" }).rovers[0]).toMatchObject({ from: 1, done: 2, total: 5 });
    expect(world([project("a", { recentTasks })], [status("a", "waiting")]).rovers[0].from).toBe(2);
  });

  it("keeps technical words out of the way, and never loses them", () => {
    const [rover] = world([project("a")], [], fronts(card("1", "a", { title: "Allow `git push origin main --force`?" }))).rovers;
    expect(rover.said).toBe("It needs you.");
    expect(rover.exact).toContain("git push");
  });
});

describe("who has what looks like trouble", () => {
  const said = (extra: Partial<ProjectSummary>) => world([project("a", extra)], [status("a", "failed")]).rovers[0];

  it("says Arcadia has it, when it tries again and when the operator would hear", () => {
    expect(said({ troubles: [trouble()] }).said).toBe("Arcadia has this. It tries “Add the photos” again as soon as it can, and asks you only if that doesn't work.");
    expect(said({ troubles: [trouble({ nextAt: new Date(Date.now() + 600_000).toISOString() })] }).said).toMatch(/again after \d+:\d\d [AP]M, and asks/);
    expect(said({ troubles: [], activeTasks: [{ ...working, state: "stuck" }] }).said).toContain("The agent on “Work” went quiet, so Arcadia starts it over");
  });

  it("looks broken without a request only when Arcadia has it", () => {
    // Failed on record, but set aside on purpose: nothing is wrong, so nothing looks it.
    expect(said({ health: "failed", troubles: [] }).state).toBe("still");
    for (const extra of [{ troubles: [trouble({ who: "nobody" })] }, {}]) {
      const projects = [project("a", extra)];
      const statuses = [status("a", "failed", { next: { kind: "open-task", taskId: "t", label: "", consequence: "" }, text: "“Add the photos” failed." })];
      const asked = withStopped([], { id: "p", title: "P", brand: null, projects }, statuses);
      const [rover] = world(projects, statuses, asked).rovers;
      expect([rover.state, rover.you, rover.front]).toEqual(["broken", true, "task:t"]);
      expect(rover.said).toMatch(/^“.+” stopped, and nobody is on it\.$/);
    }
  });
});

describe("how developed a project's base looks", () => {
  const stage = (...parts: number[]) => baseOf({ size: { parts }, counts }).stage;

  it("starts as a camp and grows with the parts its code falls into", () => {
    expect([stage(), stage(5), stage(20, 9, 4), stage(30, 18, 11, 6, 4, 4), stage(130, 80, 66, 40, 31, 24, 16, 12, 9, 7), stage(...Array.from({ length: 40 }, () => 12))]).toEqual(["camp", "camp", "outpost", "station", "settlement", "city"]);
  });

  it("weighs many systems above one long pile of files", () => {
    expect(stage(400)).toBe("outpost");
    expect(stage(...Array.from({ length: 10 }, () => 40))).toBe("settlement");
  });

  it("goes by finished steps, and says so, until it is measured", () => {
    expect(baseOf({ size: null, counts: { ...counts, done: 30 } })).toEqual({ stage: "outpost", parts: [4, 4, 4, 4], measured: false });
  });
});

describe("the weather over the plain", () => {
  const air = (...states: Partial<ProjectSummary>[]) => world(states.map((extra, i) => project(`p${i}`, extra))).weather;
  const broken = { troubles: [trouble()] };
  const hidden = { unavailable: "Can't be read." };

  it("is clear only when everything was read and nothing broke, and what needs the operator never darkens it", () => {
    expect(air({}, {})).toMatchObject({ kind: "clear", dust: 0 });
    expect(world([project("a")], [], fronts(card("1", "a"))).weather.kind).toBe("clear");
    expect(world([project("a")], [], [], { unchecked: true }).weather).toMatchObject({ kind: "storm", dust: 0 });
    expect(world([]).weather.kind).toBe("clear");
  });

  it("counts each project in trouble, draws no dust, and says so when Arcadia can't see half of them", () => {
    const one = air(broken, {}, {}, {});
    const two = air(broken, broken, {}, {});
    expect(one).toMatchObject({ kind: "dust", said: "Work stopped at Project p0. Arcadia has it in hand." });
    expect(two.said).toBe("Work stopped at Project p0 and Project p1. Arcadia has it in hand.");
    expect(air(broken, hidden, {}, {}).said).toBe("Work stopped at Project p0, and Arcadia can't read Project p1 and keeps trying. Arcadia has it in hand.");
    expect(air(hidden, hidden, {}, {})).toMatchObject({ kind: "storm", said: "Arcadia can't read everything right now. It can't read Project p0 and Project p1. It keeps trying." });
  });

  it("says which project the dust is about, and who has each", () => {
    const of = world([project("a", { troubles: [trouble()] }), project("b"), project("c"), project("d", { troubles: [trouble({ who: "nobody" })] })], [status("a", "failed"), status("d", "failed")], fronts(card("1", "d", { kind: "failed", taskId: "t" })));
    expect(of.weather.said).toBe("Work stopped at Project a and Project d. Arcadia has Project a in hand, and Project d needs your answer.");
  });

  it("calls work a hill only for its own tries, not another task's", () => {
    const stuck = (tries: Record<string, number>) => world([project("a", { tries, activeTasks: [{ ...working, state: "stuck" }] })]).rovers[0].state;
    expect(stuck({ other: 5, t: 1 })).toBe("broken");
    expect(stuck({ t: 3 })).toBe("hill");
  });
});

describe("what belongs to no rover", () => {
  it("is lit at home base: merges, and a request whose project isn't here", () => {
    const merge = frontsOf([], null, { on: true, waiting: 2 }).fronts;
    expect(world([project("a")], [], merge).home).toMatchObject({ front: "merge", later: false });
    expect(world([project("a")], [], fronts(card("1", "gone"))).home?.front).toBe("card:1");
  });
});

describe("launches and what lasts", () => {
  const pr = (number: number, slug: string | null, extra: Partial<FlowPr> = {}) => ({ ...fixturePrs()[0], number, title: `Change ${number} for you`, project: slug, ...extra });
  const pads = (prs: FlowPr[], landed: FlowLanded[] = [], later: string[] = [], waiting = prs.length) =>
    worldOf({ portfolio: { id: "p", title: "P", brand: null, projects: [project("a"), project("b")] }, statuses: [], fronts: frontsOf([], null, { on: true, waiting }).fronts, later: new Set(later), since: null, landedSince: "2026-12-20T00:00:00Z", unchecked: false, flow: { prs, landed } });

  it("stands each change on its own project's pad, and lights home base only for what has no other place", () => {
    const own = pads([pr(1, "a"), pr(2, "a")]);
    expect(own.rovers.map(({ pad, you }) => [pad.ready.length, you])).toEqual([[2, false], [0, false]]);
    expect(own.home).toBeNull();
    expect(worldWords(own)).toBe("2 finished changes are ready for your OK, at Project a.");
    const loose = pads([pr(1, "a"), pr(2, null), pr(3, "gone")]);
    expect(loose.pad.ready).toHaveLength(2);
    expect(loose.home?.front).toBe("merge");
    expect(worldWords(loose)).toBe("3 finished changes are ready for your OK, at Project a and home base.");
    expect(worldGroups(own.rovers)[0]).toMatchObject({ name: "Ready to launch" });
  });

  it("puts nothing on a pad that isn't the operator's to merge", () => {
    const old = pads([pr(1, "a", { stage: "stale", move: "archive" }), pr(2, "a", { owner: "arcadia" })], [], [], 1);
    expect(old.rovers[0].pad.ready).toEqual([]);
    expect(old.launch).toBeNull();
    expect(old.home?.title).toBe("One old change needs your attention. Open it to see what you can do.");
  });

  it("launches only what the host says was merged since the last look", () => {
    const landed = (number: number, at: string) => ({ repo: "acme/storefront", number, title: `Change ${number}`, project: "b", at });
    expect(pads([], [landed(1, "2026-12-21T00:00:00Z"), landed(2, "2026-12-19T00:00:00Z")]).rovers[1].pad.landed.map(({ key }) => key)).toEqual(["acme/storefront#1"]);
  });

  it("dims every pad with one Not now", () => {
    const put = pads([pr(1, "a")], [], ["merge"]);
    expect(put.launch?.later).toBe(true);
    expect(worldWords(put)).toBe("Nothing needs you now. Something you put off can wait.");
  });

  it("claims no goal or release that isn't on record", () => {
    expect(world([project("a")]).rovers[0]).toMatchObject({ reached: null, released: null });
    const finished = { count: 7, latest: [{ id: "p", title: "Open the garden", at: "2026-12-20T00:00:00Z" }] };
    expect(world([project("a", { plans: { toStart: [], running: 0, finished } })]).rovers[0].reached).toEqual({ count: 7, title: "Open the garden", at: "2026-12-20T00:00:00Z" });
  });
});

describe("the words for the whole scene", () => {
  it("is never calm about what it couldn't check", () => {
    expect(worldWords(world([project("a")]))).toBe("Nothing needs you.");
    expect(worldWords(world([project("a")], [], [], { unchecked: true }))).toBe("Arcadia couldn't check everything.");
    expect(worldWords(world([project("a", { unavailable: "No." })]))).toBe("Arcadia couldn't check everything.");
    expect(worldWords(world([project("a")], [status("a", "stale")]))).toBe("Arcadia couldn't check everything.");
    expect(worldWords(world([project("a")], [], fronts(card("1", "a")), { unchecked: true }))).toBe("Project a needs you. Arcadia couldn't check everything.");
  });
  it("names each project that needs the operator, and waits after Not now", () => {
    const two = world([project("a"), project("b"), project("c")], [], fronts(card("1", "a"), card("2", "c")));
    expect(worldWords(two)).toBe("Project a and Project c need you.");
    expect(worldWords(two, { waiting: true })).toBe("Project a and Project c have something for you when you're ready.");
    expect(worldWords(world([project("a"), project("b")], [], fronts(card("1", "b")), { later: ["card:1"] }))).toBe("Nothing needs you now. Something you put off can wait.");
  });
  it("puts every rover in exactly one group", () => {
    const { rovers } = world([project("a"), project("b", { unavailable: "x" }), project("c", { activeTasks: [working] }), project("d")], [], fronts(card("1", "a"), card("2", "b")), { later: ["card:1"] });
    expect(worldGroups(rovers).flatMap((group) => group.rovers.map(({ slug }) => slug)).sort()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("a portfolio larger than the scene", () => {
  it("draws what needs the operator and what is stuck or moving first, in the portfolio's own order", () => {
    const names = Array.from({ length: 15 }, (_, i) => `p${i}`);
    const { rovers } = world(names.map((slug) => project(slug, slug === "p13" ? { troubles: [trouble()] } : {})), names.map((slug, i) => status(slug, i === 13 ? "failed" : "waiting")), fronts(card("1", "p14")));
    const drawn = drawnRovers(rovers).map(({ slug }) => slug);
    expect(drawn).toHaveLength(DRAWN);
    expect(drawn.slice(-2)).toEqual(["p13", "p14"]);
    // A site lies by its place in the portfolio, so who else is drawn never moves it.
    expect(drawnRovers(rovers).at(-1)!.place).toBe(names.indexOf("p14") + 1);
    expect(drawn).toEqual([...drawn].sort((a, b) => names.indexOf(a) - names.indexOf(b)));
  });

  it("keeps each drawn rover in its place when the operator answers one, with more than twelve needing them", () => {
    const names = Array.from({ length: 20 }, (_, i) => `p${i}`);
    const asked = (slugs: string[]) => world(names.map((slug) => project(slug)), [], fronts(...slugs.map((slug) => card(slug, slug)))).rovers;
    const before = drawnRovers(asked(names.slice(0, 14))).map(({ slug }) => slug);
    expect(before).toEqual(names.slice(0, 14));
    // p3 is answered: without what is drawn already, it would leave and every trail would move.
    const after = asked(names.slice(0, 14).filter((slug) => slug !== "p3"));
    expect(drawnRovers(after).map(({ slug }) => slug)).not.toEqual(before);
    expect(drawnRovers(after, new Set(before)).map(({ slug }) => slug)).toEqual(before);
    // A new request where no place is left adds one; nothing drawn goes.
    const more = drawnRovers(asked([...names.slice(0, 14).filter((slug) => slug !== "p3"), "p19", "p18"]), new Set(before)).map(({ slug }) => slug);
    expect(more).toEqual([...before, "p18", "p19"]);
  });

  it("draws every project that needs the operator now, however many", () => {
    const names = Array.from({ length: 15 }, (_, i) => `p${i}`);
    const { rovers } = world(names.map((slug) => project(slug)), [], fronts(...names.slice(1).map((slug) => card(slug, slug))));
    expect(drawnRovers(rovers).map(({ slug }) => slug)).toEqual(names.slice(1));
  });
});

describe("what the host can't say by itself", () => {
  const done = { id: "t", title: "Last step", persona: "ellis" as const, outcome: "done" as const, startedAt: "2026-12-24T09:00:00Z", endedAt: "2026-12-24T10:00:00Z", summary: "", links: [], session: false } as unknown as NonNullable<ProjectSummary["recentTasks"]>[number];

  it("knows a goal reached while away, though a finished goal has no name", () => {
    const facts = (since: string) => world([project("a", { recentTasks: [done] })], [status("a", "complete", { milestone: null, finishedAt: done.endedAt })], [], { since }).rovers[0];
    expect(facts("2026-12-24T08:00:00Z")).toMatchObject({ state: "arrived", justArrived: true });
    expect(facts("2026-12-24T11:00:00Z").justArrived).toBe(false);
  });

  it("doesn't drive a long-finished project to its landmark again when a task of another plan finishes", () => {
    const other = { ...done, id: "u", planId: "board" };
    const facts = (finishedAt?: string | null) => world([project("a", { recentTasks: [other] })], [status("a", "complete", { milestone: null, ...(finishedAt === undefined ? {} : { finishedAt }) })], [], { since: "2026-12-24T08:00:00Z" }).rovers[0];
    expect(facts("2026-11-01T10:00:00Z")).toMatchObject({ state: "arrived", justArrived: false });
    // An older host doesn't say when its plans finished: nothing replays.
    expect(facts().justArrived).toBe(false);
    expect(facts(null).justArrived).toBe(false);
  });

  it("doesn't replay a step that still waits to merge", () => {
    const at = { ...done, planId: "p" };
    const facts = (extra: Partial<ProjectSummary>) => world([project("a", { recentTasks: [at], ...extra })], [status("a", "waiting")], [], { since: "2026-12-24T08:00:00Z" }).rovers[0].from;
    expect(facts({})).toBe(1);
    expect(facts({ activeTasks: [{ ...working, state: "review" }] })).toBe(2);
  });

  it("says why work is held back", () => {
    const { rovers } = world([project("a"), project("b"), project("c", { paused: true })], [status("a", "off"), status("b", "starts-off"), status("c", "paused")]);
    expect(rovers.map(({ said }) => said)).toEqual(["Resting, because Arcadia's own work is switched off.", "Ready to go. Starting by itself is switched off.", "Resting, because you paused it."]);
  });

  it("counts only failures as tries, never a question or running out of usage", () => {
    const task = { id: "t", status: "needs-you", attempts: [{ outcome: "needs-you" }, { outcome: "needs-you" }, { outcome: "failed", usageLimited: {} }, { outcome: "failed" }] } as unknown as LoopTask;
    expect(triesOf([task, { ...task, id: "u", withdrawn: true }])).toEqual({ t: 1 });
  });
});

describe("each project's own site", () => {
  it("grows from the steps finished and the plans on record, and claims nothing an older host doesn't say", () => {
    const [full, bare] = world([
      project("a", { counts: { ...counts, done: 12 }, plans: { running: 2, next: [{ id: "n", title: "Second season", paused: false }], toStart: [{ id: "d", title: "Idea" }] } }),
      project("b")
    ]).rovers;
    expect(full).toMatchObject({ built: 12, plans: { running: 2, next: 1, drafts: 1 }, upNext: "Second season" });
    expect(bare).toMatchObject({ built: 0, plans: { running: 0, next: 0, drafts: 0 }, upNext: null, tied: [] });
  });

  it("links only projects that one and the same request holds up, each pair once", () => {
    const bill = (id: string, slug: string) => card(id, slug, { kind: "failed", body: "PR #4 is blocked by GitHub Actions billing.", options: [{ id: "unblocked", label: "Try again", consequence: "" }] });
    const { rovers } = world([project("a"), project("b"), project("c"), project("d")], [], fronts(bill("1", "a"), bill("2", "c"), bill("3", "d"), card("4", "b")));
    expect(rovers.map(({ tied }) => tied)).toEqual([["c", "d"], [], ["a", "d"], ["a", "c"]]);
    expect(linksOf(rovers)).toEqual([["a", "c"], ["c", "d"]]);
    // Two projects that each need the operator for their own reasons are not related.
    expect(linksOf(world([project("a"), project("b")], [], fronts(card("1", "a"), card("2", "b"))).rovers)).toEqual([]);
  });
});

describe("why a request matters and how long it takes", () => {
  const ranked = (id: string, extra: Partial<RankedWork> = {}): RankedWork => ({ id: `card:a:${id}`, project: "a", title: id, target: { kind: "card", id }, explanation: "", impact: null, consequenceAt: null, actionableAt: null, effortMinutes: null, effort: null, waitsOn: [], changes: null, ...extra });
  const read = (work: RankedWork[], cards: DecisionCard[] = [card("1", "a")]) =>
    worldOf({ portfolio: { id: "p", title: "P", brand: null, projects: [project("a")] }, statuses: [], fronts: fronts(...cards), later: new Set(), since: null, unchecked: false, ranked: work });

  it("reads the shared order's facts: what waits on it by name, and its minutes", () => {
    const { rovers } = read([ranked("1", { waitsOn: ["Ship the garden"], effort: { minutes: 5, from: "instructions" }, effortMinutes: 5 })]);
    expect(rovers[0].why).toBe("“Ship the garden” waits on it. It takes about 5 minutes.");
    expect(rovers[0].asks[0].why).toBe(rovers[0].why);
    expect(read([ranked("1", { waitsOn: ["A", "B", "C", "D"], effort: { minutes: 0, from: "yes-no" } })]).rovers[0].why).toBe("“A”, “B”, “C” and 1 more wait on it. It takes under a minute.");
  });

  it("says nothing with no record, never unknown", () => {
    for (const work of [[], [ranked("1")], [ranked("1", { waitsOn: null })]]) {
      const { rovers } = read(work);
      expect(rovers[0].why).toBeUndefined();
      expect(rovers[0].asks[0].why).toBeUndefined();
      expect(JSON.stringify(rovers[0])).not.toMatch(/unknown/i);
    }
  });

  it("only counts names too technical to show", () => {
    expect(read([ranked("1", { waitsOn: ["Run `pnpm build`"] })]).rovers[0].why).toBe("One step waits on it.");
    expect(read([ranked("1", { waitsOn: ["Ship the garden", "Run `pnpm build`"] })]).rovers[0].why).toBe("“Ship the garden” and 1 more wait on it.");
  });

  it("never says that a request waits on itself", () => {
    const cards = [card("1", "a", { title: "Check the garden gate" })];
    const titled = fronts(...cards).map((front) => inPlainWords(frontTitle(front), [], "").title)[0];
    expect(read([ranked("1", { waitsOn: [titled] })], cards).rovers[0].asks[0].why).toBe("One step waits on it.");
  });

  it("names what waits on any request of a shared cause, without guessing minutes for several", () => {
    const bill: Partial<DecisionCard> = { kind: "failed", body: "The jobs were not started because recent account payments have failed.", options: [{ id: "unblocked", label: "Try again", consequence: "" }] };
    const cards = [card("1", "a", { ...bill, taskId: "t1" }), card("2", "a", { ...bill, taskId: "t2" })];
    expect(fronts(...cards).map(({ kind }) => kind)).toEqual(["cause"]);
    const { rovers } = read([ranked("1", { waitsOn: ["Ship the garden"], effort: { minutes: 3, from: "instructions" } }), ranked("2", { waitsOn: ["Plant seeds"] })], cards);
    expect(rovers[0].why).toBe("“Plant seeds” and “Ship the garden” wait on it.");
  });
});

describe("whose insignia a robot carries", () => {
  it("is its agent's, and nobody's for a session opened by hand or an agent this app doesn't know", () => {
    const direct = { key: "s1", name: "Codex", state: "active", taskId: null, project: "a", purpose: "Tidy up", startedAt: null, lastEvidenceAt: null } as unknown as DirectSessionView;
    const { rovers } = worldOf({ portfolio: { id: "p", title: "P", brand: null, projects: [project("a", { activeTasks: [working, { ...working, id: "u", persona: "newcomer" as PersonaId }] })] }, statuses: [], fronts: [], later: new Set(), since: null, unchecked: false, sessions: [direct] });
    expect(rovers[0].crew.map(({ persona }) => persona)).toEqual(["ellis", null, null]);
  });
});
