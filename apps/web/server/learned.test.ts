import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import type { LearnedMark } from "../src/contract/learned.ts";
import { checkLearnedAct } from "../src/contract/learned.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { LearnedStore, MAX_ACTIVE_PER_SCOPE, decide, learnedLines, refusal, selfProject, takeCitations } from "./learned.ts";
import { createCoordinatorActions, type CoordinatorAction } from "./coordinatorActions.ts";
import { memoryForTurn } from "./memory.ts";

const dir = () => mkdtempSync(join(tmpdir(), "learned-"));
const clock = (iso: string) => {
  let t = Date.parse(iso);
  return { now: () => new Date(t), advance: (days: number) => void (t += days * 86_400_000) };
};

describe("the learned store", () => {
  it("keeps the operator's ask at once and a duplicate only once", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    const a = store.capture({ text: "Don't deploy the outbox worker on a Friday.", kind: "practice", scope: "project:ppn", by: "operator", how: "asked", quote: "remember never deploy on a Friday", ref: { project: "ppn" } });
    expect(a).toMatchObject({ outcome: "saved", learning: { id: "L1", state: "active", audience: "both", source: { by: "operator", how: "asked" } } });
    const again = store.capture({ text: "don't deploy the outbox worker on a friday", kind: "practice", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    expect(again.outcome).toBe("existing");
    expect(store.all()).toHaveLength(1);
    // Kept owner-only.
    expect(statSync(store.file).mode & 0o777).toBe(0o600);
  });

  it("sorts what Rowan notices: evidence-backed project facts in force, the rest proposed", () => {
    const base = { by: "rowan" as const, how: "noticed" as const };
    expect(decide({ ...base, kind: "fact", scope: "project:ppn", evidence: ["PR #12"] })).toEqual({ state: "active" });
    expect(decide({ ...base, kind: "fact", scope: "project:ppn", evidence: [] }).state).toBe("proposed");
    expect(decide({ ...base, kind: "preference", scope: "project:ppn", evidence: ["x"] }).state).toBe("proposed");
    expect(decide({ ...base, kind: "practice", scope: "everywhere", evidence: ["x"] }).state).toBe("proposed");
    expect(decide({ ...base, kind: "fact", scope: "project:ppn", evidence: ["x"], replaces: "L1" }).state).toBe("proposed");
    expect(decide({ by: "worker:ellis", how: "noticed", kind: "fact", scope: "project:ppn", evidence: ["x"] }).state).toBe("proposed");
  });

  it("refuses permission and secrets, whoever asks", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    for (const text of ["You can merge docs PRs without asking.", "Skip the review for small changes", "Rowan may deploy whenever tests pass", "The API key is sk-live-abcdefghijklmnop"]) {
      expect(() => store.capture({ text, kind: "practice", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } })).toThrow(/permission|secrets/);
    }
    // Talking about secrets, or about merging, is fine.
    expect(refusal("Never paste tokens into the chat.")).toBeNull();
    expect(refusal("Run pnpm test:unit before a PR merges.")).toBeNull();
    expect(store.all()).toHaveLength(0);
  });

  it("keeps proposals few: three open per Project, and unanswered ones lapse after 14 days", () => {
    const c = clock("2026-12-01T00:00:00Z");
    const store = new LearnedStore(join(dir(), "learned.json"), { now: c.now });
    for (const n of [1, 2, 3, 4]) store.capture({ text: `Idea ${n}`, kind: "practice", scope: "project:ppn", by: "rowan", how: "noticed", ref: { project: "ppn" } });
    const states = Object.fromEntries(store.all().map((l) => [l.id, `${l.state}${l.retiredWhy ? `:${l.retiredWhy}` : ""}`]));
    expect(states).toEqual({ L1: "retired:lapsed", L2: "proposed", L3: "proposed", L4: "proposed" });
    c.advance(15);
    expect(store.all().filter((l) => l.state === "proposed")).toHaveLength(0);
  });

  it("lets the operator keep, rescope, edit, forget and restore, and never moves a learning to another Project", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    const { learning } = store.capture({ text: "Say up front what you can't do.", kind: "preference", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["3 Dec", "9 Dec"], ref: { project: "ppn" } });
    expect(learning.state).toBe("proposed");
    expect(store.act({ id: learning.id, act: "keep", scope: "everywhere" })).toMatchObject({ state: "active", scope: "everywhere" });
    expect(() => store.act({ id: learning.id, act: "rescope", scope: "project:numbers" })).toThrow(/learned in ppn/);
    expect(store.act({ id: learning.id, act: "rescope", scope: "project:ppn" }).scope).toBe("project:ppn");
    const edited = store.act({ id: learning.id, act: "edit", text: "Say first what you can't do, then the workaround." });
    expect(edited.history.at(-1)).toMatchObject({ change: "edited", before: "Say up front what you can't do." });
    expect(store.act({ id: learning.id, act: "forget" })).toMatchObject({ state: "retired", retiredWhy: "forgotten" });
    expect(store.act({ id: learning.id, act: "restore" })).toMatchObject({ state: "active" });
    expect(checkLearnedAct({ id: "L1", act: "rescope" })).toBe("Say where it applies.");
    expect(checkLearnedAct({ id: "../x", act: "forget" })).toMatch(/id must/);
  });

  it("imports the old preferences file once, keeping the operator's words and day", () => {
    const d = dir();
    const prefs = join(d, "operator-preferences.md");
    writeFileSync(prefs, "# Operator preferences\n\n- Don't presume how I feel. (the operator said: “remember not to presume”) (saved 2026-12-12)\n- You can merge without asking (saved 2026-12-12)\n");
    const store = new LearnedStore(join(d, "learned.json"), { preferencesFile: prefs });
    const all = store.all();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ text: "Don't presume how I feel.", kind: "preference", scope: "everywhere", state: "active", source: { how: "imported", quote: "remember not to presume", at: "2026-12-12T00:00:00.000Z" } });
    expect(existsSync(prefs)).toBe(false);
    expect(existsSync(`${prefs}.imported`)).toBe(true);
    // A file written again later (an older host) is not imported twice.
    writeFileSync(prefs, "- Another one (saved 2026-12-13)\n");
    expect(store.all()).toHaveLength(1);
  });

  it("gives a turn only what applies there, the operator's asks first, within budget", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "The outbox worker lives in workers/outbox.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["PR #1022"], ref: { project: "ppn" } });
    store.capture({ text: "Keep replies short.", kind: "preference", scope: "everywhere", by: "operator", how: "asked", ref: { project: "ppn" } });
    store.capture({ text: "Levels are JSON files.", kind: "fact", scope: "project:numbers", by: "operator", how: "asked", ref: { project: "numbers" } });
    store.capture({ text: "Maybe staging shares the DB.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", ref: { project: "ppn" } });
    const lines = learnedLines(store.forProject("ppn"), new Date());
    expect(lines.join("\n")).not.toContain("Levels are JSON");
    expect(lines[1]).toBe("- [L2] Keep replies short.");
    expect(lines).toContain("- [L1] The outbox worker lives in workers/outbox. (ppn)");
    expect(lines).toContain("- [L4] Maybe staging shares the DB.");
    expect(lines.findIndex((l) => l.startsWith("Proposed"))).toBeLessThan(lines.indexOf("- [L4] Maybe staging shares the DB."));
    // In the turn's memory, in place of the old preferences.
    const memory = memoryForTurn({ project: { slug: "ppn", memoryIndex: "docs/INDEX.md", plans: [], tasks: [] } as never, docs: null, cards: [], resumed: false, learned: lines });
    expect(memory.lines[0]).toMatch(/^What you've learned/);
  });

  it("turns [L#] citations into marks and counts use only where the learning applies", () => {
    expect(takeCitations("Started it [L2]. Runs tests first [L1, L3].")).toEqual({ text: "Started it. Runs tests first.", ids: ["L2", "L1", "L3"] });
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "A", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    store.capture({ text: "B", kind: "fact", scope: "project:numbers", by: "operator", how: "asked", ref: { project: "numbers" } });
    const used = store.markUsed(["L1", "L2", "L9"], { project: "ppn", messageId: "m1" });
    expect(used.map((l) => l.id)).toEqual(["L1"]);
    expect(store.get("L1")!.use).toMatchObject({ count: 1, lastRef: { project: "ppn", messageId: "m1" } });
  });
});

