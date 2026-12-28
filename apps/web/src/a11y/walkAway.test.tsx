import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { createFixtureSource } from "../fixtures/source.ts";
import { WalkAway } from "../views/WalkAway.tsx";
import { EnoughToday } from "../views/EnoughToday.tsx";
import { WhatMatters } from "../views/WhatMatters.tsx";
import { RecoveryRelease } from "../views/RecoveryRelease.tsx";

const button = (host: HTMLElement, name: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === name);

describe("M2 walk-away rehearsal", () => {
  it("captures, refuses, exits, stays quiet but for the agreed exception, resumes and rechecks M1", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const board = await createFixtureSource().board();
    const step = board.steps.find((row) => row.code === "AR-1")!;
    const dialogPrototype = window.HTMLDialogElement.prototype;
    const original = ["showModal", "close"].map((name) => [name, Object.getOwnPropertyDescriptor(dialogPrototype, name)] as const);
    // jsdom has no modal top layer.
    dialogPrototype.showModal = function () { this.open = true; };
    dialogPrototype.close = function () { this.open = false; };
    let clock = 0;
    try {
      await act(async () => root.render(<WalkAway step={step} board={board} onClose={() => {}} now={() => clock} />));
      expect(host.querySelector("h2")?.textContent).toBe(step.title);
      expect(host.textContent).toContain("M1 proof rechecked · 1 replay alert, 0 missed urgent decisions");
      expect(host.textContent).toContain("Observed time to resume: unknown");
      expect(button(host, "Rehearse a shorter day")).toBeUndefined();

      await act(async () => button(host, "Say a passing idea")?.click());
      const idea = host.querySelector('[aria-label="Captured idea"]')!;
      expect(idea.querySelector("blockquote")?.textContent).toBe("Idea: the park switch could remember why it was parked.");
      expect(idea.textContent).toContain(`Destination · Arcadia back burner, beside “${step.title}”`);
      expect(idea.textContent).toContain("Comes back · When PR #12 merges");

      await act(async () => button(host, "Say an idea for another project")?.click());
      expect(host.querySelector('[role="status"]')?.textContent).toContain("Refused save · 16:41");
      expect(host.textContent).not.toContain("sliding-scale");

      await act(async () => button(host, "Close the session abruptly")?.click());
      expect(host.textContent).toContain("No handoff was written");

      await act(async () => button(host, "Go off duty for the evening")?.click());
      const alerts = host.querySelectorAll('[role="alert"]');
      expect(alerts).toHaveLength(1);
      expect(alerts[0].textContent).toContain("Exception · Customer-facing outage · 22:15");
      expect(host.textContent).toContain("Evening alerts: 1 · held for morning: 3");

      await act(async () => button(host, "Come back the next morning")?.click());
      const resume = host.querySelector('[aria-label="Resume the thread"]')!;
      for (const text of ["Hypothesis", "Ruled out", "A flaky check", "Evidence", "PR #12 · checks failing", "Exact next action", "Rebase PR #12 on main and rerun its checks.",
        "While you were away", "21:05 · Arcadia · PR #14 merged to main, so PR #12's base moved again · touches this thread", "22:15 · Private Practice Now",
        "M1 rechecked on return · 1 replay alert, 0 missed urgent decisions"]) {
        expect(resume.textContent).toContain(text);
      }
      expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
      clock = 12_400;
      await act(async () => button(host, "I’m back on the thread")?.click());
      expect(host.textContent).toContain("Observed time to resume: 12 s · successful returns: 1 of 1 · comparable baseline: unknown");
      expect(button(host, "Rehearse a shorter day")).toBeDefined();

      await act(async () => button(host, "Walk away again")?.click());
      for (const name of ["Say a passing idea", "Say an idea for another project", "Close the session abruptly", "Go off duty for the evening", "Come back the next morning"]) {
        await act(async () => button(host, name)?.click());
      }
      clock = 60_000;
      await act(async () => button(host, "I lost the thread")?.click());
      expect(host.textContent).toContain("successful returns: 1 of 2 · comparable baseline: unknown");
      expect(button(host, "Rehearse a shorter day")).toBeUndefined();
      expect(host.querySelector('a[href="#/vision/milestone/M2"]')).not.toBeNull();
      expect(host.querySelector('a[href="#/vision/milestone/M1"]')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      for (const [name, descriptor] of original) {
        if (descriptor) Object.defineProperty(dialogPrototype, name, descriptor);
        else Reflect.deleteProperty(dialogPrototype, name);
      }
    }
  });
});

