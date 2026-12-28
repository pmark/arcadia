/**
 * Stop and resume (F07) over the whole app in jsdom. The operator protects a
 * step, works on it, and the app is closed abruptly: no End focus, no handoff,
 * nothing written at exit. The next morning the app opens on the step's exact
 * next action and what changed since, with the changes touching this step
 * marked, without opening the chat. With the records unreachable it still
 * opens on the record as kept on this device.
 */
import "./dom.ts";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationMessage, DecisionCard, LoopProject, OperatorSource, TaskAttempt } from "../contract/operator.ts";
import type { DraftItem } from "../contract/drafts.ts";
import { PR_FLOW_OFF } from "../contract/prFlow.ts";

vi.mock("../client/prFlow.ts", async (real) => ({ ...(await real<object>()), usePrFlow: () => ({ view: PR_FLOW_OFF, read: "ready", act: vi.fn() }) }));
vi.mock("../client/catchUp.ts", async (real) => ({ ...(await real<object>()), hostVoice: vi.fn(), unlockedPlayer: vi.fn() }));

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { protectFocus } = await import("../client/protectedFocus.ts");
const { whenWords } = await import("../views/protectedFocus.ts");
/** Times as the view words them, in whatever zone the test runs in. */
const at = (iso: string) => whenWords(new Date(iso).toISOString());

const TASK = "task_a1b2c3d4";
const PR = "https://github.com/example/numbertrek-site/pull/21";
const NEXT = "Next: check the refund wording against the store's rules, then mark PR #21 ready";

/** The host's records, changed between the two days as a real host's would be. */
interface World {
  attempts: TaskAttempt[];
  status: LoopProject["tasks"][number]["status"];
  messages: ConversationMessage[];
  drafts: DraftItem[];
  cards: DecisionCard[];
  down: boolean;
}
let world: World;

const say = (id: string, at: string, from: ConversationMessage["from"], text: string, key: string, title: string): ConversationMessage =>
  ({ id, project: "numbertrek", at, from, parts: [{ kind: "text", text }], thread: { key, title } });
const idea = (id: string, text: string, ref: string | undefined, createdRevision: number): DraftItem =>
  ({ id, kind: "idea", text, ...(ref ? { ref } : {}), by: { surface: "operator" }, createdRevision, revision: createdRevision, fieldRevisions: {}, lastBy: { surface: "operator" } });

function source(): OperatorSource {
  const fixtures = createFixtureSource({ latencyMs: 0 });
  const down = <T,>(read: () => Promise<T>) => () => (world.down ? Promise.reject(new Error("host unreachable")) : read());
  return {
    ...fixtures,
    board: down(() => fixtures.board()),
    cards: down(async () => world.cards),
    conversation: (slug, o) => (world.down ? Promise.reject(new Error("host unreachable")) : slug === "numbertrek" ? Promise.resolve(world.messages) : fixtures.conversation(slug, o)),
    project: async (slug) => {
      if (world.down) throw new Error("host unreachable");
      const project = await fixtures.project(slug);
      if (slug !== "numbertrek") return project;
      const plan = { id: "launch", moduleId: null, title: "Open Number Trek to paying families", outcome: "Families can pay and play on launch day.", status: "approved", proposalId: null, priority: 1, approvedAt: null } as LoopProject["plans"][number];
      const task = { id: TASK, planId: "launch", title: "Add Terms and Refund pages", acceptance: ["Both pages are linked in the footer"], persona: "ellis", status: world.status, dependsOn: [], order: 0, attempts: world.attempts, openCardId: null, boardCode: "NT-2", pendingMerges: [PR] } as LoopProject["tasks"][number];
      return { ...project, plans: [...project.plans, plan], tasks: [...project.tasks.filter((t) => t.boardCode !== "NT-2"), task] };
    }
  };
}

let root: Root | null = null;
async function open() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<SourceProvider source={source()}><App labs={false} /></SourceProvider>));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
}
/** Closed with no warning: the page goes away, nothing runs at exit. */
async function closeAbruptly() {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
}

