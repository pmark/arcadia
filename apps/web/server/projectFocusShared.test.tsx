import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { SourceProvider, useBump } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import type { OperatorSource } from "../src/contract/operator.ts";
import { consequenceWords, effortWords, plainReason, waitWords, whyFirst } from "../src/design/sharedNext.ts";
import { PRIORITY_STALE } from "../src/components/WorkPriority.tsx";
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
/** What each panel puts first: Focus names it on the control; a Project page sets it large above "Do this now" or "Answer it". */
const first = (panel: HTMLElement) => primary(panel).map((b) => /^(Do this now|Answer it)$/.test(b.textContent ?? "") ? panel.querySelector(".shared-title")?.textContent : b.textContent);
const toggle = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLButtonElement>("nav button")].find((b) => /^(Pause|Resume) MIDI Opener$/.test(b.textContent ?? ""));
const claimedWithoutHandle = (h: ReturnType<typeof host>, id: string) => h.task(id, { status: "running", attempts: [{ id: "att_2", persona: "ellis", workerId: null, startedAt: AT.toISOString(), endedAt: null, outcome: null, summary: null, links: [] }] });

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
    set: (h) => { const { build } = h.plan(); claimedWithoutHandle(h, build.id); } },
  { name: "stale host while paused", cause: "stale", text: /couldn't verify this project's records just now/, control: "Check again",
    set: (h) => { const { build } = h.plan(); claimedWithoutHandle(h, build.id); h.api.updateSettings("midi", { paused: true }); } },
  // One finished plan is not the whole project: a paused plan with open work keeps it from reading complete.
  { name: "a finished plan beside a paused one", cause: "no-plan", text: /No plan is in motion here\./, control: "See plans",
    set: (h) => {
      const { release, build, test } = h.plan();
      for (const id of [build.id, test.id]) h.task(id, { status: "done" });
      h.api.setPlanStatus("midi", release.id, "done");
      const later = h.api.addPlan("midi", { title: "Release 1.2", outcome: "Ship 1.2" });
      h.api.addTask("midi", { planId: later.id, title: "Plan 1.2", acceptance: ["Planned"] });
      h.api.setPlanStatus("midi", later.id, "paused");
    } },
  { name: "every plan finished", cause: "complete", text: /Every plan here is finished\./, control: "See plans",
    set: (h) => {
      const { release, build, test } = h.plan();
      for (const id of [build.id, test.id]) h.task(id, { status: "done" });
      h.api.setPlanStatus("midi", release.id, "done");
    } }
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
    expect(first(panel!)).toEqual([control]);
    expect(panel!.textContent).not.toMatch(/Restart|Start again|Launch/);
    expect(panel!.textContent).toMatch(/Milestone/);
    expect(panel!.textContent).toMatch(/Moving/);
    expect(panel!.querySelector("nav[aria-label='Also here']")?.textContent).toMatch(/Conversation.*Vision/);
  }
  expect(project.panel()!.dataset.workRevision).toBe(focus.panel()!.dataset.workRevision);
  // Focus reaches Pause for the project it speaks for; the Project page keeps it in its header.
  const footer = toggle(focus.panel()!);
  expect(footer).toBeDefined();
  // On stale evidence Resume waits for a fresh read; Pause only stops starts, so it stays.
  expect(footer!.disabled).toBe(cause === "stale" && footer!.textContent === "Resume MIDI Opener");
  expect(project.el.querySelector(".pause-button")).not.toBeNull();
  if (cause === "stale") {
    // Checking again only reads: no attempt, no restart, the records unchanged.
    await focus.click(primary(focus.panel()!)[0]);
    await project.click(primary(project.panel()!)[0]);
    expect(focus.panel()!.dataset.cause).toBe("stale");
  }
  expect(JSON.stringify(h.api.getProject("midi"))).toBe(before);
});

