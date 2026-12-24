import { viewport } from "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { traceIntentions, MILESTONE_MAP } from "../../../../src/loop/visionTrace.ts";
import type { VisionRecovery } from "../../../../src/ask/visionRecovery.ts";
import { SourceProvider } from "../client/data.tsx";
import { href, usePlace } from "../client/router.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { LANDMARKS } from "../contract/vision.ts";
import { Vision, measureAspiration } from "../views/Vision.tsx";
import { FocusPeriod } from "../views/FocusPeriod.tsx";
import type { AspirationLink } from "../../../../src/loop/visionTrace.ts";
import { VisionLandmarks } from "../views/VisionLandmarks.tsx";

const at = "2026-12-17T12:00:00.000Z";
const source = { requestId: "fixture-flow", proposalId: "fixture-proposal", lessonId: "fixture-lesson" };
const ask = { requested: source, status: "found", readFrom: { ...source, fingerprint: "fixture-rev", createdAt: at }, settlement: null, supersededBy: [] } as const;
const recovery: VisionRecovery = {
  kind: "vision-recovery", project: "arcadia", readOnly: true, status: "complete", vision: null, framing: [], boardGuidance: [], problems: [],
  sources: { flow: { ...ask, role: "flow", criteriaCount: 18, supersededBy: [] }, board: { ...ask, role: "board", criteriaCount: 6, supersededBy: [] } },
  landmarks: LANDMARKS.map((id, n) => ({ id, title: `Promise ${id}`, demonstration: `Proof ${id}`, intentionIds: [...MILESTONE_MAP[id] ?? []], flowPromise: `Promise ${id}`, boardCriterionIndex: n })),
  intentions: Object.entries(MILESTONE_MAP).flatMap(([milestone, ids]) => ids.map((id, n) => ({
    id, name: `Test ${id}`, milestone, source, criterionIndex: n, boardLandmark: milestone,
    original: `Original ${id}`, recommendation: `Original ${id}`, motivation: `Promise ${milestone}`, test: `Proof ${milestone}`
  })))
};

function Page() {
  const place = usePlace();
  return place.name === "vision" ? <Vision place={place} /> : <h1>Activity</h1>;
}

async function visit(hash: string) {
  await act(async () => {
    window.history.replaceState(null, "", hash);
    window.dispatchEvent(new Event("hashchange"));
  });
}

