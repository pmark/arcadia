import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { raiseCard } from "../src/loop/cards.js";
import { digestPing } from "../src/loop/notify.js";
import type { LoopTask } from "../src/loop/types.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const time = new Date("2026-12-18T18:00:00Z");
const at = (minutes: number) => new Date(time.getTime() + minutes * 60_000);
const env = { ARCADIA_LOOP: "1" };
const options = [
  { id: "keep", label: "Keep the review slot", consequence: "The release goes to review on Monday." },
  { id: "drop", label: "Give up the slot", consequence: "The release waits a week." }
];

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-decision-break-"));
  dirs.push(dir);
  let now = time;
  const restart = () => new LoopApi(dir, env, () => now);
  const api = restart();
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir, settings: { maxConcurrent: 4 } });
  api.registerProject({ slug: "trek", title: "Number Trek", repoPath: dir, settings: { maxConcurrent: 4 } });
  api.setEnabled(true);
  api.importBoard({ title: "Focus", projects: [{ slug: "midi", title: "MIDI Opener" }, { slug: "trek", title: "Number Trek" }], steps: [
    { code: "MO-1", project: "midi", kind: "you", title: "Protected step" },
    { code: "MO-2", project: "midi", kind: "agent", title: "Review slot", consequenceAt: "2026-12-19T17:00:00Z", waitingCost: "The Monday review slot goes to another app." },
    { code: "NT-1", project: "trek", kind: "agent", title: "Puzzle scope" },
    { code: "NT-2", project: "trek", kind: "agent", title: "Hint wording", consequenceAt: "2026-12-20T17:00:00Z" },
    { code: "NT-3", project: "trek", kind: "agent", title: "Checkout broken", customerHarm: "Players can't buy the full game." }
  ] });
  const ask = (slug: string, code: string, title: string, body: string) => {
    const plan = api.addPlan(slug, { title: `Plan ${code}`, outcome: "Verified" });
    const task = api.addTask(slug, { planId: plan.id, title, acceptance: ["Verified"] });
    api.setPlanStatus(slug, plan.id, "approved");
    const card = api.store.updateCards((file) => raiseCard(file, { project: slug, taskId: task.id, kind: "needs-you", title,
      questionKey: code, body, links: [], options, recommended: "keep" }, now)).card;
    api.store.updateProject(slug, (project) => Object.assign(project.tasks.find((t) => t.id === task.id)!,
      { status: "needs-you", boardCode: code, openCardId: card.id } satisfies Partial<LoopTask>), now);
    return card;
  };
  const pings: string[] = [];
  const deps: Parameters<LoopApi["pollWorkers"]>[0] = {
    launcher: { name: "test", start: async () => { throw new Error("No launch expected"); }, poll: async () => null },
    provider: "test",
    notify: (batch, cards) => { pings.push(digestPing(batch, cards).message); }
  };
  return { api, restart, ask, pings, deps, advance: (to: Date) => { now = to; } };
}

