import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAddIdea, checkIdeaAct, checkIdeaSettings, boardFold, ideaPreview, requestWords } from "../src/contract/labIdeas.ts";
import { cleanIris, createLabIdeas, irisPrompt, parseIris, type IrisInput, type IrisRefiner } from "./labIdeas.ts";
import type { Picture } from "./pictures.ts";
import { OperatorError } from "../src/contract/operator.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const A = "a".repeat(32);

function setup(opts: { iris?: IrisRefiner | null; ask?: () => Promise<void>; context?: () => Promise<never> } = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), "ideas-"));
  let clock = Date.parse("2026-12-18T10:00:00Z");
  const timers: { fn: () => void; at: number }[] = [];
  const asked: { words: string; files: Picture[] }[] = [];
  const seen: IrisInput[] = [];
  const iris: IrisRefiner =
    opts.iris ??
    (async (input) => {
      seen.push(input);
      return {
        notes: "They want the sky to feel alive.",
        advice: input.ideas.map((i) => ({ id: i.id, text: `Which part of "${i.words}" matters most?` })),
        requests: [
          { title: "Make the stars twinkle", what: "Stars fade in and out slowly.", why: "It feels alive.", done: ["Stars twinkle on a phone"], from: input.ideas.map((i) => i.id), kind: "polished" },
          { title: "Add a comet", what: "A comet crosses now and then.", why: "Surprise.", done: ["A comet shows within a minute"], from: [], kind: "suggestion", temperature: 6 },
          { title: "Turn it into a game", what: "Catch the stars.", why: "Fun.", done: ["Tapping a star scores"], from: [], kind: "suggestion", temperature: 10 }
        ]
      };
    });
  const ideas = createLabIdeas({
    stateDir,
    lab: {
      context: opts.context ?? (async () => ({ title: "Sky", about: "A night sky.", recent: ["Start the Sky experiment"], page: "Sky", others: [{ title: "Tide", about: "Tides" }] })),
      askWithFiles: async (req, files) => {
        asked.push({ words: req.words, files });
        await opts.ask?.();
        return { did: ["Rowan's crew started on it (task T5)."], href: null, task: { id: "T5", title: "x", status: "running" } };
      }
    },
    source: { portfolio: async () => ({ id: "p", title: "P", brand: null, projects: [{ slug: "nt", title: "Number Trek" }] }) as never },
    pictures: { held: (id) => (id === A ? { type: "image/png", bytes: PNG } : null) },
    iris: opts.iris === null ? undefined : iris,
    now: () => clock,
    schedule: (fn, ms) => {
      const t = { fn, at: clock + ms };
      timers.push(t);
      return { cancel: () => timers.splice(timers.indexOf(t), 1) };
    }
  });
  const advance = async (ms: number) => {
    clock += ms;
    for (const t of timers.filter((x) => x.at <= clock)) {
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
    await new Promise((r) => setTimeout(r, 20));
  };
  return { ideas, stateDir, asked, seen, timers, advance, setClock: (v: number) => (clock = v) };
}

describe("the idea board's requests", () => {
  it("checks what the page sends", () => {
    expect(checkAddIdea({ name: "sky", words: "  twinkle  " })).toEqual({ name: "sky", words: "twinkle" });
    expect(checkAddIdea({ name: "sky", words: "", pictures: [A] })).toEqual({ name: "sky", words: "", pictures: [A] });
    expect(checkAddIdea({ name: "sky", words: " " })).toMatch(/words or pictures/);
    expect(checkAddIdea({ name: "../x", words: "a" })).toMatch(/experiment's name/);
    expect(checkIdeaAct({ name: "sky", op: "look" })).toEqual({ name: "sky", op: "look" });
    expect(checkIdeaAct({ name: "sky", op: "build", id: "abc-123" })).toEqual({ name: "sky", op: "build", id: "abc-123" });
    expect(checkIdeaAct({ name: "sky", op: "nuke", id: "abc-123" })).toMatch(/isn't something/);
    expect(checkIdeaSettings({ involvement: "yes-and", low: 3, high: 9, quietMinutes: 2 })).toEqual({ involvement: "yes-and", low: 3, high: 9, quietMinutes: 2 });
    expect(checkIdeaSettings({ involvement: "yes-and", low: 8, high: 3, quietMinutes: 2 })).toMatch(/low to high/);
    expect(checkIdeaSettings({ involvement: "loud", low: 0, high: 1, quietMinutes: 2 })).toMatch(/how much Iris/);
  });

  it("folds a long board and long ideas so it never overwhelms", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ at: `2026-12-18T10:0${i}:00Z`, n: i }));
    const fold = boardFold(many);
    expect(fold.shown.map((x) => x.n)).toEqual([8, 7, 6, 5, 4]);
    expect(fold.folded).toBe(4);
    expect(ideaPreview("a\nb\nc\nd")).toEqual({ text: "a\nb\nc", more: true });
    expect(ideaPreview("short")).toEqual({ text: "short", more: false });
    expect(ideaPreview("word ".repeat(100)).text.length).toBeLessThanOrEqual(281);
  });
});

