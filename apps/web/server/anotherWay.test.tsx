/** Another way through a step put off twice, and closing one no longer needed (plan "operator steps arrive ready", REQ-005 and REQ-006). */
import "../src/a11y/dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { SourceProvider } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import { ANOTHER_WAY_AFTER, anotherWay } from "../src/design/anotherWay.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { Focus } from "../src/views/Focus.tsx";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "";
});

const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
};

async function open(source = createFixtureSource({ preparedSteps: true }), code = "PPN-2") {
  const marks: unknown[] = [];
  const real = source.markStep.bind(source);
  source.markStep = (step, patch) => (marks.push(patch), real(step, patch));
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  let shown = true;
  const close = () => {
    if (!shown) return;
    shown = false;
    act(() => root.unmount());
    el.remove();
  };
  cleanups.push(close);
  await act(async () => root.render(<SourceProvider source={source} pollMs={0}><TalkProvider><Focus step={code} /></TalkProvider></SourceProvider>));
  await settle();
  const sheet = () => el.querySelector<HTMLElement>("[role=dialog]")!;
  const find = (label: string) => [...sheet().querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === label);
  const press = async (label: string) => {
    expect(find(label), label).toBeDefined();
    await act(async () => find(label)!.click());
    await settle();
  };
  const step = async () => (await source.board()).steps.find((s) => s.code === code)!;
  return { source, marks, sheet, find, press, step, close };
}

/** A sample source whose step was put off this many times and came back each time. */
async function putOff(times: number, code = "PPN-2") {
  const source = createFixtureSource({ preparedSteps: true });
  for (let i = 0; i < times; i++) {
    await source.markStep(code, { park: { wake: { kind: "someday" } } });
    await source.markStep(code, { park: null });
  }
  return source;
}

const later = ["Write it for me", "Talk it through", "No, not doing it"];

describe("another way", () => {
  it("offers nothing until a step was put off twice, then one way, chosen by what the part asks", () => {
    const step = (parkedTimes: number, text = "Pick a photo.") => ({ kind: "you" as const, parkedTimes, instructions: [{ text }] });
    expect(ANOTHER_WAY_AFTER).toBe(2);
    expect([0, 1, 2, 3].map((n) => anotherWay(step(n), [], true))).toEqual([null, null, "talk", "needed"]);
    expect([1, 2, 3].map((n) => anotherWay(step(n, "Ask Kim for the photo."), [], true))).toEqual([null, "write", "write"]);
    expect(anotherWay({ ...step(2), instructions: [{ text: "Ask Kim.", message: { to: "Kim", body: "Hi" } }] }, [], true)).toBe("talk");
    expect(anotherWay(step(2, "Tell the coordinator what Kim said."), [], true)).toBe("talk");
    expect(anotherWay(step(2, "Ask Kim for the photo."), [], false)).toBe("needed");
    expect(anotherWay({ ...step(2), doneAt: "2026-12-24T00:00:00Z" }, [], true)).toBeNull();
    expect(anotherWay({ ...step(2), kind: "agent" }, [], true)).toBeNull();
    const back = { cameBack: { at: "2026-12-24T08:00:00Z", why: "Its date came." } };
    const reworded = (at: string) => ({ revisions: [{ at, by: "rowan", why: "w", title: "t", detail: "d" }] });
    expect(anotherWay({ ...step(3), ...back, ...reworded("2026-12-24T09:00:00Z") }, [], true)).toBeNull();
    expect(anotherWay({ ...step(3), ...back, ...reworded("2026-12-23T09:00:00Z") }, [], true)).toBe("needed");
    // Brought back by hand: a message just written gets its look first, but a part still without one can have it written.
    const written = { instructions: [{ text: "Ask Kim.", message: { to: "Kim", body: "Hi" } }] };
    expect(anotherWay({ ...step(2), ...written, ...reworded("2026-12-24T09:00:00Z") }, [], true)).toBeNull();
    expect(anotherWay({ ...step(2, "Ask Kim."), ...reworded("2026-12-24T09:00:00Z") }, [], true)).toBe("write");
  });

  it("shows on the sheet beside Later at two, and sends the coordinator nothing until it is pressed", async () => {
    for (const times of [0, 1]) {
      const app = await open(await putOff(times));
      expect(later.filter((label) => app.find(label))).toEqual([]);
      expect(app.find("Later")).toBeDefined();
      expect(app.find("Back burner")).toBeUndefined();
      app.close();
    }
    const source = await putOff(2);
    const before = (await source.conversation("ppn")).length;
    const app = await open(source);
    expect(later.filter((label) => app.find(label))).toEqual(["Talk it through"]);
    expect((await source.conversation("ppn")).length).toBe(before);
    await app.press("Talk it through");
    expect((await source.conversation("ppn")).length).toBeGreaterThan(before);
    expect(window.location.hash).toContain("#/p/ppn");
    expect((await app.step()).parkedTimes).toBe(2);
  });

  it("has a missing message written in one press, and stays on the step", async () => {
    const source = await putOff(2);
    await source.reviseStep!("PPN-2", { why: "Asking is quicker.", instructions: [{ text: "Ask Kim if it ran." }] });
    const app = await open(source);
    await app.press("Write it for me");
    expect(JSON.stringify(await source.conversation("ppn"))).toContain("Please write the message for this part");
    expect(app.find("Open the conversation")).toBeDefined();
    expect(app.find("Write it for me")).toBeUndefined();
  });

  it("says so when the ask didn't go through, and can be pressed again", async () => {
    const source = await putOff(2);
    source.say = () => Promise.reject(new Error("The Mac can't be reached."));
    const app = await open(source);
    await app.press("Talk it through");
    expect(app.sheet().querySelector("[role=alert]")?.textContent).toContain("The Mac can't be reached.");
    expect(app.find("Talk it through")).toBeDefined();
  });

  it("keeps every way to put it off, in one place", async () => {
    const app = await open();
    await app.press("Later");
    await app.press("More choices");
    expect(app.sheet().textContent).toContain("When should it come back?");
    expect(app.sheet().textContent).toContain("Someday");
  });
});