describe("Vision evidence", () => {
  it.each([
    [{ stage: "built", owner: "rowan" }, "Done. Show that it landed · rowan"],
    [{ stage: "reachable", owner: "rowan" }, "Built. Show where it can be used · rowan"],
    [{ stage: "verified-in-use", owner: "rowan" }, "Built. See it work in real use · rowan"],
    [{ stage: "verified-in-use", owner: "operator" }, "Seen in use. Yours to confirm"],
    [{ stage: "recognized", owner: "operator" }, "Seen in use. Yours to say whether it helped"]
  ] as const)("says whose move proves a finished intention: %j", (next, words) => {
    const trace = traceIntentions(recovery, null, [], new Date(at));
    const intentions = trace.intentions.map((i) => i.id === "F01" ? { ...i, next: { kind: "proof" as const, ...next } } : i);
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<VisionLandmarks place={{ name: "vision", project: "arcadia", landmark: "M1", intention: "F01" }} evidence={{ ...recovery, trace: { ...trace, intentions }, decisionCards: {} }} />));
    const label = [...host.querySelectorAll("dt")].find((dt) => dt.textContent === "Next step");
    expect(label?.nextElementSibling?.textContent).toBe(words);
    act(() => root.unmount());
  });

  it.each([[null, false], [at, false], [null, true]] as const)("uses M0 receipt %s with rehearsal set to %s", async (provedAt, rehearsal) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const source = createFixtureSource();
    const board = await source.board();
    const step = board.steps.find((row) => row.code === "AR-1")!;
    const trace = traceIntentions(recovery, null, [], new Date(at));
    const evidence = { ...recovery, trace: { ...trace, m0: { ...trace.m0, provedAt } }, decisionCards: {} };
    const dialogPrototype = window.HTMLDialogElement.prototype;
    const original = ["showModal", "close"].map((name) => [name, Object.getOwnPropertyDescriptor(dialogPrototype, name)] as const);
    // jsdom has no modal top layer. The built-app check exercises the native dialog.
    dialogPrototype.showModal = function () { this.open = true; };
    dialogPrototype.close = function () { this.open = false; };
    try {
      await act(async () => root.render(<SourceProvider source={{
        ...source,
        vision: async () => ({
          declaration: { kind: "declared-vision", scope: { kind: "portfolio" }, declared: false, revision: 0, current: null, revisions: [], authority: { approves: false, starts: false, changesPriorities: false } },
          evidence, milestones: [],
          portfolio: { kind: "portfolio-trace", aspirations: [], projects: [] },
          synthesis: { kind: "portfolio-synthesis", declared: { portfolioVision: null, aspirations: [] }, observed: [], suggested: [], heldChoices: [], authority: { changesGoals: false, changesPermissions: false, changesPriorities: false } }
        })
      }}><FocusPeriod step={step} board={board} people={[]} cards={[]} cardsKnown={false} rehearsal={rehearsal} onClose={() => {}} /></SourceProvider>));
      expect(host.querySelector("h2")?.textContent).toBe(step.title);
      const status = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Check status");
      if (rehearsal || provedAt) {
        expect(status).toBeDefined();
        expect(host.textContent).not.toContain("MIDI Opener");
        await act(async () => status?.click());
        for (const project of board.projects.filter((project) => project.slug !== step.project)) {
          expect(host.textContent).toContain(project.title);
        }
        if (rehearsal) {
          expect(host.textContent).toContain("Review the draft · Sage · At the operator’s return");
          for (const minute of [15, 30, 45, 60, 75, 90]) {
            const advance = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === `Replay to minute ${minute}`);
            expect(advance).toBeDefined();
            await act(async () => advance?.click());
            expect(host.querySelectorAll('[role="alert"]').length).toBe(minute === 45 ? 1 : 0);
          }
          expect(host.textContent).toContain("90 of 90 minutes elapsed");
          expect(host.textContent).toContain("Missing coverage · minutes 60–75");
          expect(host.textContent).toContain("Replay alerts shown: 1 · known missed urgent decisions: 0 · unknown during gap");
        } else {
          expect(host.textContent).toContain("Current decisions could not be verified");
        }
        expect(host.querySelector('a[href="#/vision/milestone/M1"]')).not.toBeNull();
        expect(host.querySelector('a[href="#/vision/milestone/M2"]')).not.toBeNull();
      } else {
        expect(status).toBeUndefined();
        expect(host.textContent).toContain("Live M1 waits for verified M0.6 proof");
      }
    } finally {
      await act(async () => root.unmount());
      host.remove();
      for (const [name, descriptor] of original) {
        if (descriptor) Object.defineProperty(dialogPrototype, name, descriptor);
        else Reflect.deleteProperty(dialogPrototype, name);
      }
    }
  });

  for (const phone of [true, false]) {
    it(`opens all landmarks and all intention details in the ${phone ? "phone" : "desktop"} shell`, async () => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      viewport.phone = phone;
      let available = true;
      const evidence = { ...recovery, trace: traceIntentions(recovery, null, [], new Date(at)), decisionCards: {} };
      try {
        await visit("#/vision");
        await act(async () => root.render(<SourceProvider source={{
          ...createFixtureSource(),
          vision: async () => {
            if (!available) throw new Error("Offline");
            return {
              declaration: { kind: "declared-vision", scope: { kind: "portfolio" }, declared: false, revision: 0, current: null, revisions: [], authority: { approves: false, starts: false, changesPriorities: false } },
              evidence, milestones: [],
              portfolio: { kind: "portfolio-trace", aspirations: [], projects: [] },
              synthesis: { kind: "portfolio-synthesis", declared: { portfolioVision: null, aspirations: [] }, observed: [], suggested: [], heldChoices: [], authority: { changesGoals: false, changesPermissions: false, changesPriorities: false } }
            };
          }
        }}><Page /></SourceProvider>));
        expect(host.textContent).toContain("14/14 recovered");
        expect(host.querySelector('[aria-label="Arcadia landmarks"] [aria-current="location"]')?.textContent).toContain("M0");
        for (const landmark of recovery.landmarks) {
          const stop = href({ name: "vision", landmark: landmark.id });
          expect(host.querySelector(`a[href="${stop}"]`)?.textContent).toContain(landmark.title);
          await visit(stop);
          if (landmark.id !== "M0") {
            expect(host.textContent).toContain(`${landmark.id} waiting on M0`);
            expect(host.textContent).toContain("M0.6 · Prove a fresh agent can recover both levels without reminders");
          }
          expect(host.querySelector('[aria-current="location"]')?.getAttribute("href")).toBe(stop);
          for (const intention of landmark.intentionIds) {
            const mark = href({ name: "vision", landmark: landmark.id, intention });
            expect(host.querySelector(`a[href="${mark}"]`)?.textContent).toContain(intention);
            await visit(mark);
            expect(document.activeElement?.textContent).toBe(`${intention} evidence`);
            const detail = host.querySelector('[aria-labelledby="vision-mark-heading"]')!;
            const labels = Array.from(detail.querySelectorAll("dt"), (dt) => dt.textContent);
            expect(labels).toEqual(expect.arrayContaining(["Source", "Time window", "Denominator", "Evidence freshness", "Owner", "Next step"]));
            expect(detail.textContent).toContain(`Original ${intention}`);
            expect(detail.querySelector('a[href="#/activity"]')).not.toBeNull();
          }
        }
        await act(async () => window.dispatchEvent(new Event("offline")));
        expect(host.textContent).toContain("Vision data is unknown");
        expect(host.textContent).not.toContain("Original F11");
        available = false;
        await act(async () => window.dispatchEvent(new Event("online")));
        expect(host.textContent).toContain("Vision data is unknown");
        expect(host.textContent).not.toContain("14/14 recovered");
        expect(host.querySelector("h1")?.textContent).toBe("F11 evidence");
      } finally {
        await act(async () => root.unmount());
        host.remove();
        viewport.phone = false;
      }
    });
  }

  it("uses an independent denominator per aspiration and counts a blocked milestone once", () => {
    const shared: AspirationLink = { requestId: "arcadia-flow", project: "arcadia", aspiration: "flow", milestone: "M1", evidence: "one source", stance: "advances", sourceRevision: "arcadia@1", currentRevision: "arcadia@1", stale: false, at };
    const milestones = [{ project: "arcadia", milestone: "M1", status: "blocked", target: null }] as const;
    expect(measureAspiration([shared, { ...shared, requestId: "duplicate" }], [...milestones])).toEqual({ total: 1, advancing: 0, blocked: 1, unknown: 0, strains: 0 });
    expect(measureAspiration([{ ...shared, aspiration: "care" }], [...milestones]).total).toBe(1);
    expect(measureAspiration([], [...milestones]).total).toBe(0);
  });
});
