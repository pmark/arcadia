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
import { createOperatorHandler } from "./handler.ts";
import { createHttpSource } from "../src/client/http.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { MIDI_INSTRUCTIONS } from "../../../tests/fixtures/midiChecklist.ts";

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
  const task = api.addTask("midi", { planId: plan.id, title: "Check the input", owner: "operator", acceptance: ["Note confirmed"], instructions: MIDI_INSTRUCTIONS });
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
  return { api, dir, code, now, files, state, mark };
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

/**
 * Operator QA, runnable: a disposable host whose approved plan ends in the operator's three-part MIDI
 * checklist, served over the real HTTP route, with a phone and a desk client.
 *   pnpm exec vitest run apps/web/server/markRefusal.test.ts -t "over HTTP"
 */
describe("over HTTP: the disposable QA host", () => {
  it("serves the three-part step to phone and desk, refuses a bad mark with nothing changed, and completes the plan on a valid one", async () => {
    const h = finalOperatorStep();
    const dir = h.dir;
    const handle = createOperatorHandler(createLoopSource(h.api, { conversationsDir: join(dir, "conversations"), now: () => h.now, visitsFile: join(dir, "visits.json") }));
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const phone = createHttpSource(base);
      const desk = createHttpSource(base);
      const step = async (device: typeof phone) => (await device.board()).steps.find((s) => s.code === h.code)!;

      expect((await step(phone)).instructions?.[0]).toMatchObject({ materials: ["MIDI keyboard", "USB cable"], minutes: 2, check: "The keyboard powers on", undo: "Disconnect the cable" });
      await phone.markStep(h.code, { tick: { index: 0, checked: true } });
      expect((await step(desk)).checked).toEqual([0]);
      await desk.markStep(h.code, { tick: { index: 1, checked: true } });
      expect((await step(phone)).checked).toEqual([0, 1]);

      // The plan's last operator step: a bad mark over the route is a 400 and changes nothing.
      const before = h.files();
      const bad = await fetch(`${base}${OPERATOR_API_PREFIX}/board/${h.code}/mark`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ done: true, tick: { index: 99, checked: true } }) });
      expect(bad.status).toBe(400);
      expect(h.files()).toEqual(before);
      expect(h.state()).toEqual({ task: "ready", plan: "approved", doneAt: null, checked: [0, 1] });

      const done = await desk.markStep(h.code, { done: true, tick: { index: 2, checked: true } });
      expect(done.checked).toEqual([0, 1, 2]);
      expect(h.state()).toEqual({ task: "done", plan: "done", doneAt: h.now.toISOString(), checked: [0, 1, 2] });
    } finally {
      server.close();
    }
  });
});