it.each([false, true])("a failed refresh keeps the last read, says so and offers only Check again (paused: %s)", async (paused) => {
  const h = host();
  h.plan();
  if (paused) h.api.updateSettings("midi", { paused: true });
  let fail = false;
  const failing = (source: OperatorSource) => {
    const read = source.workPriority!.bind(source);
    source.workPriority = () => fail ? Promise.reject(new Error("Host unreachable")) : read();
  };
  const focus = await render(h, <Focus step={null} />, failing);
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />, failing);
  for (const view of [focus, project]) expect(view.panel()!.dataset.cause).toBe(paused ? "paused" : "eligible-idle");
  fail = true;
  for (const view of [focus, project]) await view.click([...view.el.querySelectorAll("button")].find((b) => b.textContent === "Refresh test client")!);
  // Both pages keep the panel: the last read, said plainly, and only a fresh read to offer.
  for (const view of [focus, project]) {
    const panel = view.panel()!;
    expect(panel.dataset.cause).toBe("stale");
    expect(panel.textContent).toMatch(/This is the last read, from .+\. Arcadia offers nothing to start or restart until a fresh read\./);
    expect(primary(panel).map((b) => b.textContent)).toEqual(["Check again"]);
    expect(panel.querySelectorAll("a.btn-primary, [aria-label='Next steps'] a")).toHaveLength(0);
  }
  // A retained paused status offers no Resume until a fresh read.
  expect(toggle(focus.panel()!)!.disabled).toBe(paused);
  const before = JSON.stringify(h.api.getProject("midi"));
  await focus.click(toggle(focus.panel()!)!);
  if (paused) expect(JSON.stringify(h.api.getProject("midi"))).toBe(before);
  fail = false;
  for (const view of [focus, project]) await view.click(primary(view.panel()!)[0]);
  // Paused either way: Resume was refused while stale, and Pause (a safe write) went through.
  for (const view of [focus, project]) expect(view.panel()!.dataset.cause).toBe("paused");
  expect(h.api.getProject("midi").settings.paused).toBe(true);
  expect(toggle(focus.panel()!)!.disabled).toBe(false);
});

it("the host's stale status wins over fresh-looking work in the same project, in Zen's order too", async () => {
  const h = host();
  const { build } = h.plan();
  claimedWithoutHandle(h, build.id);
  h.api.registerProject({ slug: "drums", title: "Drum importer", repoPath: h.dir });
  h.api.importBoard({ title: "Focus", asOf: AT.toISOString(), projects: [{ slug: "midi", title: "MIDI Opener" }, { slug: "drums", title: "Drum importer" }], steps: [
    { code: "PHONE", project: "midi", title: "Check playback on the phone", kind: "you", group: "Now", instructions: ["Play the clip"] },
    { code: "KIT", project: "drums", title: "Check the drum kit names", kind: "you", group: "Later", instructions: ["Read the names"] }
  ] });
  const board = JSON.stringify(h.api.board().steps);
  const focus = await render(h, <Focus step={null} />);
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />);
  const shared = await focus.source.workPriority!();
  expect(shared?.statuses?.find((s) => s.project === "midi")?.cause).toBe("stale");
  // Zen reads ranked[0] from this same response, so it never recommends the stale project; the healthy one stays.
  expect(shared?.ranked.map(({ title }) => title)).toEqual(["Check the drum kit names"]);
  expect(primary(focus.panel()!).map((b) => b.textContent)).toEqual(["Check the drum kit names"]);
  expect(focus.panel()!.textContent).not.toContain("Check playback on the phone");
  for (const view of [project]) {
    const panel = view.panel()!;
    expect(panel.dataset.cause).toBe("stale");
    expect(primary(panel).map((b) => b.textContent)).toEqual(["Check again"]);
    expect(panel.textContent).not.toContain("Check playback on the phone");
  }
  expect(JSON.stringify(h.api.board().steps)).toBe(board);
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
    expect(first(panel)).toEqual(["Check playback on the phone"]);
    const facts = Object.fromEntries([...panel.querySelectorAll(".shared-top dl > div")].map((row) => [row.querySelector("dt")!.textContent, row.querySelector("dd")!.textContent]));
    expect(facts).toEqual({ Wait: "No record of when it became ready", Effort: "About 15 minutes, by its instructions", Consequence: "Consequence in 7 hours" });
    expect(panel.querySelector(".shared-why summary")?.textContent).toBe(view === focus ? "Why first?" : "Why this, and what comes next");
    expect(panel.querySelector(".shared-why")?.textContent).toContain(view === focus
      ? "Consequence dates put “Check playback on the phone” ahead (2026-12-20 01:00:00 UTC), with “Choose the store wording” next (2026-12-22 18:00:00 UTC)."
      : "It comes before “Choose the store wording” because its consequence is due sooner than “Choose the store wording”'s.");
    expect([...panel.querySelectorAll("[aria-label='Next steps'] li")].map((li) => li.textContent)).toHaveLength(3);
  }
  expect(project.panel()!.dataset.workRevision).toBe(focus.panel()!.dataset.workRevision);
});

