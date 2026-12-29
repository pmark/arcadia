/**
 * The protected focus (F01) over the whole app in jsdom: started from the
 * calm screen's item in front and from the Focus Board, it is the only thing
 * drawn; it shows the step, its plan's outcome and why the rest can wait from
 * the records; reloading keeps it and only "End focus" ends it.
 */
import "./dom.ts";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCard, LoopProject, OperatorSource } from "../contract/operator.ts";
import type { HostWorkPriority } from "../../../../src/loop/workStatus.ts";
import { PR_FLOW_OFF } from "../contract/prFlow.ts";
import { adoptOneScreenLink } from "../client/oneScreen.ts";

vi.mock("../client/prFlow.ts", async (real) => ({ ...(await real<object>()), usePrFlow: () => ({ view: PR_FLOW_OFF, read: "ready", act: vi.fn() }) }));
vi.mock("../client/catchUp.ts", async (real) => ({ ...(await real<object>()), hostVoice: vi.fn(), unlockedPlayer: vi.fn() }));

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");

const DUE = "2026-12-29T18:00:00.000Z";
const CHANGED = "2026-12-27T17:00:00.000Z";
const card: DecisionCard = {
  id: "card-due", project: "ppn", taskId: null, kind: "needs-you", questionKey: "q:due", title: "Which confirmation email should new clients get?", body: "",
  links: [], options: [{ id: "a", label: "Short", consequence: "" }], recommended: null, createdAt: "2026-12-20T00:00:00Z", batchId: null, answer: null, selectionRevision: "1"
};
const priority = {
  revision: "r", rotationAvailable: false,
  ranked: [
    { target: { kind: "step", id: "NT-2" }, title: "Add Terms and Refund pages", project: "numbertrek", consequenceAt: null },
    { target: { kind: "card", id: "card-due" }, title: "Which confirmation email should new clients get?", project: "ppn", consequenceAt: DUE }
  ],
  statuses: [
    { project: "ppn", title: "Private Practice Now", focus: {
      state: "verified", hasSteps: true, commitment: { title: "Check the confirmation email", owner: "operator", checkpoint: "Waiting for your decision", blocked: true },
      lastChange: { description: "Confirmation email updated", at: CHANGED }
    } },
    { project: "midi", title: "MIDI Opener", focus: { state: "stale", hasSteps: false, commitment: null, lastChange: null } },
    { project: "arcadia", title: "Arcadia", focus: { state: "verified", hasSteps: false, commitment: null, lastChange: null } },
    { project: "loop-only", title: "Loop only", focus: {
      state: "verified", hasSteps: true, commitment: { title: "Test the build", owner: "ellis", checkpoint: "Next in this project's start queue", blocked: false }, lastChange: null
    } }
  ]
} as unknown as HostWorkPriority;

let root: Root | null = null;
async function draw(overrides: Partial<OperatorSource> = {}) {
  const fixtures = createFixtureSource({ latencyMs: 0 });
  const source: OperatorSource = {
    ...fixtures,
    cards: async () => [card],
    workPriority: async () => priority,
    // NT-2's task sits in a plan of its own, so the protected view can name that plan's outcome.
    project: async (slug) => {
      const project = await fixtures.project(slug);
      if (slug !== "numbertrek") return project;
      const plan = { id: "launch", moduleId: null, title: "Open Number Trek to paying families", outcome: "Families can pay and play on launch day.", status: "approved", proposalId: null, priority: 1, approvedAt: null } as LoopProject["plans"][number];
      const task = { id: "launch-t1", planId: "launch", title: "Add Terms and Refund pages", acceptance: [], persona: "ellis", status: "ready", dependsOn: [], order: 0, attempts: [], openCardId: null, boardCode: "NT-2" } as LoopProject["tasks"][number];
      return { ...project, plans: [...project.plans, plan], tasks: [...project.tasks, task] };
    },
    ...overrides
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<SourceProvider source={source}><App labs={false} /></SourceProvider>));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
}
async function reload() {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await draw();
}
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.textContent?.trim() === words);
const press = (words: string) => act(async () => { button(words)!.click(); await vi.advanceTimersByTimeAsync(50); });

/** Nothing of the app around the protected view: no header, badge, merge button, companion, catch-up, sky or notice. */
function onlyTheFocus() {
  expect(document.querySelector(".protected-focus")).not.toBeNull();
  for (const selector of [".chrome", ".places", ".nav-badge", ".corner", ".merge-dock", ".one", ".focus", "canvas", "[aria-live]", "[role='status']", "[role='alert']"]) {
    expect(document.querySelector(selector), selector).toBeNull();
  }
  expect(document.body.textContent).not.toMatch(/Merge|Catch me up/);
}

