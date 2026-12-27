/**
 * Catch me up and Activity say in one line what Arcadia finished without the
 * operator since their last visit, with the list one tap away. The count
 * comes from the triage record (the host's triage view); when that record
 * couldn't be read the line says so, never zero.
 */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { OperatorSource, TriageView } from "../contract/operator.ts";
import { handledLine, handledOf } from "../design/handled.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  window.location.hash = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const LAST_VISIT = "2026-12-24T15:00:00.000Z";

function view(handled: TriageView["handled"]): TriageView {
  return {
    observedAt: "2026-12-24T18:00:00.000Z", unread: false, readable: [], whole: true, items: [], forOperator: [],
    counts: { handle: 0, watch: 0, "tell-now": 0, "tell-brief": 0, "let-go": 0, unread: 0 }, revision: "r", handled
  };
}
const entry = (key: string, title: string, endedAt: string) => ({
  key, projects: ["midi"], title, firstSeenAt: LAST_VISIT, verdict: "handle" as const, level: 4 as const, why: "", changedAt: endedAt,
  earlier: [], reachedOperator: false, endedAt, ending: "arcadia" as const
});
const three = view({
  since: LAST_VISIT, count: 3,
  entries: [entry("task:midi:task_a", "Fix the port list", "2026-12-24T17:30:00.000Z"), entry("step:midi:MIDI-2", "Tidy the readme", "2026-12-24T16:00:00.000Z")]
});

async function draw(hash: string, triage: OperatorSource["triage"]) {
  localStorage.setItem("arcadia.zen.seen", LAST_VISIT);
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  const source = { ...createFixtureSource(), triage };
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(<SourceProvider source={source} pollMs={0}><App /></SourceProvider>);
  });
  for (let i = 0; i < 6; i++) await tick();
}

const line = () => document.querySelector(".handled-line");

describe("what Arcadia finished by itself", () => {
  for (const [where, hash] of [["Activity", "#/activity"], ["Catch me up on the calm home", "#/zen"]] as const) {
    it(`${where}: one line from the record since the last visit, the list one tap away`, async () => {
      const triage = vi.fn(() => Promise.resolve(three));
      await draw(hash, triage);
      // Asked since the operator's last visit.
      expect(triage).toHaveBeenCalledWith(LAST_VISIT);
      const shown = line()!;
      expect(shown.tagName).toBe("DETAILS");
      const summary = shown.querySelector("summary")!;
      expect(summary.textContent).toMatch(/^Since .+, Arcadia finished 3 things without you\.$/);
      expect((shown as HTMLDetailsElement).open).toBe(false);
      // One tap opens the list: every listed entry, a task linked to its sheet, and what the list doesn't carry.
      act(() => summary.click());
      expect((shown as HTMLDetailsElement).open).toBe(true);
      const rows = [...shown.querySelectorAll("li")].map((li) => li.textContent);
      expect(rows[0]).toContain("Fix the port list");
      expect(rows[1]).toContain("Tidy the readme");
      expect(rows[2]).toBe("and 1 more");
      expect(shown.querySelector("a")?.getAttribute("href")).toBe("#/p/midi/task/task_a");
    });

    it(`${where}: an unreadable record says so, not zero`, async () => {
      await draw(hash, () => Promise.resolve(view(null)));
      expect(line()?.textContent).toBe("Arcadia couldn't read its record of what it finished without you, so it can't say how many.");
      expect(document.body.textContent).not.toMatch(/finished nothing|finished 0/);
    });

    it(`${where}: a failed read says so too, and triage off says nothing`, async () => {
      await draw(hash, () => Promise.reject(new Error("offline")));
      expect(line()?.textContent).toMatch(/^Arcadia couldn't read its record/);
      act(() => root?.unmount());
      await draw(hash, () => Promise.resolve(null));
      expect(line()).toBeNull();
    });
  }

  it("says zero only when the record was read and holds nothing since", async () => {
    await draw("#/activity", () => Promise.resolve(view({ since: LAST_VISIT, count: 0, entries: [] })));
    expect(line()?.tagName).toBe("P");
    expect(line()?.textContent).toMatch(/^Since .+, Arcadia finished nothing without you\.$/);
  });

  it("Catch me up reads the same line aloud with what finished", async () => {
    await draw("#/zen", () => Promise.resolve(three));
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Catch me up" && b.classList.contains("zen-tell"))!;
    act(() => button.click());
    const said = [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent).join(" ");
    expect(said).toContain("Arcadia finished 3 things without you.");
  });

  it("the words: one thing, many, unread and nothing to say", () => {
    const now = new Date("2026-12-24T18:00:00.000Z");
    expect(handledLine(handledOf(view({ since: LAST_VISIT, count: 1, entries: [] })), now)).toMatch(/finished 1 thing without you\.$/);
    expect(handledLine(handledOf(undefined, true), now)).toMatch(/couldn't read/);
    expect(handledLine(handledOf(undefined, false), now)).toBeNull();
    expect(handledLine(handledOf(null), now)).toBeNull();
  });
});