describe("closing a step", () => {
  it("Not doing it closes it in one tap with its reason, and Undo brings it back as it was", async () => {
    const source = createFixtureSource({ preparedSteps: true });
    await source.markStep("PPN-2", { tick: { index: 0, checked: true } });
    const app = await open(source);
    await app.press("Not doing it");
    expect(await app.step()).toMatchObject({ doneBy: "let-go", letGo: { why: "Not doing it." } });
    expect(app.sheet().textContent).toContain("Arcadia won't bring this up again.");
    expect(document.activeElement?.id).toBe("step-title");
    await app.press("Undo");
    const step = await app.step();
    expect(step.doneAt ?? null).toBeNull();
    expect(step.letGo ?? null).toBeNull();
    expect(step.checked).toEqual([0]);
    expect(app.find("Not doing it")).toBeDefined();
    expect(document.activeElement?.id).toBe("step-title");
  });

  it("asks once whether it's still needed after three times, and one tap closes it", async () => {
    const app = await open(await putOff(3));
    expect(later.filter((label) => app.find(label))).toEqual(["No, not doing it"]);
    expect(app.find("Not doing it")).toBeUndefined();
    await app.press("No, not doing it");
    expect((await app.step()).letGo?.why).toBe("Not doing it.");
  });

  it("Already done closes it in one tap and can be undone", async () => {
    const app = await open();
    await app.press("Already done");
    expect((await app.step()).doneBy).toBe("operator");
    expect(app.sheet().textContent).toContain("Nothing more is needed from you on this.");
    await app.press("Undo");
    expect((await app.step()).doneAt ?? null).toBeNull();
  });

  it("with the switch off, neither is there and the old buttons stay", async () => {
    const source = createFixtureSource();
    for (let i = 0; i < 3; i++) {
      await source.markStep("PPN-2", { park: { wake: { kind: "someday" } } });
      await source.markStep("PPN-2", { park: null });
    }
    const app = await open(source);
    expect(["Not doing it", "Already done", "Later", ...later].filter((label) => app.find(label))).toEqual([]);
    expect(["I can't do this now", "Back burner", "Mark PPN-2 done"].filter((label) => app.find(label))).toHaveLength(3);
  });

  it("finished by someone else, before or while it is open, says so and asks nothing", async () => {
    const source = createFixtureSource({ preparedSteps: true });
    await source.markStep("PPN-2", { done: true });
    const app = await open(source);
    expect(app.sheet().textContent).toContain("Nothing more is needed from you on this.");
    expect([...app.sheet().querySelectorAll("button")].map((b) => b.textContent?.trim()).filter((t) => t && t !== "Back")).toEqual(["Close", "Undo"]);
  });
});
