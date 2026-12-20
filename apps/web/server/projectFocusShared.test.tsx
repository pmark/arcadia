import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { SourceProvider, useBump } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import type { OperatorSource } from "../src/contract/operator.ts";
import { whyFirst } from "../src/design/sharedNext.ts";
import { Focus } from "../src/views/Focus.tsx";
import { Project } from "../src/views/Project.tsx";
import { createLoopSource } from "./loopSource.ts";

/**
 * Project and Focus show the same next step from one host read
 * (components/SharedNext.tsx). With nothing to do, each names the precise
 * cause and one permitted move or next check, and stale evidence offers
 * only a fresh read: no restart.
 */
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  sessionStorage.clear();
});

const AT = new Date("2026-12-19T18:00:00.000Z");
const PR = "https://github.com/pmark/midi/pull/12";

function host() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-shared-next-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ARCADIA_LOOP: "1" };
  const restart = () => new LoopApi(dir, env, () => AT);
  const api = restart();
  api.setEnabled(true);
  api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: dir });
  const plan = () => {
    const release = api.addPlan("midi", { title: "Release 1.1", outcome: "Ship MIDI Opener 1.1" });
    const build = api.addTask("midi", { planId: release.id, title: "Build the release", acceptance: ["Build passes"] });
    const test = api.addTask("midi", { planId: release.id, title: "Run the release test", acceptance: ["Test passes"], dependsOn: [build.id] });
    api.setPlanStatus("midi", release.id, "approved");
    return { release, build, test };
  };
  const task = (id: string, patch: Record<string, unknown>) => api.store.updateProject("midi", (p) => { Object.assign(p.tasks.find((t) => t.id === id)!, patch); }, AT);
  return { api, dir, restart, plan, task };
}

async function render(h: ReturnType<typeof host>, node: ReactNode, patch?: (source: OperatorSource) => void) {
  const source = createLoopSource(h.restart(), { conversationsDir: join(h.dir, "conversations"), now: () => AT });
  patch?.(source);
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  cleanups.push(() => { act(() => root.unmount()); el.remove(); });
  const Refresh = () => <button onClick={useBump()}>Refresh test client</button>;
  await act(async () => root.render(<SourceProvider source={source} pollMs={0}><TalkProvider><Refresh />{node}</TalkProvider></SourceProvider>));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const panel = () => el.querySelector<HTMLElement>("[aria-label='Do this next']");
  const click = async (button: HTMLElement) => act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { el, source, panel, click };
}

const primary = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>(".btn-primary")];

type Case = { name: string; cause: string; text: RegExp; control: string; set: (h: ReturnType<typeof host>) => void };
const CASES: Case[] = [
  { name: "idle with eligible work", cause: "eligible-idle", text: /“Build the release” is ready and waits for the loop's next start\./, control: "See the ready step",
    set: (h) => { h.plan(); } },
  { name: "paused", cause: "paused", text: /You paused this project\. Nothing new starts here\./, control: "Resume",
    set: (h) => { h.plan(); h.api.updateSettings("midi", { paused: true }); } },
  { name: "no plan", cause: "no-plan", text: /No plan is in motion here\./, control: "See plans", set: () => {} },
  { name: "external dependency", cause: "external", text: /Later steps wait for pull request 12 to merge\./, control: "Open the pull request",
    set: (h) => { const { build } = h.plan(); h.task(build.id, { status: "done", pendingMerges: [PR] }); } },
  { name: "capacity", cause: "capacity", text: /“Build the release” is ready but can't start: daily cap reached \(0 of 0 starts\)\./, control: "Check again",
    set: (h) => { h.plan(); h.api.store.updateProject("midi", (p) => { p.settings.maxStartsPerDay = 0; }, AT); } },
  // A failed worker's step is itself the operator's top action: opening it is where they choose to start it again.
  { name: "failed worker", cause: "failed", text: /“Build the release” failed\. Nothing restarts by itself\./, control: "Build the release",
    set: (h) => { const { build } = h.plan(); h.task(build.id, { status: "failed", attempts: [{ id: "att_1", persona: "ellis", workerId: "wrk_1", startedAt: AT.toISOString(), endedAt: AT.toISOString(), outcome: "failed", summary: "The build broke", links: [] }] }); } },
  { name: "stale host", cause: "stale", text: /couldn't verify this project's records just now, so it offers nothing to start or restart\./, control: "Check again",
    // A claimed attempt with no worker handle: the host cannot confirm it runs.
    set: (h) => { const { build } = h.plan(); h.task(build.id, { status: "running", attempts: [{ id: "att_2", persona: "ellis", workerId: null, startedAt: AT.toISOString(), endedAt: null, outcome: null, summary: null, links: [] }] }); } }
];