it("why first falls back plainly when nothing else is ready", () => {
  const work = { id: "x", project: "p", title: "X", target: { kind: "step" as const, id: "X" }, explanation: "", impact: 0, consequenceAt: null, actionableAt: null, effortMinutes: null, effort: null, waitsOn: [], changes: null };
  expect(whyFirst(work, undefined).at(-1)).toBe("Nothing else is ready to compare it with.");
  // An empty explanation (nothing on record about what waits) is left out, never shown as a blank line.
  expect(whyFirst(work, undefined)).toHaveLength(2);
  // With nothing to go on, the Effort line is left out rather than saying unknown.
  expect(effortWords(work)).toBeNull();
  expect(effortWords({ ...work, effortMinutes: 0, effort: { minutes: 0, from: "yes-no" } })).toBe("Under a minute");
  expect(effortWords({ ...work, effortMinutes: 0 })).toBe("Under a minute");
  expect(whyFirst(work, { ...work, id: "y", title: "Y", impact: 0 }).at(-1)).toMatch(/ties with “Y”/);
  expect(whyFirst({ ...work, impact: 2 }, { ...work, id: "y", title: "Y" }).at(-1)).toBe("It comes before “Y” because it unblocks more work than “Y”.");
});

const question = (h: ReturnType<typeof host>, title: string) => h.api.store.updateCards((file) => raiseCard(file, {
  kind: "needs-you", project: "midi", taskId: null, questionKey: title, title, body: "Review the change.",
  options: [{ id: "yes", label: "Keep it", consequence: "Keep the current design" }, { id: "no", label: "Change it", consequence: "Revise the design" }]
}, AT).card);
const count = (el: HTMLElement, text: string) => (el.textContent ?? "").split(text).length - 1;

it("an older host's order without statuses keeps the base recommendation on Focus and Project, with no shared panel", async () => {
  const h = host();
  h.plan();
  const card = question(h, "Review the listing");
  // A healthy legacy answer: the ranked order alone, as hosts before REQ-07 send it.
  const legacy = (source: OperatorSource) => {
    const read = source.workPriority!.bind(source);
    source.workPriority = async () => {
      const full = await read();
      if (!full) return full;
      const { statuses: _s, observedAt: _o, uncertain: _u, ...order } = full;
      return order;
    };
  };
  const focus = await render(h, <Focus step={null} />, legacy);
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />, legacy);
  for (const view of [focus, project]) {
    expect(view.el.querySelector(".shared-next")).toBeNull();
    expect(view.el.textContent).not.toMatch(/No milestone in motion|Nothing is running|Why nothing is next/);
    expect([...view.el.querySelectorAll("a")].some((a) => a.textContent === card.title)).toBe(true);
    expect(view.el.textContent).not.toContain(PRIORITY_STALE);
  }
  const panel = focus.panel()!;
  expect(panel.querySelector("a")?.textContent).toBe(card.title);
  expect(panel.textContent).toContain("This host doesn't report project status");
  // The compass's own heading comes back for an older host.
  expect(project.el.querySelector(".compass-heading")?.textContent).toContain("Release 1.1");
});

it("a Project page with nothing of its own ready still says what Focus says around it", async () => {
  const h = host();
  const elsewhere = { id: "x", project: "other", title: "Choose the new name", target: { kind: "step" as const, id: "OT-1" }, explanation: "", impact: 3, consequenceAt: null, actionableAt: null, effortMinutes: null, effort: null, waitsOn: [], changes: null };
  let fail = false;
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />, (source) => {
    const read = source.workPriority!.bind(source);
    source.workPriority = async () => {
      if (fail) throw new Error("Host unreachable");
      const full = await read();
      return full && { ...full, ranked: [elsewhere], rotationAvailable: false };
    };
  });
  expect(project.panel()!.querySelector(".shared-title")).toBeNull();
  expect(project.panel()!.textContent).toContain("Project rotation is unavailable.");
  expect(project.panel()!.textContent).toContain("Choose the new name");
  // A stale read keeps the notice, and offers nothing it can't vouch for.
  fail = true;
  await project.click([...project.el.querySelectorAll("button")].find((b) => b.textContent === "Refresh test client")!);
  expect(project.panel()!.textContent).toContain("Project rotation is unavailable.");
  expect(project.panel()!.textContent).not.toContain("Choose the new name");
});

