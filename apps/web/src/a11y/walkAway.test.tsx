import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { createFixtureSource } from "../fixtures/source.ts";
import { WalkAway } from "../views/WalkAway.tsx";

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

      await act(async () => button(host, "Walk away again")?.click());
      for (const name of ["Say a passing idea", "Say an idea for another project", "Close the session abruptly", "Go off duty for the evening", "Come back the next morning"]) {
        await act(async () => button(host, name)?.click());
      }
      clock = 60_000;
      await act(async () => button(host, "I lost the thread")?.click());
      expect(host.textContent).toContain("successful returns: 1 of 2 · comparable baseline: unknown");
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