describe("decisions at a natural break", () => {
  it("gathers the decisions that waited across projects, answers each on its own, and asks none twice", async () => {
    const { api, restart, ask, pings, deps, advance } = setup();
    const focus = api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 60 });
    advance(at(5));
    const slot = ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready for the store's Monday review.");
    const scope = ask("trek", "NT-1", "Cut the puzzle scope?", "Two puzzle packs would fit before the holiday.");
    const hint = ask("trek", "NT-2", "Change the hint wording?", "Players stall on level 4.");
    const harm = ask("trek", "NT-3", "Roll back checkout?", "Checkout fails since the last release.");
    advance(at(10));
    await restart().pollWorkers(deps);
    // The focus firewall: only customer harm interrupts, once.
    expect(pings).toHaveLength(1);
    expect(pings[0]).toContain("Roll back checkout?");

    advance(at(40));
    restart().endFocus(focus.period.since);
    const view = restart().decisionBreak();
    expect(view.current).toMatchObject({ key: `focus-ended:${focus.period.since}`, reason: "focus-ended" });
    expect(view.decisions.map(({ cardId }) => cardId)).toEqual([slot.id, scope.id, hint.id]);
    expect(view.urgent).toEqual([{ cardId: harm.id, project: "trek", title: "Roll back checkout?" }]);
    expect(view.decisions[0]).toEqual({
      cardId: slot.id, project: "midi", title: "Keep the review slot?",
      recommendation: "Keep the review slot", happens: "The release goes to review on Monday.",
      why: "The beta build is ready for the store's Monday review.",
      dueAt: "2026-12-19T17:00:00.000Z", waitingCost: "The Monday review slot goes to another app.", deadlineKnown: true,
      offeredAt: view.current!.at
    });
    expect(view.decisions[1]).toMatchObject({ project: "trek", dueAt: null, waitingCost: null });
    expect(view.decisions[2]).toMatchObject({ dueAt: "2026-12-20T17:00:00.000Z", waitingCost: null });
    // Reopening the same break, from any device, offers the same decisions again in place.
    expect(restart().changeDecisionBreak({ offer: "focus-ended", key: `focus-ended:${focus.period.since}` })).toEqual(view);

    // One answered, one put off, one left open.
    restart().answerCard(slot.id, { optionId: "keep" });
    const afterPutOff = restart().changeDecisionBreak({ putOff: scope.id, until: at(180).toISOString() });
    expect(afterPutOff.putOff).toMatchObject([{ cardId: scope.id, returnsAt: at(180).toISOString() }]);
    expect(afterPutOff.decisions.map(({ cardId }) => cardId)).toEqual([hint.id]);
    const cards = new Map(restart().listCards().map((card) => [card.id, card]));
    expect(cards.get(slot.id)?.answer).toMatchObject({ optionId: "keep", by: "operator" });
    for (const id of [scope.id, hint.id, harm.id]) expect(cards.get(id)?.answer).toBeNull();

    // No digest asks any of them again after the focus.
    advance(at(45));
    await restart().pollWorkers(deps);
    advance(at(50));
    await restart().pollWorkers(deps);
    expect(pings).toHaveLength(1);

    // Today's goal met is the next break: the left-open one isn't asked again, the put-off one isn't back yet.
    const { day } = restart().dailyGoal();
    restart().changeDailyGoal({ day, action: "set", title: "Ship the beta" });
    restart().changeDailyGoal({ day, action: "meet" });
    const goalMet = restart().changeDecisionBreak({ offer: "goal-met", key: `goal-met:${day}` });
    expect(goalMet.decisions).toEqual([]);
    expect(goalMet.stillOpen).toMatchObject([{ cardId: hint.id, offeredAt: at(40).toISOString() }]);
    expect(goalMet.putOff).toMatchObject([{ cardId: scope.id }]);

    // After its return time, the put-off decision is back at the next break, saying so; still nothing pings.
    restart().changeDailyGoal({ day, action: "continue" });
    advance(at(200));
    await restart().pollWorkers(deps);
    const back = restart().changeDecisionBreak({ offer: "returned", key: "returned:evening" });
    expect(back.decisions).toMatchObject([{ cardId: scope.id, backFrom: at(40).toISOString() }]);
    expect(back.stillOpen.map(({ cardId }) => cardId)).toEqual([hint.id]);
    advance(at(205));
    await restart().pollWorkers(deps);
    expect(pings).toHaveLength(1);
    expect(restart().listCards().filter((card) => card.answer).map(({ id }) => id)).toEqual([slot.id]);
  });

  it("refuses to put off a decision that is answered or a return beyond a week, and says when the order is unknown", () => {
    const { api, restart, ask } = setup();
    const slot = ask("midi", "MO-2", "Keep the review slot?", "");
    expect(() => restart().changeDecisionBreak({ putOff: slot.id, until: at(8 * 24 * 60).toISOString() })).toThrow(/within a week/);
    expect(() => restart().changeDecisionBreak({ putOff: slot.id, until: at(-1).toISOString() })).toThrow(/within a week/);
    api.answerCard(slot.id, { optionId: "drop" });
    expect(() => restart().changeDecisionBreak({ putOff: slot.id, until: at(60).toISOString() })).toThrow(/no longer open/);
    const other = ask("trek", "NT-1", "Cut the puzzle scope?", "");
    expect(restart().decisionBreak().decisions).toMatchObject([{ cardId: other.id, why: null, recommendation: "Keep the review slot", deadlineKnown: true }]);
  });

  it("leaves a decision whose waiting cost lands during protected focus on the urgent path", async () => {
    const { api, restart, ask, deps, pings, advance } = setup();
    advance(new Date("2026-12-19T16:00:00Z"));
    const { period } = api.beginFocus({ kind: "step", id: "MO-1", project: "midi", title: "", minutes: 120 });
    const slot = ask("midi", "MO-2", "Keep the review slot?", "The beta build is ready.");
    const scope = ask("trek", "NT-1", "Cut the puzzle scope?", "Two packs would fit.");
    const leftAt = "2026-12-19T16:30:00.000Z";
    advance(new Date("2026-12-19T16:45:00Z"));
    const view = restart().changeDecisionBreak({ offer: "returned", key: `returned-focus:${period.since}:${leftAt}` });
    expect(view.decisions.map(({ cardId }) => cardId)).toEqual([scope.id]);
    expect(view.urgent.map(({ cardId }) => cardId)).toEqual([slot.id]);
    expect(restart().protectedFocus()?.period).toEqual(period);
    await restart().pollWorkers(deps);
    expect(pings).toHaveLength(1);
    expect(pings[0]).toContain("Keep the review slot?");
  });
});