describe("M5 recovery rehearsal", () => {
  it("requires M4 proof and hides the evidence again when any earlier check fails", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const passed = { m1: true, m2: true, m3: true, m4: true };
    const render = (proof: typeof passed) => act(async () => root.render(<RecoveryRelease checkEarlier={() => proof} onClose={() => {}} />));
    try {
      for (const id of ["m1", "m2", "m3", "m4"] as const) {
        await render(passed);
        expect(button(host, "Read the regression tests")).toBeDefined();
        await render({ ...passed, [id]: false });
        expect(host.textContent).toContain(`${id.toUpperCase()} recheck failed. The milestone stays open with Rowan.`);
        expect(host.textContent).toContain("M5 waits for the earlier proof.");
        expect(button(host, "Read the regression tests")).toBeUndefined();
      }
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe("M3 shorter-day rehearsal", () => {
  it("batches decisions at the break and goes quiet after a goal is met until the operator continues", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const click = async (label: string) => {
      const control = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim().startsWith(label));
      expect(control, label).toBeDefined();
      await act(async () => control?.click());
    };
    const decisions = () => host.querySelector('[aria-label="Decisions at this break"]');
    const outcomes = () => host.querySelector('[aria-label="Decision outcomes"]')?.textContent;
    const enough = () => {
      expect(Array.from(host.querySelectorAll('[role="status"]'), (node) => node.textContent)).toEqual(["Goal met. That’s enough for today."]);
      expect(decisions()).toBeNull();
      expect(Array.from(host.querySelectorAll("button"), (node) => node.textContent)).toEqual([
        "Rehearse another day", "Continue for today", "Return to Focus Board",
      ]);
      expect(host.textContent).toContain("Ellis is working on PR #12");
      expect(host.textContent).not.toMatch(/observed sample days|streak|Recommend.*Approve/);
    };
    try {
      await act(async () => root.render(<EnoughToday checkEarlier={() => ({ m1: true, m2: false })} onClose={() => {}} />));
      expect(host.textContent).toContain("M2 recheck failed");
      expect(host.textContent).not.toContain("Set this goal");
      await act(async () => root.render(<EnoughToday checkEarlier={() => ({ m1: true, m2: true })} onClose={() => {}} />));
      expect(button(host, "Continue for today")).toBeUndefined();
      await click("Set this goal and stop by 09:45");
      expect(decisions()).toBeNull();
      await click("Work until the next break (minute 25)");
      expect(decisions()?.querySelectorAll("h4")).toHaveLength(2);
      for (const detail of ["reviewer needs to know which build", "11:00 today", "14:00 today", "Release the slot", "A later review needs a new slot", "13:30"]) {
        expect(decisions()?.textContent).toContain(detail);
      }
      await click("Keep the slot");
      await click("Defer · Returns when the revised outline arrives");
      expect(decisions()?.querySelectorAll("button")).toHaveLength(0);
      await click("Return to the goal");
      await click("Mark goal met and stop");
      expect(outcomes()).toContain("Keep the slot. The reviewer prepares the current build.");
      expect(outcomes()).toContain("Deferred. Returns when the revised outline arrives");
      enough();

      await click("Rehearse another day");
      await click("Set this goal and stop by 09:05");
      await click("Work until the next break (minute 3)");
      await click("Return to the goal");
      await click("Mark goal met and stop");
      expect(outcomes()?.match(/Unanswered\. Returns /g)).toHaveLength(2);
      expect(host.querySelectorAll('[aria-label="What carries forward"] li')).toHaveLength(3);
      expect(host.textContent).toContain("At the next desktop work block");
      enough();
      expect(host.textContent).toContain("M1 rechecked");
      expect(host.textContent).toContain("M2 rechecked");
      await click("Continue for today");
      expect(host.querySelector("h2")?.textContent).toBe("I am working on what matters");
      expect(host.textContent).toContain("M1 rechecked. M2 rechecked. M3 rechecked · a chosen stop met the goal.");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe("M4 what-matters rehearsal", () => {
  it("explains, re-explains on a changed assumption, tests both choices, protects the creative block and keeps an override across restart and the next cycle", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    let root = createRoot(host);
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const passed = () => ({ m1: true, m2: true, m3: true });
    const click = async (label: string) => {
      const control = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim().startsWith(label));
      expect(control, label).toBeDefined();
      await act(async () => control?.click());
    };
    const region = (name: string) => host.querySelector(`[aria-label="${name}"]`)?.textContent ?? "";
    const day = () => Array.from(host.querySelectorAll('[aria-label="Your day"] li')).map((li) => li.textContent ?? "");
    const protectedBlock = "14:00–15:00 · NumberTrek · Creative exploration: sketch puzzle ideas · Protected · creative block";
    const noMotives = () => expect(host.textContent).not.toMatch(/distract|procrastinat|tempt|lazy|excuse|guilt|should have|avoid/i);
    try {
      await act(async () => root.render(<WhatMatters checkEarlier={() => ({ m1: true, m2: true, m3: false })} onClose={() => {}} store={store} />));
      expect(host.textContent).toContain("M3 recheck failed. The milestone stays open.");
      expect(host.querySelector('[aria-label="Recommendation"]')).toBeNull();

      await act(async () => root.render(<WhatMatters checkEarlier={passed} onClose={() => {}} store={store} />));
      expect(host.textContent).toContain("M1 rechecked. M2 rechecked. M3 rechecked · a chosen stop met the goal.");
      expect(host.querySelector('[aria-label="Recommendation"] h3')?.textContent).toBe("Recommended first · Private Practice Now · Approve the intake repair release");
      for (const factor of ["Customer harm", "Cost of delay", "Leverage", "Capacity", "Human-only judgment"]) expect(region("Recommendation")).toContain(factor);
      expect(region("Recommendation")).toContain("Customer harm decides");
      expect(region("Traced to both visions")).toContain("Portfolio vision (you declared)");
      expect(region("Traced to both visions")).toContain("MIDI Opener vision (you declared) · “Musicians open any MIDI file in one tap.”");
      expect(region("Traced to both visions")).toContain("undermines “repair harm before starting a new launch”");
      expect(region("Traced to both visions")).toContain("suggested, yours to override");

      const fallback = host.querySelector<HTMLInputElement>('input[value="clinics-have-fallback"]')!;
      await act(async () => fallback.click());
      expect(host.querySelector('[aria-label="Recommendation"] h3')?.textContent).toBe("Recommended first · MIDI Opener · Ship the beta milestone this week");
      expect(region("Recommendation")).toContain("Customer harm no longer separates them, so cost of delay decides.");
      expect(day()).toContain(protectedBlock);
      await act(async () => host.querySelector<HTMLInputElement>('input[value="as-recorded"]')!.click());

      expect(region("Side work")).toContain("Switching displaces it; capturing keeps it.");
      await click("Capture it for later");
      expect(region("Side work")).toContain("Returns when the intake repair release ships. Your commitment is unchanged.");
      expect(region("Your day")).toContain("Back burner");
      expect(region("Your day")).not.toContain("Changed by your choice");
      expect(day()).toContain(protectedBlock);
      noMotives();

      await click("Release my choice");
      await click("Switch to it deliberately");
      expect(region("Side work")).toContain("Private Practice Now · Approve the intake repair release is displaced and stays visible below.");
      expect(day()[0]).toBe("10:00–11:00 · MIDI Opener · Ship the beta milestone this week · Planned · Changed by your choice · Displaced: Private Practice Now · Approve the intake repair release · moved by your choice · returns at the next planning block, before any new launch");
      expect(day().filter((line) => line.includes("Changed by your choice"))).toHaveLength(2);
      expect(day()).toContain(protectedBlock);
      expect(day().filter((line) => line.includes("· Planned"))).toHaveLength(3);
      noMotives();

      await act(async () => root.unmount());
      root = createRoot(host);
      await act(async () => root.render(<WhatMatters checkEarlier={passed} onClose={() => {}} store={store} />));
      expect(host.textContent).toContain("Kept from before the restart · you switched to MIDI Opener · Ship the beta milestone this week.");
      expect(day()[0]).toContain("Changed by your choice");
      await click("Release my choice");
      await click("Switch to it deliberately");
      expect(host.textContent).not.toContain("Kept from before the restart");

      await click("Plan the next cycle");
      expect(host.textContent).toContain("Sample planning · cycle 2");
      expect(host.textContent).toContain("M3 rechecked");
      expect(region("Next planning cycle")).toContain("first: MIDI Opener · Ship the beta milestone this week");
      expect(region("Next planning cycle")).toContain("Your switch from planning cycle 1 holds. Arcadia still recommends Private Practice Now first and won’t ask again");
      expect(button(host, "Capture it for later · keep Private Practice Now first")).toBeUndefined();
      expect(day()).toContain(protectedBlock);
      noMotives();

      await click("Release my choice");
      expect(region("Next planning cycle")).toContain("first: Private Practice Now · Approve the intake repair release");
      expect(data.size).toBe(0);
      expect(host.querySelector('a[href="#/vision/milestone/M4"]')).not.toBeNull();

      expect(button(host, "Rehearse a recovery release")).toBeUndefined();
      await act(async () => host.querySelector<HTMLInputElement>('input[value="clinics-have-fallback"]')!.click());
      await act(async () => host.querySelector<HTMLInputElement>('input[value="as-recorded"]')!.click());
      await click("Capture it for later");
      expect(button(host, "Rehearse a recovery release")).toBeUndefined();
      await click("Plan the next cycle");
      await click("Rehearse a recovery release");
      expect(region("Earlier milestone rechecks")).toContain("M4 rechecked.");
      expect(region("Reproduction")).toContain("intake-slow");
      expect(region("Customer recovery")).toBe("");
      await click("Read the regression tests");
      expect(region("Regression tests")).toContain("3 of 3 regression tests passed");
      expect(region("Customer recovery")).toBe("");
      await click("Read the sample release record");
      expect(region("Release record")).toContain("Sample release approval");
      await click("Check the customer evidence");
      expect(region("Customer recovery")).toContain("2 of 3 customer recoveries confirmed · 1 open issue");
      expect(region("Customer recovery")).toContain("Private Practice Now release lead");
      expect(region("Customer recovery")).toContain("tomorrow’s 09:00 support check");
      expect(region("Economic trade-offs")).not.toContain("Existing income at risk");
      await click("Show sample trade-offs");
      for (const term of ["Existing income at risk", "Time to market", "Ongoing cost", "Future leverage",
        "Financial impact is unknown for both options", "Intake repair", "MIDI Opener beta", "estimates", "hypothesis"]) {
        expect(region("Economic trade-offs")).toContain(term);
      }
      expect(region("Economic trade-offs").match(/Source ·/g)).toHaveLength(4);
      await click("Hide sample trade-offs");
      expect(region("Economic trade-offs")).not.toContain("Existing income at risk");
      expect(region("Portfolio outcome")).toContain("Portfolio follow-up stays open · Private Practice Now");
      expect(region("Portfolio outcome")).toContain("Confirmed · midi-open");
      expect(region("Portfolio outcome")).toContain("Open · intake-slow");
      expect(region("Portfolio outcome")).toContain("Customer recovery unknown");
      expect(host.querySelector('a[href="#/vision/milestone/M5"]')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
