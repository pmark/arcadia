import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ActiveWork } from "../components/ActiveWork.tsx";
import { activeTasks, workingNow } from "../design/activeTasks.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { calmWords, hasFocusWork } from "./Focus.tsx";

it("lists work across projects even when the board has no corresponding steps", async () => {
  const source = createFixtureSource();
  const portfolio = await source.portfolio();
  const board = await source.board();
  const projects = portfolio.projects.slice(0, 2);
  for (const p of projects) {
    const project = await source.project(p.slug);
    // The same rows; the summary adds host facts (which agent, when last active) the project read doesn't.
    const facts = ({ agent: _a, activeAt: _t, ...row }: NonNullable<typeof p.activeTasks>[number]) => row;
    expect(p.activeTasks?.map(facts)).toEqual(activeTasks(project.tasks).map(facts));
    p.activeTasks = activeTasks([{ ...project.tasks[0], status: "running", activeAt: new Date().toISOString(), id: "shared", title: "Check " + p.slug }]);
    p.counts.running = 1;
  }
  expect(hasFocusWork({ ...board, steps: [] }, { ...portfolio, projects })).toBe(true);
  expect(calmWords({ ...board, steps: [] }, null, { ...portfolio, projects }).line).toContain("2 working on 2 projects");
  const html = renderToStaticMarkup(createElement(ActiveWork, { projects, people: [] }));
  expect(html).toContain("2 working");
  for (const p of projects) {
    expect(html).toContain(p.title);
    expect(html).toContain(`#/p/${p.slug}/task/shared`);
  }
});

it("separates pending PRs from running tasks and drops settled or withdrawn rows", async () => {
  const s = createFixtureSource();
  const p = await s.project((await s.portfolio()).projects[0].slug);
  const url = "https://github.com/example/example/pull/22";
  const done = { ...p.tasks[0], status: "done" as const, pendingMerges: [url], mergedAt: null };
  const items = activeTasks([done, { ...done, mergedAt: "2026-12-15" }, { ...done, withdrawn: true }, { ...done, pendingMerges: [] }]);
  expect(items).toHaveLength(1);
  const render = (tasks: typeof items) => renderToStaticMarkup(createElement(ActiveWork, { single: true, projects: [{ ...p, activeTasks: tasks }], people: [] }));
  expect(render(items)).toContain("1 awaiting merge");
  expect(render(items)).toContain(url);
  expect(render([])).toBe("");
});

it("never calls a stalled worker idle, even before a board import", async () => {
  const s = createFixtureSource();
  const board = { ...await s.board(), steps: [] };
  const portfolio = await s.portfolio();
  const project = portfolio.projects[0];
  const stuck = project.activeTasks?.filter((task) => task.state === "stuck");
  const onlyStuck = { ...portfolio, projects: [{ ...project, activeTasks: stuck }] };
  expect(hasFocusWork(board, onlyStuck)).toBe(true);
  expect(calmWords(board, null, onlyStuck).line).toBe("1 worker is stuck.");
  expect(hasFocusWork(board, { ...portfolio, projects: [] })).toBe(false);
});

it("counts a paused project's running worker as working, as Active work lists it (#3990)", async () => {
  const portfolio = await createFixtureSource().portfolio();
  const [first] = portfolio.projects;
  const project = await createFixtureSource().project(first.slug);
  const paused = { ...first, paused: true, activeTasks: activeTasks([{ ...project.tasks[0], status: "running", activeAt: new Date().toISOString(), id: "still-on-it", title: "Still on it" }]) };
  expect(workingNow([paused]).working).toBe(1);
  expect(renderToStaticMarkup(createElement(ActiveWork, { projects: [paused], people: [] }))).toContain("1 working");
});