it("a retained stale order shows one notice, clears its suggestions and recovers on a fresh read", async () => {
  const h = host();
  h.plan();
  const card = question(h, "Review the listing");
  let fail = false;
  const failing = (source: OperatorSource) => {
    const read = source.workPriority!.bind(source);
    source.workPriority = () => fail ? Promise.reject(new Error("Host unreachable")) : read();
  };
  const focus = await render(h, <Focus step={null} />, failing);
  const project = await render(h, <Project slug="midi" tab="map" sheet={null} />, failing);
  for (const view of [focus, project]) expect(first(view.panel()!)).toEqual([card.title]);
  fail = true;
  for (const view of [focus, project]) await view.click([...view.el.querySelectorAll("button")].find((b) => b.textContent === "Refresh test client")!);
  const before = JSON.stringify([h.api.getProject("midi"), h.api.listCards()]);

  // Focus: one stale notice, no stage pick or card answers, and the open request only as an unverified browse row.
  expect(count(focus.el, "Couldn't refresh")).toBe(1);
  expect(focus.el.textContent).not.toContain(PRIORITY_STALE);
  expect(focus.el.textContent).not.toMatch(/Keep it|Change it/);
  expect(focus.el.querySelector("#waiting-title")?.textContent).toBe("Open requests, not rechecked");
  const row = focus.el.querySelector<HTMLAnchorElement>(`a[aria-label^="Open: ${card.title}"]`);
  expect(row?.getAttribute("href")).toBe(`#/focus/card/${card.id}`);
  expect(primary(focus.panel()!).map((b) => b.textContent)).toEqual(["Check again"]);
  // Project: the same notice and no answer moves from the compass.
  expect(primary(project.panel()!).map((b) => b.textContent)).toEqual(["Check again"]);
  expect(project.el.querySelector(".compass-moves")?.textContent ?? "").not.toMatch(/Keep it|Change it/);
  expect(JSON.stringify([h.api.getProject("midi"), h.api.listCards()])).toBe(before);

  // A card chosen explicitly still opens on the stage through its normal route, with the one stale notice above it.
  fail = false;
  const chosen = await render(h, <Focus step={null} focus={{ kind: "card", id: card.id }} />, failing);
  fail = true;
  await chosen.click([...chosen.el.querySelectorAll("button")].find((b) => b.textContent === "Refresh test client")!);
  expect(chosen.el.textContent).toContain("Keep it");
  expect(count(chosen.el, PRIORITY_STALE)).toBe(1);
  expect(chosen.el.querySelector(".shared-next")).toBeNull();

  fail = false;
  for (const view of [focus, project]) await view.click(primary(view.panel()!)[0]);
  for (const view of [focus, project]) expect(first(view.panel()!)).toEqual([card.title]);
  expect(focus.el.querySelector("#waiting-title")?.textContent).toBe("Needs you");
  expect(count(focus.el, "Couldn't refresh")).toBe(0);
});

it("wait and consequence words stay truthful for unreadable or future times", () => {
  const work = { id: "x", project: "p", title: "X", target: { kind: "step" as const, id: "X" }, explanation: "", impact: 0, consequenceAt: "not a time", actionableAt: "2026-12-19T19:00:00.000Z", effortMinutes: null, effort: null, waitsOn: [], changes: null };
  expect(waitWords(work, +AT)).toBe("No record of when it became ready");
  expect(waitWords({ ...work, actionableAt: "garbage" }, +AT)).toBe("No record of when it became ready");
  expect(waitWords({ ...work, actionableAt: "2026-12-19T17:00:00.000Z" }, +AT)).toBe("Ready for 1 hour");
  expect(consequenceWords(work, +AT)).toBe("No deadline recorded");
});

it("a Project page's one-line reason leaves out what has its own line", () => {
  expect(plainReason("“Run the release test” waits on it, consequence due 2026-12-19 UTC, ready since 2026-12-18 UTC, about 10 min, by its instructions.")).toBe("“Run the release test” waits on it.");
  expect(plainReason("About 5 min, by its instructions.")).toBe("");
  expect(plainReason("“Run the release test” waits on it, under a minute.")).toBe("“Run the release test” waits on it.");
  expect(plainReason("You asked for this one")).toBe("You asked for this one.");
});