describe("the idea board", () => {
  it("keeps ideas and pictures on the host, waits for a quiet spell, then Iris polishes them into requests", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "make the stars twinkle" });
    await t.advance(60_000);
    const board = await t.ideas.add({ name: "sky", words: "", pictures: [A] });
    expect(board.ideas).toHaveLength(2);
    expect(board.ideas[1].pictures[0]).toMatch(/^[0-9a-f]{16}\.png$/);
    expect(t.ideas.picture(board.ideas[1].pictures[0])?.bytes).toEqual(PNG);
    expect(board.nextLook).toBe(new Date(Date.parse("2026-12-18T10:01:00Z") + 3 * 60_000).toISOString());
    // Adding started no work.
    expect(t.asked).toHaveLength(0);
    await t.advance(2 * 60_000);
    expect(t.seen).toHaveLength(0);
    await t.advance(60_000 + 100);
    expect(t.seen).toHaveLength(1);
    expect(t.seen[0].ideas.map((i) => i.words)).toEqual(["make the stars twinkle", ""]);
    expect(t.seen[0].ideas[1].pictures[0].bytes).toEqual(PNG);
    const after = await t.ideas.view("sky");
    // Polish: only the polished request; suggestions are for "yes, and…".
    expect(after.requests.map((r) => r.title)).toEqual(["Make the stars twinkle"]);
    expect(after.ideas.every((i) => i.usedBy === after.requests[0].id)).toBe(true);
    expect(after.notes).toBe("They want the sky to feel alive.");
    expect(after.nextLook).toBeNull();
    expect(JSON.parse(readFileSync(join(t.stateDir, "lab-ideas", "sky.json"), "utf8")).requests).toHaveLength(1);
  });

  it("builds a request through the Lab's ask with its ideas' pictures, and only then", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle", pictures: [A] });
    const looked = await t.ideas.act({ name: "sky", op: "look" });
    expect(looked.did).toEqual(["Iris wrote a change request."]);
    const r = looked.requests[0];
    const built = await t.ideas.act({ name: "sky", op: "build", id: r.id });
    expect(t.asked).toHaveLength(1);
    expect(t.asked[0].words).toBe(requestWords(r));
    expect(t.asked[0].words).toContain("Done when:\n- Stars twinkle on a phone");
    expect(t.asked[0].files[0].bytes).toEqual(PNG);
    expect(built.requests[0]).toMatchObject({ state: "building", task: "T5" });
    await expect(t.ideas.act({ name: "sky", op: "build", id: r.id })).rejects.toThrow(/already being built/);
  });

  it("starts one task when Build it is pressed twice at once, and reopens a request whose start failed", async () => {
    let release = () => {};
    const t = setup({
      ask: () =>
        new Promise<void>((resolve) => {
          release = () => resolve();
        })
    });
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    const r = (await t.ideas.act({ name: "sky", op: "look" })).requests[0];
    const first = t.ideas.act({ name: "sky", op: "build", id: r.id });
    const second = t.ideas.act({ name: "sky", op: "build", id: r.id });
    await expect(second).rejects.toThrow(/already being built/);
    await new Promise((x) => setTimeout(x, 10));
    release();
    await expect(first).resolves.toMatchObject({ requests: [{ state: "building", task: "T5" }] });
    expect(t.asked).toHaveLength(1);

    // A sweep queued the moment the task starts never reopens it for a second build.
    const waiting: (() => void)[] = [];
    const go = () => waiting.splice(0).forEach((f) => f());
    const t3 = setup({ ask: () => new Promise<void>((resolve) => void waiting.push(resolve)) });
    t3.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t3.ideas.add({ name: "sky", words: "twinkle" });
    const r3 = (await t3.ideas.act({ name: "sky", op: "look" })).requests[0];
    const building = t3.ideas.act({ name: "sky", op: "build", id: r3.id });
    await new Promise((x) => setTimeout(x, 10));
    go();
    // A sweep and a second press at every moment around the start: one task, never two.
    const presses = Array.from({ length: 30 }, (_, n) => n).map(async (n) => {
      for (let i = 0; i < n; i++) await Promise.resolve();
      void t3.ideas.sweep();
      await t3.ideas.act({ name: "sky", op: "build", id: r3.id }).catch(() => undefined);
    });
    await building;
    await new Promise((x) => setTimeout(x, 10));
    go();
    await Promise.all(presses);
    expect(t3.asked).toHaveLength(1);
    expect((await t3.ideas.view("sky")).requests[0]).toMatchObject({ state: "building", task: "T5" });

    const t2 = setup({ ask: () => Promise.reject(new Error("The Lab's crew couldn't start.")) });
    t2.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t2.ideas.add({ name: "sky", words: "twinkle" });
    const r2 = (await t2.ideas.act({ name: "sky", op: "look" })).requests[0];
    await expect(t2.ideas.act({ name: "sky", op: "build", id: r2.id })).rejects.toThrow(/couldn't start/);
    expect((await t2.ideas.view("sky")).requests[0].state).toBe("open");
  });

  it("gives ideas added while Iris was thinking their own look", async () => {
    let release = () => {};
    const seen: string[][] = [];
    const t = setup({
      iris: (input) => {
        seen.push(input.ideas.map((i) => i.words));
        return new Promise((resolve) => {
          release = () => resolve({ notes: "", advice: [], requests: [{ title: "T", what: "W", why: "Y", done: ["d"], from: input.ideas.map((i) => i.id), kind: "polished" }] });
        });
      }
    });
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "first" });
    const looking = t.ideas.act({ name: "sky", op: "look" });
    await new Promise((x) => setTimeout(x, 10));
    await t.advance(1000);
    await t.ideas.add({ name: "sky", words: "while she thinks" });
    release();
    await looking;
    const board = await t.ideas.view("sky");
    expect(board.ideas.find((i) => i.words === "while she thinks")?.usedBy).toBeUndefined();
    expect(board.nextLook).not.toBeNull();
    await t.advance(3 * 60_000 + 100);
    expect(seen).toEqual([["first"], ["while she thinks"]]);
  });

  it("keeps an idea when the Lab can't be read just now, and refuses one for a missing experiment", async () => {
    let fail: Error | null = new Error("git is busy");
    const t = setup({ context: () => (fail ? Promise.reject(fail) : Promise.resolve({ title: "Sky", about: "", recent: [], page: "", others: [] } as never)) });
    await t.ideas.add({ name: "sky", words: "kept anyway" });
    expect((await t.ideas.view("sky")).ideas.map((i) => i.words)).toEqual(["kept anyway"]);
    fail = new OperatorError("not_found", "No experiment called sky in the Lab.");
    await expect(t.ideas.add({ name: "sky", words: "nowhere" })).rejects.toThrow(/No experiment/);
  });

  it("records a look that failed before Iris ran, and doesn't retry it in a loop", async () => {
    // The experiment is there when the idea is added, and gone by the time Iris looks.
    let gone = false;
    const t = setup({ context: () => (gone ? Promise.reject(new OperatorError("not_found", "That experiment isn't in the Lab.")) : Promise.resolve({ title: "Sky", about: "", recent: [], page: "", others: [] } as never)) });
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    gone = true;
    await expect(t.ideas.add({ name: "sky", words: "more" })).rejects.toThrow(/isn't in the Lab/);
    await t.advance(3 * 60_000 + 100);
    const board = await t.ideas.view("sky");
    expect(board.problem).toMatch(/isn't in the Lab/);
    expect(board.nextLook).toBeNull();
    expect(t.timers).toHaveLength(0);
    expect(t.seen).toHaveLength(0);
  });

  it("refuses to touch a board it can't read, instead of starting it over", async () => {
    const t = setup();
    await t.ideas.add({ name: "sky", words: "keep me" });
    writeFileSync(join(t.stateDir, "lab-ideas", "sky.json"), "{ not json");
    await expect(t.ideas.add({ name: "sky", words: "new" })).rejects.toThrow(/can't be read/);
    expect(readFileSync(join(t.stateDir, "lab-ideas", "sky.json"), "utf8")).toBe("{ not json");
  });

  it("re-plans looks when the operator changes Iris's settings", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "off", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    expect(t.timers).toHaveLength(0);
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    expect(t.timers).toHaveLength(1);
    await t.advance(3 * 60_000 + 100);
    expect(t.seen).toHaveLength(1);
  });

  it("puts a dropped request's ideas back on the board", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    const r = (await t.ideas.act({ name: "sky", op: "look" })).requests[0];
    const dropped = await t.ideas.act({ name: "sky", op: "drop", id: r.id });
    expect(dropped.requests[0].state).toBe("dropped");
    expect(dropped.ideas[0].usedBy).toBeUndefined();
    const edited = (await t.ideas.act({ name: "sky", op: "look" })).requests[1];
    const after = await t.ideas.act({ name: "sky", op: "edit", id: edited.id, what: "Twinkle, but slowly." });
    expect(after.requests[1].what).toBe("Twinkle, but slowly.");
  });

  it("in yes-and mode adds Iris's own suggestions within the operator's range", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "yes-and", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    const board = await t.ideas.act({ name: "sky", op: "look" });
    expect(board.requests.map((r) => [r.title, r.kind, r.temperature])).toEqual([
      ["Make the stars twinkle", "polished", undefined],
      ["Add a comet", "suggestion", 6]
    ]);
    expect(t.seen[0].level).toBe("yes-and");
    expect(irisPrompt(t.seen[0])).toMatch(/boldness 2 to 7/);
  });

  it("in advice mode only comments, and with Iris off never looks", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "advice", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    const board = await t.ideas.act({ name: "sky", op: "look" });
    expect(board.requests).toEqual([]);
    expect(board.ideas[0].advice).toBe('Which part of "twinkle" matters most?');
    t.ideas.settings({ involvement: "off", low: 2, high: 7, quietMinutes: 3 });
    const quiet = await t.ideas.add({ name: "sky", words: "more" });
    expect(quiet.nextLook).toBeNull();
    await expect(t.ideas.act({ name: "sky", op: "look" })).rejects.toThrow(/Iris is off/);
  });

  it("keeps ideas when Iris can't run, and says why a look failed", async () => {
    const off = setup({ iris: null });
    const b = await off.ideas.add({ name: "sky", words: "twinkle" });
    expect(b.irisOff).toBe(true);
    expect(b.nextLook).toBeNull();
    const broken = setup({
      iris: async () => {
        throw new Error("she took too long.");
      }
    });
    await broken.ideas.add({ name: "sky", words: "twinkle" });
    const after = await broken.ideas.act({ name: "sky", op: "look" });
    expect(after.problem).toBe("Iris couldn't look: she took too long.");
    expect(after.ideas).toHaveLength(1);
  });

  it("gives ideas added while Iris is thinking their own look when her timer fired mid-look", async () => {
    let release: () => void = () => undefined;
    const looks: string[][] = [];
    let slow = true;
    const t = setup({
      iris: async (input) => {
        looks.push(input.ideas.map((i) => i.words));
        if (slow) await new Promise<void>((r) => (release = r));
        return { notes: "", advice: [], requests: [{ title: `From ${input.ideas.map((i) => i.words).join("+")}`, what: "W", why: "Y", done: ["d"], from: input.ideas.map((i) => i.id), kind: "polished" }] };
      }
    });
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    // The quiet spell passes and Iris starts thinking.
    await t.advance(3 * 60_000 + 100);
    expect(looks).toEqual([["twinkle"]]);
    // While she thinks, a new idea arrives; its quiet spell passes too, so its timer fires into "already looking".
    await t.advance(1000);
    await t.ideas.add({ name: "sky", words: "comets" });
    await t.advance(3 * 60_000 + 100);
    expect(looks).toHaveLength(1);
    slow = false;
    release();
    await new Promise((r) => setTimeout(r, 20));
    const mid = await t.ideas.view("sky");
    expect(mid.requests.map((r) => r.title)).toEqual(["From twinkle"]);
    expect(mid.ideas.find((i) => i.words === "comets")?.usedBy).toBeUndefined();
    // The late idea is still news to Iris, and a timer waits for it.
    expect(mid.nextLook).not.toBeNull();
    expect(t.timers).toHaveLength(1);
    await t.advance(3 * 60_000 + 100);
    expect(looks).toEqual([["twinkle"], ["comets"]]);
    const after = await t.ideas.view("sky");
    expect(after.requests.map((r) => r.title)).toEqual(["From twinkle", "From comets"]);
    expect(after.nextLook).toBeNull();
  });

  it("looks after a restart at boards whose quiet spell passed", async () => {
    const t = setup();
    t.ideas.settings({ involvement: "polish", low: 2, high: 7, quietMinutes: 3 });
    await t.ideas.add({ name: "sky", words: "twinkle" });
    t.ideas.stop();
    t.setClock(Date.parse("2026-12-18T11:00:00Z"));
    await t.ideas.sweep();
    expect(t.seen).toHaveLength(1);
  });
});

describe("Iris's answer", () => {
  const input: IrisInput = { level: "polish", low: 2, high: 7, experiment: { name: "sky", title: "Sky", about: "", recent: [], page: "", others: [] }, portfolio: [], open: [], ideas: [{ id: "i1", words: "x", pictures: [] }] };
  it("reads JSON around words and drops what the board can't hold", () => {
    const out = parseIris('Sure! {"notes":"n","requests":[{"title":"T","what":"W","why":"Y","done":["d"],"from":["i1","nope"],"kind":"polished"},{"title":"","what":"W","from":["i1"]},{"title":"Own","what":"W","from":[],"kind":"suggestion","temperature":4}]} thanks');
    const clean = cleanIris(out, input);
    expect(clean.requests).toEqual([{ title: "T", what: "W", why: "Y", done: ["d"], from: ["i1"], kind: "polished" }]);
    expect(() => parseIris("no json here")).toThrow(/wasn't JSON/);
  });
});
