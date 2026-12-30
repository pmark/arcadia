/** Steps that no longer apply leave the list, on the host's own records (src/loop/setAside.ts), through the Operator app. */
import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { operatorStepCode } from "../../../src/loop/operatorSteps.ts";
import { SourceProvider } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import { ROUTES } from "../src/contract/routes.ts";
import { Focus } from "../src/views/Focus.tsx";
import { createLoopSource } from "./loopSource.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "";
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
};

/** A host's records: an approved plan stopped at the operator's step, with an agent step after it. */
function host() {
  const dir = mkdtempSync(join(tmpdir(), "operator-aside-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const now = new Date("2026-12-30T18:00:00Z");
  const api = new LoopApi(dir, {}, () => now);
  api.registerProject({ slug: "nt", title: "Number Trek", repoPath: dir });
  const plan = api.addPlan("nt", { title: "Store launch", outcome: "On sale" });
  const task = api.addTask("nt", { planId: plan.id, title: "Sign the paid apps agreement", owner: "operator", instructions: ["Open App Store Connect", "Sign it"], acceptance: ["Signed"] });
  const after = api.addTask("nt", { planId: plan.id, title: "Submit the build", acceptance: ["Submitted"], dependsOn: [task.id] });
  api.setPlanStatus("nt", plan.id, "approved");
  api.board();
  const source = (restarted = false) => createLoopSource(restarted ? new LoopApi(dir, {}, () => now) : api, { conversationsDir: join(dir, "conversations"), preparedSteps: true });
  return { api, dir, plan, task, after, code: operatorStepCode(task.id), source };
}

async function render(source: ReturnType<ReturnType<typeof host>["source"]>, step: string | null) {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  cleanups.push(() => {
    act(() => root.unmount());
    el.remove();
  });
  await act(async () => root.render(<SourceProvider source={source} pollMs={0}><TalkProvider><Focus step={step} /></TalkProvider></SourceProvider>));
  await settle();
  const buttons = (within: ParentNode = el) => [...within.querySelectorAll<HTMLElement>("button")];
  const press = async (label: string | RegExp, within: ParentNode = el) => {
    const button = buttons(within).find((b) => typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? ""));
    expect(button, String(label)).toBeDefined();
    await act(async () => button!.click());
    await settle();
  };
  return { el, press, buttons, sheet: () => el.querySelector<HTMLElement>("[role=dialog]") };
}

describe("on the host's records, through the app", () => {
  it("“Its plan was replaced” takes the step off the list with one line; it is kept, nothing starts, and Bring back on Focus returns it after a restart", async () => {
    const { api, task, after, code, source } = host();
    const counted = () => source().portfolio().then((p) => p.projects.flatMap((project) => project.yourSteps ?? []).map((stop) => stop.code));
    expect(await counted()).toEqual([code]);
    const first = await render(source(), code);
    expect(first.sheet()!.textContent).toContain("Handled elsewhere, or no longer applies");
    await first.press("Its plan was replaced", first.sheet()!);

    const board = await ROUTES.board.call(source());
    expect(board.steps.map((step) => step.code)).not.toContain(code);
    expect(board.asides?.[0].line).toBe("Your step “Sign the paid apps agreement” in the plan “Store launch” left your list because its plan was replaced.");
    expect(await counted()).toEqual([]);
    const tasks = api.getProject("nt").tasks;
    expect([tasks.find((t) => t.id === task.id)!.status, tasks.find((t) => t.id === after.id)!.status]).toEqual(["ready", "ready"]);

    // A restart of the host, then Focus: the one line, and one tap back.
    const focus = await render(source(true), null);
    const notice = focus.el.querySelector<HTMLElement>("[aria-label='Steps that may no longer apply']")!;
    expect(notice.textContent).toContain("left your list because its plan was replaced");
    await focus.press("Bring back", notice);
    expect(focus.el.textContent).toContain("Your step is back on your list.");
    const back = await ROUTES.board.call(source(true));
    expect(back.steps.map((step) => step.code)).toContain(code);
    expect(back.asides).toBeUndefined();
    expect(api.stoppedAtYou().map((stop) => stop.code)).toEqual([code]);
  });

  it("asks once about a paused project, with Arcadia's recommendation, and removes nothing until answered", async () => {
    const { api, code, source } = host();
    api.updateSettings("nt", { paused: true });
    const focus = await render(source(), null);
    const notice = focus.el.querySelector<HTMLElement>("[aria-label='Steps that may no longer apply']")!;
    expect(notice.textContent).toContain("Number Trek is paused. Is your step “Sign the paid apps agreement” still yours to do?");
    expect(notice.textContent).toContain("Arcadia recommends setting it aside");
    expect((await ROUTES.board.call(source())).steps.map((step) => step.code)).toContain(code);
    await focus.press("Set it aside (recommended)", notice);
    const board = await ROUTES.board.call(source(true));
    expect(board.steps.map((step) => step.code)).not.toContain(code);
    expect(board.asideAsks).toBeUndefined();
    expect(board.asides?.[0].line).toContain("left your list because it's handled elsewhere");
  });

  it("“Not doing it” shows Undo at once, and Undo puts the step and its plan back", async () => {
    const { api, task, code, source } = host();
    const app = await render(source(), code);
    await app.press("Not doing it", app.sheet()!);
    expect(app.sheet()!.textContent).toContain("Arcadia won't bring this up again.");
    expect(app.buttons(app.sheet()!).map((b) => b.textContent?.trim())).toContain("Undo");
    await app.press("Undo", app.sheet()!);
    const step = (await ROUTES.board.call(source())).steps.find((s) => s.code === code)!;
    expect([step.doneAt ?? null, step.letGo ?? null]).toEqual([null, null]);
    expect(api.getProject("nt").tasks.find((t) => t.id === task.id)!.status).toBe("ready");
  });
});
