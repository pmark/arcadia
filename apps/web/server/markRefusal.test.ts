/**
 * A refused mark changes nothing (#3730): every tick and list check runs before
 * the board or the plan is touched, through the normal path (contract route →
 * LoopSource → LoopApi) and through the LoopApi directly.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { operatorStepCode } from "../../../src/loop/operatorSteps.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { createLoopSource } from "./loopSource.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function finalOperatorStep() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-mark-refusal-"));
  dirs.push(dir);
  const now = new Date("2026-12-19T12:00:00Z");
  const api = new LoopApi(dir, {}, () => now);
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
  const plan = api.addPlan("midi", { title: "Check the MIDI input", outcome: "Listen to one note" });
  const task = api.addTask("midi", { planId: plan.id, title: "Check the input", owner: "operator", acceptance: ["Note confirmed"], instructions: ["Connect cable", "Select input", "Listen"] });
  api.setPlanStatus("midi", plan.id, "approved");
  api.syncOperatorSteps();
  const code = operatorStepCode(task.id);
  const source = createLoopSource(api, { conversationsDir: join(dir, "conversations"), now: () => now, visitsFile: join(dir, "visits.json") });
  const files = () => [readFileSync(join(dir, "board.json"), "utf8"), JSON.stringify(api.getProject("midi"))];
  const state = () => {
    const project = api.getProject("midi");
    const step = api.board().steps.find((s) => s.code === code)!;
    return { task: project.tasks.find((t) => t.id === task.id)!.status, plan: project.plans.find((p) => p.id === plan.id)!.status, doneAt: step.doneAt ?? null, checked: step.checked ?? [] };
  };
  const mark = (body: unknown) => Promise.resolve().then(() => ROUTES.markStep.call(source, { code }, new URLSearchParams(), body));
  return { api, code, now, files, state, mark };
}

describe("a refused mark on a plan's last operator step", () => {
  it("done with an out-of-range tick is refused and leaves the task, the plan and the board as they were", async () => {
    const h = finalOperatorStep();
    const before = h.files();
    await expect(h.mark({ done: true, tick: { index: 99, checked: true } })).rejects.toThrow(/part 100/);
    expect(h.state()).toEqual({ task: "ready", plan: "approved", doneAt: null, checked: [] });
    expect(h.files()).toEqual(before);
  });

  it("done with both checked and tick is refused at the route with nothing changed", async () => {
    const h = finalOperatorStep();
    const before = h.files();
    await expect(h.mark({ done: true, checked: [0], tick: { index: 1, checked: true } })).rejects.toThrow(/not both/);
    expect(h.files()).toEqual(before);
  });

  it("the same refusals through the LoopApi directly change nothing", () => {
    const h = finalOperatorStep();
    const before = h.files();
    expect(() => h.api.markBoardStep(h.code, { done: true, tick: { index: 3, checked: true } })).toThrow(/part 4/);
    expect(() => h.api.markBoardStep(h.code, { done: true, tick: { index: 0.5, checked: true } })).toThrow(/no part/);
    expect(() => h.api.markBoardStep(h.code, { done: true, checked: [0], tick: { index: 0, checked: true } })).toThrow(/not both/);
    expect(() => h.api.markBoardStep(h.code, { letGo: {}, tick: { index: 9, checked: true } })).toThrow(/part 10/);
    expect(() => h.api.markBoardStep(h.code, { done: true, tick: { index: 0, checked: "yes" as unknown as boolean } })).toThrow(/true or false/);
    expect(h.state()).toEqual({ task: "ready", plan: "approved", doneAt: null, checked: [] });
    expect(h.files()).toEqual(before);
  });

  it("a valid tick with done still completes the step, its task and its plan in one mark", async () => {
    const h = finalOperatorStep();
    const step = await h.mark({ done: true, tick: { index: 2, checked: true } });
    expect(step.checked).toEqual([2]);
    expect(step.doneAt).toBe(h.now.toISOString());
    expect(h.state()).toEqual({ task: "done", plan: "done", doneAt: h.now.toISOString(), checked: [2] });
  });
});