beforeEach(() => {
  history.replaceState(null, "", "#/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
});

describe("protecting a focus", () => {
  it("keeps the room display passive when the host is protecting focus", async () => {
    history.replaceState(null, "", "#/display");
    const period = { kind: "step" as const, id: "NT-2", project: "numbertrek", title: "Protected step", since: CHANGED, returnAt: DUE };
    await draw({ protectedFocus: async () => ({ period, alert: null }) });
    expect(document.querySelector(".protected-focus")).not.toBeNull();
    expect(document.querySelector(".protected-focus button, .protected-focus a, canvas")).toBeNull();
    expect(document.body.textContent).not.toMatch(/NumberTrek|Protected step|Terms and Refund/);
  });

  it("keeps routine work out of the live view, shows a host-authorized interruption and opens the return summary", async () => {
    const period = { kind: "step" as const, id: "NT-2", project: "numbertrek", title: "Protected step", since: CHANGED, returnAt: DUE };
    const alert = { cardId: card.id, title: card.title, why: "Its cost of waiting lands before your planned return.",
      dueAt: "2026-12-29T17:30:00.000Z", waitingCost: "Confirmation emails miss the launch." };
    const endFocus = vi.fn(async () => ({
      held: [{ id: "routine", title: "Routine update", project: "arcadia" }, { id: "blocker", title: "Blocker that can wait", project: "ppn" }],
      unanswered: [alert],
      gaps: [{ from: CHANGED, to: DUE }]
    })).mockRejectedValueOnce(new TypeError("Connection interrupted"));
    const outage = { cardId: "outage", title: "Example website is having a problem", why: "Customers are being harmed now.", dueAt: null, waitingCost: "HTTP 503." };
    await draw({ protectedFocus: async () => ({ period, alert, more: [outage] }), endFocus });
    expect(document.querySelector(".protected-focus")).not.toBeNull();
    expect(document.querySelectorAll("[role='alert']")).toHaveLength(2);
    expect(document.querySelectorAll("[role='alert']")[1].textContent).toMatch(/Needs you now.*Example website is having a problem.*HTTP 503/);
    expect(document.querySelector(".chrome")).toBeNull();
    expect(document.querySelector("[role='alert']")?.textContent).toContain("Confirmation emails miss the launch.");
    expect(document.querySelector("[role='alert'] time")?.getAttribute("datetime")).toBe(alert.dueAt);
    expect(document.body.textContent).not.toMatch(/Routine update|Blocker that can wait|Private Practice Now/);
    // Why the rest can wait, from the host's own firewall, before Check status.
    expect(document.querySelector("[aria-label='Why this one']")?.textContent)
      .toMatch(/Why the rest can wait.*1 decision is open; only what's shown above can't wait; the rest is held\./);
    expect(endFocus).not.toHaveBeenCalled();
    await press("Review decision");
    expect(document.body.textContent).toContain("Short");
    await press("End focus");
    expect(endFocus).toHaveBeenCalledTimes(2);
    expect(endFocus).toHaveBeenCalledWith(CHANGED);
    expect(document.querySelector("h1")?.textContent).toBe("Back from focus");
    expect(document.body.textContent).toContain("2 held updates");
    expect(document.body.textContent).toContain("Routine update");
    expect(document.body.textContent).toContain("Blocker that can wait");
    expect(document.querySelector("[aria-label='Urgent, still open']")?.textContent).toContain(card.title);
    expect(document.querySelector("[aria-label='Unknown coverage'] time")?.getAttribute("datetime")).toBe(CHANGED);
  });

  it("keeps every alert in view when a refresh fails, and says it may have changed", async () => {
    const period = { kind: "step" as const, id: "NT-2", project: "numbertrek", title: "Protected step", since: CHANGED, returnAt: DUE };
    const outage = (cardId: string) => ({ cardId, title: `${cardId} is having a problem`, why: "Customers are being harmed now.", dueAt: null, waitingCost: "HTTP 503." });
    const protectedFocus = vi.fn(async () => ({ period, alert: outage("First"), more: [outage("Second")] }));
    await draw({ protectedFocus, endFocus: async () => { throw new Error("The host can't be reached."); } });
    expect(document.body.textContent).not.toContain("couldn't be refreshed");
    protectedFocus.mockRejectedValue(new Error("The host can't be reached."));
    await press("End focus");
    expect(document.body.textContent).toMatch(/couldn't be refreshed, so it may have changed.*First is having a problem.*Second is having a problem/);
  });

  it("says why the rest can wait for a host-kept focus before Check status, and shows a date-only decision as held with its date", async () => {
    const period = { kind: "step" as const, id: "NT-2", project: "numbertrek", title: "Protected step", since: CHANGED, returnAt: DUE };
    const HELD_AT = "2026-12-29T17:00:00.000Z";
    const held = [{ cardId: card.id, title: card.title, dueAt: HELD_AT }];
    const endFocus = vi.fn(async () => ({ held: [{ id: card.id, title: card.title, project: "ppn", dueAt: HELD_AT }], unanswered: [], gaps: [] }));
    await draw({ protectedFocus: async () => ({ period, alert: null, held }), endFocus });
    onlyTheFocus();
    const why = document.querySelector("[aria-label='Why this one']")!.textContent;
    expect(why).toMatch(/Why the rest can wait.*1 decision is open; 1 decision is dated before your return with no cost of waiting recorded, so it is held\./);
    // Project names and the decision itself stay behind Check status.
    for (const name of ["Private Practice Now", "MIDI Opener", "Loop only", card.title]) expect(document.body.textContent).not.toContain(name);
    await press("Check status");
    const rest = document.querySelector("[aria-label='Everything else']")!;
    expect(rest.textContent).toContain("Private Practice Now");
    const row = [...rest.querySelectorAll("li")].find((li) => li.textContent?.startsWith(card.title))!;
    expect(row.textContent).toMatch(/Held · dated .*, no cost of waiting recorded/);
    expect(row.querySelector("time")?.getAttribute("datetime")).toBe(HELD_AT);
    expect(document.querySelector("[role='alert']")).toBeNull();
    await press("End focus");
    const recapRow = [...document.querySelectorAll("li")].find((li) => li.textContent?.startsWith(card.title))!;
    expect(recapRow.textContent).toContain("held, dated");
    expect(recapRow.querySelector("time")?.getAttribute("datetime")).toBe(HELD_AT);
  });

  it("starts from the calm screen's item in front and shows only the step, its outcome and why the rest can wait", async () => {
    adoptOneScreenLink("?one=1");
    await draw();
    expect(document.querySelector(".one-front h1")?.textContent).toContain("Terms and Refund");
    await press("Protect this focus");
    onlyTheFocus();
    expect(document.querySelector("h1")?.textContent).toBe("Add Terms and Refund pages");
    const text = document.body.textContent;
    expect(text).toContain("Open Number Trek to paying families: Families can pay and play on launch day.");
    expect(text).toMatch(/other open steps wait, \d+ with a recorded return; 1 decision is open; the earliest recorded deadline is /);
    expect(text).not.toContain(card.title);
    // The rest only when asked: every other project, who has it and when it comes back, or that it isn't known.
    expect(text).not.toContain("Private Practice Now");
    await press("Check status");
    const rest = document.querySelector("[aria-label='Everything else']")!;
    const status = rest.querySelector("[aria-label='Other project commitments']")!;
    const rows = [...status.querySelectorAll("li")];
    expect(rows.map((row) => row.querySelector("strong")?.textContent)).toEqual(["Private Practice Now", "MIDI Opener", "Arcadia", "Loop only", "Rebuster"]);
    expect(rows[0].textContent).toMatch(/Blocked · Check the confirmation email · You · Last verified change: Confirmation email updated, .* · Waiting for your decision/);
    expect(rows[0].querySelector("time")?.dateTime).toBe(CHANGED);
    expect(rows[1].textContent).toContain("Stale evidence · Current commitment unknown · Owner unknown · Last verified change unknown · Next checkpoint unknown");
    expect(rows[2].textContent).toContain("No steps recorded");
    expect(rows[3].textContent).toContain("Next in this project's start queue");
    expect(rows[4].textContent).toContain("Current commitment unknown");
    expect(status.querySelector("a")).toBeNull();
    expect(rest.textContent).toMatch(/dated .*, no cost of waiting recorded/);
    expect(rest.textContent).not.toContain("Add Terms and Refund pages");
    const results = await (vi.useRealTimers(), axe.run(document.querySelector(".protected-focus")!, { rules: { "color-contrast": { enabled: false } } }));
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await act(async () => button("Hide status")!.click());
    expect(document.querySelector("[aria-label='Everything else']")).toBeNull();
  });

  it("starts from the Focus Board, says what the records don't hold, survives a reload and ends only when the operator ends it", async () => {
    history.replaceState(null, "", "#/focus/AR-1");
    await draw();
    await press("Protect this focus");
    onlyTheFocus();
    expect(document.querySelector("h1")?.textContent).toBe("Get the open PRs ready to merge");
    expect(document.body.textContent).toContain("No plan outcome is recorded for this step.");
    await reload();
    onlyTheFocus();
    expect(document.querySelector("h1")?.textContent).toBe("Get the open PRs ready to merge");
    // Going to another place doesn't end it either.
    await act(async () => {
      history.replaceState(null, "", "#/projects");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await vi.advanceTimersByTimeAsync(50);
    });
    onlyTheFocus();
    await press("End focus");
    expect(document.querySelector(".protected-focus")).toBeNull();
    expect(document.querySelector(".chrome")).not.toBeNull();
    await reload();
    expect(document.querySelector(".protected-focus")).toBeNull();
  });
});