beforeEach(() => {
  history.replaceState(null, "", "#/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.stubGlobal("fetch", async (url: string) => {
    if (!String(url).includes("/drafts?")) return new Response("{}", { status: 404 });
    if (world.down) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ kind: "draft-context", project: "numbertrek", revision: world.drafts.length, design: { id: "d", title: "", items: world.drafts, removedCount: 0 }, plan: null }), { status: 200 });
  });
  world = {
    status: "needs-you",
    attempts: [
      { id: "att1", persona: "ellis", startedAt: "2026-12-27T13:00:00Z", endedAt: "2026-12-27T14:00:00Z", outcome: "failed", cause: "code", summary: "Linking the pages from the unlock screen didn't help: the store needs them in the footer.", links: [] },
      { id: "att2", persona: "ellis", startedAt: "2026-12-27T15:00:00Z", endedAt: "2026-12-27T16:00:00Z", outcome: "needs-you", summary: "Both pages are in the footer; PR #21 is a draft.", links: [PR],
        report: { checks: [{ criterion: "Both pages are linked in the footer", met: "yes", evidence: "footer links checked in the preview" }], concerns: ["The refund wording may not match the store's rules."] } }
    ],
    messages: [say("m1", "2026-12-27T16:10:00Z", { kind: "operator" }, "A missing route is ruled out, both pages load. Does the store want 14 days?", "step:NT-2", "Add Terms and Refund pages")],
    drafts: [idea("itm_1", NEXT, TASK, 1), idea("itm_2", "Idea: a holiday puzzle pack.", undefined, 2)],
    cards: [],
    down: false
  };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
});

/** Day one: protect the step and work on it until the app is closed abruptly at 16:52. */
async function dayOne() {
  vi.setSystemTime(new Date("2026-12-27T16:30:00-08:00"));
  protectFocus({ kind: "step", id: "NT-2", project: "numbertrek", title: "Add Terms and Refund pages" });
  await open();
  const text = document.body.textContent;
  // The working record, from the step, its thread, the worker reports and the kept idea beside it.
  expect(text).toContain("check the refund wording against the store's rules, then mark PR #21 ready · Recorded, from your own words, kept beside the step");
  const record = document.querySelector("[aria-label='Working record'] dl")!.textContent;
  for (const words of [
    "Open Number Trek to paying families: Families can pay and play on launch day.",
    "Both pages are linked in the footer: met yes. footer links checked in the preview",
    "Attempt 1 didn't work (where the problem lives: code): Linking the pages from the unlock screen didn't help",
    "A missing route is ruled out, both pages load. · Arcadia’s guess, from You in the thread; said, not checked",
    "The refund wording may not match the store's rules. · Recorded",
    "Open questionThe refund wording may not match the store's rules. · Recorded, from Ellis's doubt in the reportDoes the store want 14 days? · Arcadia’s guess, from your last question in the thread; no reply is recorded",
    "PR #21 · draft · checks pending · Recorded",
    // What the records don't hold is said to be unknown.
    "Going on without youUnknown: nothing in the step, its thread, worker reports or kept ideas records this."
  ]) expect(record).toContain(words);
  expect(record).not.toContain("holiday puzzle");
  // Kept as it goes, on screen until the abrupt close.
  await act(async () => { await vi.advanceTimersByTimeAsync(22 * 60_000); });
  const kept = JSON.parse(localStorage.getItem("arcadia.focus.record")!);
  expect(kept.at).toBe(new Date("2026-12-27T16:52:00-08:00").toISOString());
  await closeAbruptly();
}

