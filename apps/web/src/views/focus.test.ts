import { describe, expect, it } from "vitest";
import { createFixtureSource } from "../fixtures/source.ts";
import { attentionWords, boardPick, calmWords, focusCounts, focusOrder, shownCode, stageFor } from "./Focus.tsx";
import { workingNow } from "../design/activeTasks.ts";
import { priorityRequests } from "../components/WorkPriority.tsx";
import { ASK_CARD_PREFIX, type DecisionCard, type RankedWork } from "../contract/operator.ts";
import { isStepDone } from "../design/status.ts";

const load = async () => {
  const s = createFixtureSource();
  const [board, cards] = await Promise.all([s.board(), s.cards({ open: true })]);
  return { board, cards: cards.filter((c) => c.kind === "needs-you" || c.kind === "failed") };
};

describe("Focus Board, one focus", () => {
  it("puts the first ranked request ahead of the board's step pick", async () => {
    const { board, cards } = await load();
    const pick = boardPick(board);
    const stage = stageFor(null, board, cards, pick);
    expect(stage).toEqual({ kind: "card", card: cards[0] });
  });

  it("never calls the stage calm while a plan is stopped at the operator: its step leads (issue 3990)", async () => {
    const { board } = await load();
    const step = board.steps.find((s) => !isStepDone(s))!;
    expect(stageFor(null, board, [], null, true)).toEqual({ kind: "calm" });
    const stage = stageFor(null, board, [], null, true, [{ code: step.code }]);
    expect(stage.kind === "step" && stage.step.code).toBe(step.code);
  });

  it("keeps a chosen step on the stage, even once it's done, and says so when it's gone", async () => {
    const { board, cards } = await load();
    const done = board.steps.find((s) => isStepDone(s));
    expect(done).toBeDefined();
    const stage = stageFor({ kind: "step", id: done!.code }, board, cards, boardPick(board));
    expect(stage.kind === "step" && stage.step.code).toBe(done!.code);
    expect(stageFor({ kind: "step", id: "NOPE-9" }, board, cards, null)).toEqual({ kind: "gone", what: "NOPE-9 is no longer on the board." });
    expect(stageFor({ kind: "card", id: "missing" }, board, cards, null)).toEqual({ kind: "gone", what: "That request is no longer open." });
    expect(stageFor({ kind: "card", id: "missing" }, board, [], null, false)).toEqual({ kind: "gone", what: "That request couldn't be verified." });
  });

  it("walks cards first, then open steps, never a step's own card twice or a done step", async () => {
    const { board, cards } = await load();
    const order = focusOrder(board, cards);
    const codes = order.filter((f) => f.kind === "step").map((f) => f.id);
    expect(codes.every((c) => !isStepDone(board.steps.find((s) => s.code === c)!))).toBe(true);
    const owned = new Set(board.steps.flatMap((s) => (s.task?.openCardId ? [s.task.openCardId] : [])));
    expect(order.some((f) => f.kind === "card" && owned.has(f.id))).toBe(false);
    const lastCard = order.map((f) => f.kind).lastIndexOf("card");
    expect(order.findIndex((f) => f.kind === "step")).toBeGreaterThan(lastCard);
  });

  it("never hides a step that needs the operator or failed behind a folded project", async () => {
    const { board } = await load();
    for (const project of board.projects) {
      const steps = board.steps.filter((s) => s.project === project.slug);
      const loud = steps.filter((s) => !isStepDone(s) && (s.task?.status === "needs-you" || s.task?.status === "failed"));
      const words = attentionWords(steps).join(" ");
      if (loud.length > 0) expect(words).toMatch(/needs you|failed/);
    }
  });

  it("is calm by default when no card needs the operator, but never while the cards are unread", async () => {
    const { board, cards } = await load();
    const pick = boardPick(board);
    expect(stageFor(null, board, [], pick)).toEqual({ kind: "calm" });
    // Notices and answered cards ask nothing.
    const quiet = cards.map((c) => ({ ...c, options: [] }));
    expect(stageFor(null, board, quiet, pick)).toEqual({ kind: "calm" });
    expect(stageFor(null, board, [], pick, false).kind).toBe(pick ? "step" : "empty");
    // A card that asks keeps the stage on the work, and a choice always wins.
    expect(stageFor(null, board, cards, pick).kind).not.toBe("calm");
    expect(stageFor({ kind: "step", id: pick!.code }, board, [], pick).kind).toBe("step");
  });

  it("says Nothing needs you plainly, with one line on what is moving", async () => {
    const { board } = await load();
    const words = calmWords(board, boardPick(board));
    expect(words.sentence).toBe("Nothing needs you.");
    expect(words.line).toMatch(/^(\d+ working on \d+ projects?\.|Nothing is running\.)/);
    expect(words.line).not.toMatch(/\b0 /);
    const idle = { ...board, killed: true, steps: board.steps.filter((s) => s.task?.status !== "running") };
    expect(calmWords(idle, null).line).toMatch(/^Nothing is running\. The loop is off\./);
  });

  it("never says Nothing needs you beside a badge: a stopped plan with no board step still counts (#3990)", async () => {
    const { board } = await load();
    expect(calmWords(board, null, null, 1).sentence).toBe("1 thing needs you.");
    expect(calmWords(board, null, null, 5).sentence).toBe("5 things need you.");
    expect(calmWords(board, null, null, 0).sentence).toBe("Nothing needs you.");
  });
});