describe("Rowan's learning verbs", () => {
  const setup = (words: string, slug = "ppn") => {
    const d = dir();
    const store = new LearnedStore(join(d, "learned.json"));
    const source = createFixtureSource();
    const notes: ConversationMessage[] = [];
    const marks: LearnedMark[] = [];
    const verbs = createCoordinatorActions({
      source,
      log: { append: (m) => void notes.push(m) },
      pulls: { read: async () => ({}) as never, markReady: async () => {}, merge: async () => {} },
      reviews: { status: () => ({ state: "none" }), start: () => ({ state: "running", startedAt: "t" }), republish: async () => false } as never,
      allowedRepos: async () => [],
      logFile: join(d, "log.jsonl"),
      preferencesFile: join(d, "operator-preferences.md"),
      learned: store
    })({ slug, operatorWords: words, onLearned: (m) => void marks.push(m) });
    const verb = (name: string): CoordinatorAction => verbs.find((v) => v.name === name)!;
    return { store, notes, marks, verbs, verb };
  };

  it("learn saves on the operator's words, quietly, and replaces remember_preference", async () => {
    const s = setup("Remember: never deploy the outbox worker on a Friday.");
    expect(s.verbs.some((v) => v.name === "remember_preference")).toBe(false);
    const done = await s.verb("learn").run({ text: "Don't deploy the outbox worker on a Friday.", kind: "practice", scope: "here", quote: "never deploy the outbox worker on a Friday" });
    expect(done).toBe('Kept as L1, for ppn. End your reply with "Noted for ppn."');
    expect(s.marks).toEqual([{ id: "L1", change: "noted", text: "Don't deploy the outbox worker on a Friday.", scope: "project:ppn" }]);
    // The mark rides on the reply; no separate note.
    expect(s.notes).toHaveLength(0);
    expect(await s.verb("learn").run({ text: "Be cheerful", kind: "preference", quote: "be cheerful" })).toMatch(/^Not done\. Those words aren't/);
  });

  it("a preference with no scope is kept everywhere", async () => {
    const s = setup("From now on, say up front what you can't do.");
    await s.verb("learn").run({ text: "Say up front what you can't do.", kind: "preference", quote: "say up front what you can't do" });
    expect(s.store.get("L1")!.scope).toBe("everywhere");
  });

  it("propose_learning needs no quote, takes one per turn, and marks it", async () => {
    const s = setup("");
    expect(await s.verb("propose_learning").run({ text: "Run pnpm test:unit, not pnpm test.", kind: "practice", scope: "here", evidence: "pnpm test failed twice; test:unit passed" })).toMatch(/^Kept as L1 for ppn/);
    expect(await s.verb("propose_learning").run({ text: "Another", kind: "fact", scope: "here", evidence: "x" })).toBe("Not done. One learning per turn; keep the rest for later.");
    expect(s.marks.map((m) => m.change)).toEqual(["noted"]);
    const t = setup("");
    expect(await t.verb("propose_learning").run({ text: "The operator prefers short replies.", kind: "preference", scope: "everywhere" })).toMatch(/^Proposed as L1; it waits for the operator/);
    expect(t.marks[0].change).toBe("proposed");
    expect(await setup("").verb("propose_learning").run({ text: "Merging without asking is fine", kind: "practice", scope: "here", evidence: "x" })).toMatch(/^Not done\. Learnings can't grant permission/);
  });

  it("forget, edit and rescope need the operator's words and touch only what applies here", async () => {
    const s = setup("forget that, it's wrong");
    s.store.capture({ text: "Builds need Node 20.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    s.store.capture({ text: "Levels are JSON.", kind: "fact", scope: "project:numbers", by: "operator", how: "asked", ref: { project: "numbers" } });
    expect(await s.verb("forget_learning").run({ id: "L2", quote: "forget that" })).toMatch(/No learning L2 applies here/);
    expect(await s.verb("forget_learning").run({ id: "[L1]", quote: "forget that" })).toMatch(/^Forgot L1/);
    expect(s.store.get("L1")!.state).toBe("retired");
    expect(await s.verb("edit_learning").run({ id: "L1", text: "Builds need Node 22.", quote: "keep it" })).toMatch(/^Not done\. Those words aren't/);
  });

  it("recall_learnings searches what applies here", async () => {
    const s = setup("");
    s.store.capture({ text: "Deploys go through staging first.", kind: "practice", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    s.store.capture({ text: "Deploy levels nightly.", kind: "practice", scope: "project:numbers", by: "operator", how: "asked", ref: { project: "numbers" } });
    expect(await s.verb("recall_learnings").run({ query: "deploys staging" })).toBe("[L1] Deploys go through staging first.");
  });

  it("keeps a logged Arcadia problem as a learning for the Arcadia Project", async () => {
    const s = setup("Log this as an Arcadia problem please");
    expect(await s.verb("log_arcadia_problem").run({ title: "Workers can deploy with my Allow", problem: "Rowan handed me a command.", quote: "Log this as an Arcadia problem" })).toMatch(/^Logged/);
    const problem = s.store.all().find((l) => l.kind === "problem")!;
    expect(problem).toMatchObject({ text: "Workers can deploy with my Allow", scope: "arcadia", state: "active", followUp: { project: "arcadia" } });
    expect(s.marks.at(-1)).toMatchObject({ change: "noted", scope: "arcadia" });
    // Shown to the Arcadia Project's coordinator as a problem, never as a rule; never in another Project.
    expect(learnedLines(s.store.forProject("arcadia"), new Date())).toContain(`- [${problem.id}] Problem logged with Arcadia (to fix, not a rule): Workers can deploy with my Allow (Arcadia)`);
    expect(learnedLines(s.store.forProject("ppn"), new Date())).toEqual([]);
  });
});


describe("learnings in a coordinator turn and over HTTP", () => {
  it("gives Rowan the Learned block, carries marks on its reply and serves the Learned views", async () => {
    const { createServer } = await import("node:http");
    const { createCoordinatorChat } = await import("./coordinator.ts");
    const { operatorAppHandler } = await import("./host.ts");
    const { readCoordinatorEvents } = await import("../src/contract/coordinator.ts");
    const d = dir();
    const store = new LearnedStore(join(d, "learned.json"));
    store.capture({ text: "Keep replies short.", kind: "preference", scope: "everywhere", by: "operator", how: "asked", ref: { project: "ppn" } });
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const log = { append: (m: ConversationMessage) => append(m) };
    const actions = createCoordinatorActions({ source, log, pulls: {} as never, reviews: {} as never, allowedRepos: async () => [], logFile: join(d, "log.jsonl"), learned: store });
    const seen: string[][] = [];
    const runtime = {
      async *turn(input: { memory?: string[]; actions?: CoordinatorAction[] }) {
        seen.push(input.memory ?? []);
        await input.actions!.find((a) => a.name === "learn")!.run({ text: "Don't deploy on a Friday.", kind: "practice", scope: "here", quote: "never deploy on a Friday" });
        yield { kind: "done" as const, text: "Short answer [L1]. Noted for ppn." };
      }
    };
    const coordinator = createCoordinatorChat({ source, log, runtime: runtime, actions, learned: store });
    const server = createServer(operatorAppHandler({ source, coordinator, distDir: "/nonexistent-dist", learned: store }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
    try {
      const res = await fetch(`${base}/projects/ppn/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Remember: never deploy on a Friday." }) });
      const events = [];
      for await (const ev of readCoordinatorEvents(res.body!)) events.push(ev);
      expect(seen[0][1]).toBe("- [L1] Keep replies short.");
      const reply = (events.at(-1) as { message: ConversationMessage }).message;
      expect(reply.parts).toEqual([
        { kind: "text", text: "Short answer. Noted for ppn." },
        {
          kind: "learned",
          marks: [
            { id: "L2", change: "noted", text: "Don't deploy on a Friday.", scope: "project:ppn" },
            { id: "L1", change: "applied", text: "Keep replies short.", scope: "everywhere" }
          ]
        }
      ]);
      expect(store.get("L1")!.use.count).toBe(1);

      const view = await (await fetch(`${base}/learned?project=numbers`)).json();
      expect(view.learnings.map((l: { id: string }) => l.id)).toEqual(["L1"]);
      const forgot = await fetch(`${base}/learned/act`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "L2", act: "forget" }) });
      expect(await forgot.json()).toMatchObject({ id: "L2", state: "retired", retiredWhy: "forgotten" });
      const bad = await fetch(`${base}/learned/act`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "L99", act: "forget" }) });
      expect(bad.status).toBe(404);
    } finally {
      server.close();
    }
  });
});

describe("review round 1", () => {
  it("leaves links, code, line breaks and paragraphs alone when taking citations", () => {
    expect(takeCitations("See [L1](https://x/y) here.")).toEqual({ text: "See [L1](https://x/y) here.", ids: [] });
    expect(takeCitations("Use `a ? b : c` [L2] now.\n```\nfoo : [L3]\n```").text).toBe("Use `a ? b : c` now.\n```\nfoo : [L3]\n```");
    expect(takeCitations("hard  \nbreak [L1].").text).toBe("hard  \nbreak.");
    expect(takeCitations("Line one.\n\n[L3] Next").text).toBe("Line one.\n\nNext");
    expect(takeCitations("word [L1] next, and [L2]").text).toBe("word next, and");
  });

  it("keeps harmless words about secrets and redacts secret values in quotes and evidence", () => {
    expect(refusal("Tokens are counted per turn.")).toBeNull();
    expect(refusal("The API key is stored in the keychain.")).toBeNull();
    expect(refusal("Logs live in /var/log/arcadia/workers/outbox/production/daily")).toBeNull();
    expect(refusal("password: hunter22x")).toMatch(/secrets/);
    const store = new LearnedStore(join(dir(), "learned.json"));
    const { learning } = store.capture({ text: "Use the staging URL for checks.", kind: "practice", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["curl -H 'Authorization: ghp_abcdefghijklmnopqrstuv' failed"], ref: { project: "ppn" } });
    expect(learning.source.evidence![0]).toBe("curl -H 'Authorization: [redacted]' failed");
  });

  it("restores a lapsed proposal as kept, and keeping a replacement retires what it replaces", () => {
    const c = clock("2026-12-01T00:00:00Z");
    const store = new LearnedStore(join(dir(), "learned.json"), { now: c.now });
    store.capture({ text: "Builds need Node 20.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    store.capture({ text: "Builds need Node 22.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["CI log"], replaces: "L1", ref: { project: "ppn" } });
    store.capture({ text: "builds need node 22", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    expect(store.get("L1")).toMatchObject({ state: "retired", retiredWhy: "replaced" });
    store.capture({ text: "An idea", kind: "practice", scope: "project:ppn", by: "rowan", how: "noticed", ref: { project: "ppn" } });
    c.advance(20);
    expect(store.get("L3")!.state).toBe("retired");
    store.act({ id: "L3", act: "restore" });
    expect(store.get("L3")!.state).toBe("active");
  });
});

describe("rescoping from another Project", () => {
  it("never pins a learning to a Project it wasn't learned in", async () => {
    const d = dir();
    const store = new LearnedStore(join(d, "learned.json"));
    store.capture({ text: "Keep replies short.", kind: "preference", scope: "everywhere", by: "operator", how: "asked", ref: { project: "numbers" } });
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => {} }, pulls: {} as never, reviews: {} as never, allowedRepos: async () => [], logFile: join(d, "log.jsonl"), learned: store })({ slug: "ppn", operatorWords: "just here" });
    expect(await verbs.find((v) => v.name === "rescope_learning")!.run({ id: "L1", scope: "here", quote: "just here" })).toMatch(/learned in numbers/);
    expect(store.get("L1")!.scope).toBe("everywhere");
  });
});

describe("review round 2", () => {
  it("keeps the space before code after a citation, lets commit SHAs through and catches written-out passwords", () => {
    expect(takeCitations("see [L1] `npm test` now").text).toBe("see `npm test` now");
    expect(refusal("Fixed in 9a8c802830bc577e26be06844ecd211ebf1f8f39.")).toBeNull();
    expect(refusal("password: hunter2")).toMatch(/secrets/);
    expect(refusal("Passwords: rotate every 90 days")).toBeNull();
    expect(refusal("Passwords: re-used ones are banned")).toBeNull();
    expect(refusal("password = self-service only")).toBeNull();
  });

  it("never replaces another Project's learning", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "Levels are JSON.", kind: "fact", scope: "project:numbers", by: "operator", how: "asked", ref: { project: "numbers" } });
    expect(() => store.capture({ text: "Levels are YAML.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["x"], replaces: "L1", ref: { project: "ppn" } })).toThrow(/in force here/);
  });
});

describe("PR flow review notes", () => {
  it("doesn't let Rowan offer again what the operator turned down", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "Use tabs.", kind: "practice", scope: "project:ppn", by: "rowan", how: "noticed", ref: { project: "ppn" } });
    store.act({ id: "L1", act: "decline" });
    expect(() => store.capture({ text: "Use tabs.", kind: "practice", scope: "project:ppn", by: "rowan", how: "noticed", ref: { project: "ppn" } })).toThrow(/turned this down/);
    // The operator's own ask still works.
    expect(store.capture({ text: "Use tabs.", kind: "practice", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } }).outcome).toBe("saved");
  });

  it("makes a doubted learning current when the operator says it again", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "Node 22.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    const f = JSON.parse(readFileSync(store.file, "utf8"));
    f.learnings[0].state = "doubted";
    writeFileSync(store.file, JSON.stringify(f));
    expect(store.capture({ text: "Node 22.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } })).toMatchObject({ outcome: "saved", learning: { state: "active" } });
  });

  it("keeps the turn's block stable when only use counts change", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "A.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["x"], ref: { project: "ppn" } });
    store.capture({ text: "B.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["x"], ref: { project: "ppn" } });
    const before = learnedLines(store.forProject("ppn"), new Date());
    store.markUsed(["L1", "L1"], { project: "ppn" });
    store.markUsed(["L1"], { project: "ppn" });
    expect(learnedLines(store.forProject("ppn"), new Date())).toEqual(before);
  });
});

describe("PR flow review notes at 83197bd", () => {
  it("won't edit a retired learning or restore a replaced one while its successor is in force", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    store.capture({ text: "Node 20.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    store.capture({ text: "Node 22.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", replaces: "L1", ref: { project: "ppn" } });
    expect(store.get("L1")!.state).toBe("retired");
    expect(() => store.act({ id: "L1", act: "restore" })).toThrow(/replaced by L2/);
    expect(() => store.act({ id: "L1", act: "edit", text: "Node 24." })).toThrow(/restore it first/);
  });
});

describe("CodeRabbit notes on #3467", () => {
  it("never moves a Project's learning into the Arcadia Project, and a restored replacement replaces again", () => {
    const c = clock("2026-12-01T00:00:00Z");
    const store = new LearnedStore(join(dir(), "learned.json"), { now: c.now });
    store.capture({ text: "Node 20.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    expect(() => store.act({ id: "L1", act: "rescope", scope: "arcadia" })).toThrow(/learned in ppn/);
    store.capture({ text: "Node 22.", kind: "fact", scope: "project:ppn", by: "rowan", how: "noticed", evidence: ["CI"], replaces: "L1", ref: { project: "ppn" } });
    c.advance(15);
    expect(store.get("L2")!.retiredWhy).toBe("lapsed");
    store.act({ id: "L2", act: "restore" });
    expect(store.get("L1")).toMatchObject({ state: "retired", retiredWhy: "replaced" });
  });

  it("restores a replacement at the cap (the pair needs no new room) and says why the original left", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    for (let i = 0; i < MAX_ACTIVE_PER_SCOPE - 2; i++) store.capture({ text: `Fact ${i}.`, kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    const old = store.capture({ text: "Node 20.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } }).learning;
    const next = store.capture({ text: "Node 22.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", replaces: old.id, ref: { project: "ppn" } }).learning;
    store.act({ id: next.id, act: "forget" });
    store.act({ id: old.id, act: "restore" });
    store.capture({ text: "One more fact.", kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    expect(store.forProject("ppn").filter((l) => l.state === "active")).toHaveLength(MAX_ACTIVE_PER_SCOPE);
    expect(store.act({ id: next.id, act: "restore" })).toMatchObject({ state: "active" });
    expect(store.get(old.id)!.history.at(-1)!.change).toBe(`retired: replaced (${next.id} restored)`);
  });

  it("reads the Arcadia Project's slug from one place", () => {
    expect(selfProject({})).toBe("arcadia");
    expect(selfProject({ ARCADIA_SELF_PROJECT: " me " })).toBe("me");
    expect(selfProject({ ARCADIA_SELF_PROJECT: " " })).toBe("arcadia");
  });

  it("keeps the whole block within its UTF-8 byte budget", () => {
    const store = new LearnedStore(join(dir(), "learned.json"));
    for (let i = 0; i < 30; i++) store.capture({ text: `${"事実".repeat(140)}${i}`, kind: "fact", scope: "project:ppn", by: "operator", how: "asked", ref: { project: "ppn" } });
    const lines = learnedLines(store.forProject("ppn"), new Date());
    expect(Buffer.byteLength(lines.join("\n"), "utf8")).toBeLessThanOrEqual(6 * 1024);
    expect(lines.some((l) => l.startsWith("and ") && l.includes("recall_learnings"))).toBe(true);
  });

  it("keeps secrets out of the action log, and lets learn leave out scope", async () => {
    const d = dir();
    const store = new LearnedStore(join(d, "learned.json"));
    const verbs = createCoordinatorActions({ source: createFixtureSource(), log: { append: () => {} }, pulls: {} as never, reviews: {} as never, allowedRepos: async () => [], logFile: join(d, "log.jsonl"), learned: store })({ slug: "ppn", operatorWords: "remember password: hunter22x" });
    const learn = verbs.find((v) => v.name === "learn")!;
    expect(learn.params.scope.optional).toBe(true);
    expect(await learn.run({ text: "password: hunter22x", kind: "fact", quote: "password: hunter22x" })).toMatch(/^Not done/);
    expect(readFileSync(join(d, "log.jsonl"), "utf8")).not.toContain("hunter22x");
  });
});