describe("stopping abruptly and coming back the next day", () => {
  it("opens on the exact next action and what changed since, marking what touches the step, without opening the chat", async () => {
    await dayOne();

    // Overnight the host's records move on.
    world.status = "running";
    world.attempts = [...world.attempts, { id: "att3", persona: "ellis", startedAt: "2026-12-27T20:00:00-08:00", endedAt: "2026-12-27T21:00:00-08:00", outcome: "done", summary: "The refund wording now says 14 days.", links: [PR] }];
    world.messages = [...world.messages,
      say("m2", "2026-12-27T21:05:00-08:00", { kind: "persona", persona: "ellis" }, "PR #21 is ready for you to read.", "step:NT-2", "Add Terms and Refund pages"),
      say("m3", "2026-12-27T22:00:00-08:00", { kind: "persona", persona: "rowan" }, "The puzzle generator tests are green.", "topic:general", "General")];
    world.drafts = [...world.drafts, idea("itm_3", "Idea: say the refund days on the unlock page.", undefined, 3)];

    vi.setSystemTime(new Date("2026-12-28T09:00:00-08:00"));
    await open();
    const pickUp = document.querySelector("[aria-labelledby='pick-up-title']")!;
    expect(document.activeElement?.textContent).toBe("Pick up here");
    expect(pickUp.textContent).toContain(`You were last here ${at("2026-12-27T16:52:00-08:00")}`);
    expect(pickUp.textContent).toContain("check the refund wording against the store's rules, then mark PR #21 ready");
    // Pick up here comes before the step's own heading.
    expect(pickUp.compareDocumentPosition(document.querySelector("h1")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const changes = [...pickUp.querySelectorAll("[aria-label='What changed since'] li")].map((li) => [li.textContent, li.hasAttribute("data-touches")]);
    expect(changes).toEqual([
      [`Touches this step · ${at("2026-12-27T21:00:00-08:00")} · Ellis finished “Add Terms and Refund pages”: The refund wording now says 14 days.`, true],
      [`Touches this step · ${at("2026-12-27T21:05:00-08:00")} · Ellis in “Add Terms and Refund pages”: PR #21 is ready for you to read.`, true],
      [`${at("2026-12-27T22:00:00-08:00")} · Rowan in “General”: The puzzle generator tests are green.`, false],
      ["Kept an idea: Idea: say the refund days on the unlock page.", false]
    ]);
    expect(pickUp.textContent).toContain("What changed since · 4, 2 touching this step");
    // The chat stays closed: no room, thread or composer is drawn.
    for (const selector of [".thread-view", "[data-composer]", ".room", ".conversation"]) expect(document.querySelector(selector), selector).toBeNull();
    const results = await (vi.useRealTimers(), axe.run(document.querySelector(".protected-focus")!, { rules: { "color-contrast": { enabled: false } } }));
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it("still opens on the next action as kept on this device when the records can't be read", async () => {
    await dayOne();
    world.down = true;
    vi.setSystemTime(new Date("2026-12-28T09:00:00-08:00"));
    await open();
    const pickUp = document.querySelector("[aria-labelledby='pick-up-title']")!;
    expect(document.activeElement?.textContent).toBe("Pick up here");
    expect(pickUp.textContent).toContain("check the refund wording against the store's rules, then mark PR #21 ready");
    expect(pickUp.textContent).toContain(`this is the record as kept on this device at ${at("2026-12-27T16:52:00-08:00")}`);
    expect(pickUp.textContent).toContain("The project's conversation couldn't be read, so what was said since is unknown.");
  });

  it("a reload or close before Back on it keeps the return; Back on it keeps the record again", async () => {
    await dayOne();
    world.drafts = [...world.drafts, idea("itm_3", "Idea: say the refund days on the unlock page.", undefined, 3)];
    vi.setSystemTime(new Date("2026-12-28T09:00:00-08:00"));
    await open();
    expect(document.querySelector("[aria-labelledby='pick-up-title']")).not.toBeNull();
    // On the Pick up here screen for a few minutes, then closed without Back on it.
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    expect(JSON.parse(localStorage.getItem("arcadia.focus.record")!).at).toBe(new Date("2026-12-27T16:52:00-08:00").toISOString());
    await closeAbruptly();

    await open();
    const pickUp = document.querySelector("[aria-labelledby='pick-up-title']")!;
    expect(pickUp.textContent).toContain(`You were last here ${at("2026-12-27T16:52:00-08:00")}`);
    expect(pickUp.textContent).toContain("Kept an idea: Idea: say the refund days on the unlock page.");

    await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Back on it")!.click(); });
    expect(document.querySelector("[aria-labelledby='pick-up-title']")).toBeNull();
    expect(JSON.parse(localStorage.getItem("arcadia.focus.record")!).at).toBe(new Date(Date.now()).toISOString());
    await closeAbruptly();
    await open();
    expect(document.querySelector("[aria-labelledby='pick-up-title']")).toBeNull();
  });

  it("reopening soon after is not a return, and ending the focus lets the record go", async () => {
    await dayOne();
    vi.setSystemTime(new Date("2026-12-27T16:55:00-08:00"));
    await open();
    expect(document.querySelector("[aria-labelledby='pick-up-title']")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Add Terms and Refund pages");
    await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === "End focus")!.click(); });
    expect(localStorage.getItem("arcadia.focus.record")).toBeNull();
  });
});