describe("step codes on screen", () => {
  it("shows short human codes and keeps machine codes off the row", () => {
    expect(shownCode("PPN-3")).toBe(true);
    expect(shownCode("AR-12")).toBe(true);
    expect(shownCode("MOMENTUM-1")).toBe(true);
    expect(shownCode("DEPLOY-9CD0DA9035")).toBe(false);
  });
});

describe("Focus's numbers say what they count (issue 3990)", () => {
  it("says the one number and what is working, never board-step counts", () => {
    expect(focusCounts(68, 1)).toBe("68 things need you. 1 working.");
    expect(focusCounts(1, 0)).toBe("1 thing needs you. Nothing is working.");
    expect(focusCounts(0, 2)).toBe("Nothing needs you. 2 working.");
    // Before the cards are read, no count is claimed.
    expect(focusCounts(null, 0)).toBe("Nothing is working.");
  });

  it("counts working as running workers, by Active work's rule", () => {
    const projects = [
      { activeTasks: [{ state: "working" as const }, { state: "stuck" as const }, { state: "review" as const }], counts: { running: 2 } },
      { counts: { running: 1 } },
      { activeTasks: [], counts: { running: 0 } }
    ];
    expect(workingNow(projects)).toEqual({ working: 2, projects: 2 });
    // A project's folded words say its running workers, which a board-step count missed.
    expect(attentionWords([], 1)).toEqual(["1 working"]);
  });

  it("files an Agent Ask as needing the operator, never as held by the shared order", () => {
    const card = (id: string) => ({ id, project: "arcadia", taskId: null, kind: "needs-you", questionKey: id, title: id, body: "", links: [], options: [{ id: "a", label: "A", consequence: "" }], recommended: null, createdAt: "2026-12-30T00:00:00.000Z", batchId: null, answer: null }) as DecisionCard;
    const ranked = { id: "card:c1", project: "arcadia", title: "c1", target: { kind: "card", id: "c1" } } as RankedWork;
    const { eligible, held } = priorityRequests([card("c2"), card(`${ASK_CARD_PREFIX}p1`), card("c1")], { revision: "r", rotationAvailable: true, ranked: [ranked] });
    expect(eligible.map((c) => c.id)).toEqual(["c1", `${ASK_CARD_PREFIX}p1`]);
    expect(held.map((c) => c.id)).toEqual(["c2"]);
  });
});