it.each(CASES)("Project and Focus both name the cause when $name", async ({ cause, text, control, set }) => {
  const h = host();
  set(h);
  const before = JSON.stringify(h.api.getProject("midi"));
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />);
  const focus = await render(h, <Focus step={null} />);
  for (const view of [project, focus]) {
    const panel = view.panel();
    expect(panel, "the shared panel").not.toBeNull();
    expect(panel!.dataset.cause).toBe(cause);
    expect(panel!.querySelector("[data-status]")?.textContent).toMatch(text);
    // One primary control: the permitted move or next check, and never a restart.
    expect(primary(panel!).map((b) => b.textContent)).toEqual([control]);
    expect(panel!.textContent).not.toMatch(/Restart|Start again|Launch/);
    expect(panel!.textContent).toMatch(/Milestone/);
    expect(panel!.textContent).toMatch(/Moving/);
    expect(panel!.querySelector("nav[aria-label='Also here']")?.textContent).toMatch(/Conversation.*Vision/);
  }
  expect(project.panel()!.dataset.workRevision).toBe(focus.panel()!.dataset.workRevision);
  // Focus reaches Pause for the project it speaks for; the Project page keeps it in its header.
  expect([...focus.panel()!.querySelectorAll("button")].some((b) => /^(Pause|Resume) MIDI Opener$/.test(b.textContent ?? ""))).toBe(true);
  expect(project.el.querySelector(".pause-button")).not.toBeNull();
  if (cause === "stale") {
    // Checking again only reads: no attempt, no restart, the records unchanged.
    await focus.click(primary(focus.panel()!)[0]);
    await project.click(primary(project.panel()!)[0]);
    expect(focus.panel()!.dataset.cause).toBe("stale");
  }
  expect(JSON.stringify(h.api.getProject("midi"))).toBe(before);
});

it("a failed refresh keeps the last read, says so and offers only Check again", async () => {
  const h = host();
  h.plan();
  let fail = false;
  const focus = await render(h, <Focus step={null} />, (source) => {
    const read = source.workPriority!.bind(source);
    source.workPriority = () => fail ? Promise.reject(new Error("Host unreachable")) : read();
  });
  expect(focus.panel()!.dataset.cause).toBe("eligible-idle");
  fail = true;
  await focus.click([...focus.el.querySelectorAll("button")].find((b) => b.textContent === "Refresh test client")!);
  const panel = focus.panel()!;
  expect(panel.dataset.cause).toBe("stale");
  expect(panel.textContent).toMatch(/This is the last read, from .+\. Arcadia offers nothing to start or restart until a fresh read\./);
  expect(primary(panel).map((b) => b.textContent)).toEqual(["Check again"]);
  fail = false;
  await focus.click(primary(panel)[0]);
  expect(focus.panel()!.dataset.cause).toBe("eligible-idle");
});

it("shows the top action with wait, effort and consequence apart, why it is first and a short batch", async () => {
  const h = host();
  const at = (hours: number) => new Date(+AT + hours * 3_600_000).toISOString();
  h.api.importBoard({ title: "Focus", asOf: AT.toISOString(), projects: [{ slug: "midi", title: "MIDI Opener" }], steps: [
    { code: "WORD", project: "midi", title: "Choose the store wording", kind: "you", group: "Now", minutes: 5, consequenceAt: at(72), instructions: ["Pick a line"] },
    { code: "PHONE", project: "midi", title: "Check playback on the phone", kind: "you", group: "Now", minutes: 15, consequenceAt: at(7), instructions: ["Play the clip"] },
    { code: "A", project: "midi", title: "Tidy the readme", kind: "you", group: "Later", instructions: ["Tidy"] },
    { code: "B", project: "midi", title: "Rename the icon", kind: "you", group: "Later", instructions: ["Rename"] },
    { code: "C", project: "midi", title: "Sort the changelog", kind: "you", group: "Later", instructions: ["Sort"] }
  ] });
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />);
  const focus = await render(h, <Focus step={null} />);
  for (const view of [project, focus]) {
    const panel = view.panel()!;
    expect(panel.dataset.cause).toBe("action");
    expect(primary(panel).map((b) => b.textContent)).toEqual(["Check playback on the phone"]);
    const facts = Object.fromEntries([...panel.querySelectorAll(".shared-top dl > div")].map((row) => [row.querySelector("dt")!.textContent, row.querySelector("dd")!.textContent]));
    expect(facts).toEqual({ Wait: "Unknown", Effort: "About 15 minutes", Consequence: "Consequence in 7 hours" });
    expect(panel.querySelector(".shared-why summary")?.textContent).toBe("Why first?");
    expect(panel.querySelector(".shared-why")?.textContent).toContain("It comes before “Choose the store wording” because its consequence is due sooner than “Choose the store wording”'s.");
    expect([...panel.querySelectorAll("[aria-label='Next steps'] li")].map((li) => li.textContent)).toHaveLength(3);
  }
  expect(project.panel()!.dataset.workRevision).toBe(focus.panel()!.dataset.workRevision);
});

it("why first falls back plainly when nothing else is ready", () => {
  const work = { id: "x", project: "p", title: "X", target: { kind: "step" as const, id: "X" }, explanation: "No dependent work is waiting, effort is unknown.", impact: 0, consequenceAt: null, actionableAt: null, effortMinutes: null };
  expect(whyFirst(work, undefined).at(-1)).toBe("Nothing else is ready to compare it with.");
  expect(whyFirst(work, { ...work, id: "y", title: "Y", impact: 0 }).at(-1)).toMatch(/ties with “Y”/);
  expect(whyFirst({ ...work, impact: 2 }, { ...work, id: "y", title: "Y" }).at(-1)).toBe("It comes before “Y” because it unblocks more work than “Y”.");
});
