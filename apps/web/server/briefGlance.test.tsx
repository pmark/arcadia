import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NEXT_AT, nextStepState } from "../../../tests/e2e/fixtures/nextStep.ts";
import { SourceProvider } from "../src/client/data.tsx";
import type { OperatorSource } from "../src/contract/operator.ts";
import { briefGlance, glanceWords } from "../src/design/briefGlance.ts";
import { BriefView } from "../src/views/Brief.tsx";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: NEXT_AT }));
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  vi.useRealTimers();
});
const ago = (days: number) => new Date(NEXT_AT.getTime() - days * 86_400_000).toISOString();

type Input = Parameters<typeof briefGlance>[0];
const project = (slug: string, more: object = {}) => ({ slug, title: slug, ...more });
const step = (slug: string, reason: string, more: object = {}) => ({ id: `${slug}:${reason}`, project: slug, title: reason, target: { kind: "step", id: reason }, reason, why: "Why.", minutes: null, desk: false, since: null, opens: 0, ...more });
const glance = (input: { projects: object[]; order?: object[] | null; steps?: object[]; asides?: object[] }) =>
  briefGlance({ projects: input.projects, next: input.order === null ? null : { order: input.order ?? [] }, board: { steps: input.steps ?? [], asides: input.asides }, since: ago(0.5), now: NEXT_AT } as unknown as Input);

it("names a project as urgent only for harm, a date or work it holds up, and says why, how long and what comes after", () => {
  const { urgent, moving } = glance({
    projects: [project("a", { activeTasks: [{ title: "Busy", state: "working" }] }), project("b"), project("c", { activeTasks: [{ title: "Build it", state: "working" }, { title: "Broke", state: "stuck" }], recentTasks: [{ title: "Done now", outcome: "done", endedAt: ago(0.1) }, { title: "Done before", outcome: "done", endedAt: ago(2) }] })],
    order: [step("a", "unblocks", { minutes: 15, opens: 2 }), step("a", "due"), step("b", "waited"), step("b", "ready")]
  });
  expect(urgent).toMatchObject([{ project: "a", more: 1, says: ["Why.", "It takes about 15 minutes.", "When you're done, 2 later steps can start."] }]);
  // One that held later steps up for days counts, and says so once.
  expect(glance({ projects: [project("d")], order: [step("d", "waited", { opens: 3 })] }).urgent).toMatchObject([{ project: "d", says: ["Why."] }]);
  // Each project is in one of the two, and only what happened since the last look counts as movement.
  expect(moving).toEqual([{ project: "c", now: ["Build it"], done: ["Done now"] }]);
});

it("brings up what was set aside a week ago with no way back, never what returns by itself or is settled", () => {
  const parked = (title: string, days: number, wake: object, more: object = {}) => ({ project: "a", title, parked: { at: ago(days), by: "operator", wake, ...more } });
  const { aside } = glance({
    projects: [project("a"), project("b")],
    steps: [parked("Old", 9, { kind: "someday" }), parked("New", 2, { kind: "someday" }), parked("Dated", 9, { kind: "date", on: ago(-3) }), parked("Reply", 9, { kind: "room" }, { waitingOn: { who: "Sam", part: 0 } })],
    asides: [{ project: "b", label: "A plan", reason: "plan-set-aside", at: ago(20) }, { project: "b", label: "Handled", reason: "handled-elsewhere", at: ago(20) }]
  });
  expect(aside).toEqual([{ project: "b", titles: ["A plan"], more: 0, days: 20 }, { project: "a", titles: ["Old"], more: 0, days: 9 }]);
});

it("says the day in one sentence, and never calls an unread list empty", () => {
  const rows = (n: number) => Array.from({ length: n }, () => ({})) as never[];
  const say = (urgent: number | null, moving: number) => glanceWords({ urgent: urgent === null ? null : rows(urgent), moving: rows(moving), aside: [] });
  expect([say(2, 3), say(1, 1), say(1, 0), say(0, 1), say(0, 0), say(null, 1), say(null, 0)]).toEqual([
    "Two projects need you soon, and three are moving.", "One project needs you soon, and one is moving.", "One project needs you soon.",
    "Nothing is urgent. One project is moving.", "Nothing is urgent, and no agent is at work.",
    "Arcadia can't tell what's urgent right now, but one project is moving.", "Arcadia can't tell what's urgent right now."
  ]);
  expect(glance({ projects: [project("a")], order: null }).urgent).toBeNull();
});

it("opens on names alone, with the details and last night's words folded, and the to-do list one press away", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-brief-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const { api } = nextStepState(dir);
  const source: OperatorSource = createLoopSource(api, { now: () => NEXT_AT, conversationsDir: join(dir, "conversations") });
  const read = source.workPriority!.bind(source);
  source.workPriority = async (...args) => {
    const priority = await read(...args);
    const [first] = priority!.next!.order;
    Object.assign(first, { reason: "due", why: "Its time has passed." });
    return priority;
  };
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  cleanups.push(() => { act(() => root.unmount()); el.remove(); });
  await act(async () => root.render(<SourceProvider source={source}><BriefView /></SourceProvider>));
  await act(async () => { await new Promise((done) => setTimeout(done, 60)); });
  expect(el.querySelector("h1")?.textContent).toMatch(/^Good /);
  expect(el.textContent).toContain("One project needs you soon.");
  expect(el.querySelector(".btn-primary")?.getAttribute("href")).toBe("#/todo");
  expect(el.querySelectorAll(".btn-primary")).toHaveLength(1);
  expect([...el.querySelectorAll("details")].map(({ open }) => open)).toEqual([false, false]);
  expect(el.querySelector(".brief-group summary")?.textContent).toContain("Garden Planner");
  expect(el.querySelector(".brief-more")?.textContent).toContain("Its time has passed. It takes about 15 minutes.");
});
