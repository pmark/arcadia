/** The operator's side of a prepared step (plan "operator steps arrive ready", REQ-001 to REQ-004), over the app and its sources. */
import "../src/a11y/dom.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceProvider } from "../src/client/data.tsx";
import { TalkProvider } from "../src/client/talk.tsx";
import { ROUTES } from "../src/contract/routes.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { checkBackDays, editsKey, waitingWords } from "../src/design/preparedMessage.ts";
import { keepDraft, keptDraft } from "../src/client/keptWords.ts";
import { Focus } from "../src/views/Focus.tsx";
import { createCoordinatorActions } from "./coordinatorActions.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean());
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "";
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "clipboard");
});

const give = (name: "share" | "clipboard", value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true });
const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 15))));
};

async function open(source = createFixtureSource({ preparedSteps: true }), code = "PPN-5") {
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
  const field = () => sheet().querySelector("textarea")!;
  const type = async (text: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const step = async () => (await source.board()).steps.find((s) => s.code === code)!;
  return { source, marks, sheet, find, press, field, type, step, close };
}

describe("the prepared message", () => {
  it("shows who it's for and every word, shares the edited text, and only the operator's yes starts the wait", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    give("share", share);
    const app = await open();
    expect(app.sheet().textContent).toContain("Message to Sam");
    expect(app.field().value).toContain("1. Should we show your opening hours?");
    expect(app.field().value).toContain("2. Is the page OK to publish");
    await app.type("Hi Sam, opening hours: yes or no?");
    await app.press("Share");
    expect(share).toHaveBeenCalledWith({ text: "Hi Sam, opening hours: yes or no?" });
    expect(app.marks).toEqual([]);
    await app.press("Yes, I sent it");
    expect(app.marks).toHaveLength(1);
    const step = await app.step();
    expect(step.parked).toMatchObject({ waitingOn: { who: "Sam", part: 0 }, wake: { kind: "date" } });
    expect(step.parkedTimes ?? 0).toBe(0);
    const on = (step.parked!.wake as { on: string }).on;
    expect(app.sheet().textContent).toContain(waitingWords("Sam", on));
    expect(app.sheet().textContent).not.toContain("Back burner");
    expect(document.activeElement?.id).toBe("step-title");
  });

  it("a closed share sheet changes nothing and asks nothing", async () => {
    give("share", vi.fn().mockRejectedValue(Object.assign(new Error("closed"), { name: "AbortError" })));
    const app = await open();
    const before = JSON.stringify(await app.step());
    await app.press("Share");
    expect(app.find("Yes, I sent it")).toBeUndefined();
    expect(app.marks).toEqual([]);
    expect(JSON.stringify(await app.step())).toBe(before);
  });

  it("copies where sharing is unavailable, and selects the text when copying is refused too", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    give("clipboard", { writeText });
    const app = await open();
    expect(app.find("Share")).toBeUndefined();
    await app.press("Copy");
    expect(writeText).toHaveBeenCalledWith(app.field().value);
    expect(app.sheet().textContent).toContain("Copied.");
    give("clipboard", { writeText: vi.fn().mockRejectedValue(new Error("no")) });
    await app.press("Copy");
    expect(app.sheet().textContent).toContain("Selected.");
    await app.press("Not yet");
    expect(app.marks).toEqual([]);
  });

  it("keeps edits when the page goes away, and can undo them", async () => {
    const first = await open();
    const original = first.field().value;
    await first.type("My own words");
    first.close();
    const again = await open();
    expect(again.field().value).toBe("My own words");
    await again.press("Undo my edits");
    expect(again.field().value).toBe(original);
  });

  it("reopens with unsent edits first and offers Arcadia’s revised wording beside them", async () => {
    const source = createFixtureSource({ preparedSteps: true });
    const step = (await source.board()).steps.find((s) => s.code === "PPN-5")!;
    const { to, body } = step.instructions![0].message!;
    const first = await open(source);
    await first.type("Edited, with the wrong day");
    first.close();
    const corrected = `${body.slice(0, -1)}.`;
    expect(corrected).toHaveLength(body.length);
    await source.reviseStep!("PPN-5", { why: "The wrong day.", instructions: step.instructions!.map((line, i) => (i === 0 ? { ...line, message: { to, body: corrected } } : line)) });
    const reopened = await open(source);
    expect(reopened.field().value).toBe("Edited, with the wrong day");
    const newer = [...reopened.sheet().querySelectorAll("details")].find((panel) => panel.querySelector("summary")?.textContent === "See Arcadia’s prepared message")!;
    expect(newer).toBeDefined();
    act(() => newer.querySelector("summary")!.click());
    expect(newer.open).toBe(true);
    expect(newer.textContent).toContain(corrected);
    expect(reopened.field().value).toBe("Edited, with the wrong day");
  });

  it("recovers drafts from old storage keys even when their prepared versions have changed", async () => {
    const message = { to: "Sam", body: "An earlier prepared message" };
    const key = editsKey("PPN-5", 0, message);
    const otherKey = editsKey("PPN-5", 0, { ...message, body: "Another prepared message" });
    keepDraft(key, "First saved draft");
    keepDraft(otherKey, "Second saved draft");
    keepDraft(editsKey("PPN-5", 1, message), "Different part's draft");

    const app = await open();
    const otherDrafts = [...app.sheet().querySelectorAll("details")].find((panel) => panel.querySelector("summary")?.textContent === "Earlier edits saved on this device")!;
    const recovered = [app.field().value, ...[...otherDrafts.querySelectorAll("p")].map((p) => p.textContent)];
    expect(recovered.sort()).toEqual(["First saved draft", "Second saved draft"]);

    await app.press("Undo my edits");
    const prepared = app.field().value;
    app.close();
    const reopened = await open();
    expect(reopened.field().value).toBe(prepared);
    expect(keptDraft(key)).toBe("First saved draft");
    expect(keptDraft(otherKey)).toBe("Second saved draft");
  });

  it("remembers a cleared editor across reopening", async () => {
    const app = await open();
    await app.type("");
    app.close();
    const reopened = await open();
    expect(reopened.field().value).toBe("");
    expect(reopened.find("Copy")).toHaveProperty("disabled", true);
  });

  it("keeps the edits and says why when the send couldn't be recorded", async () => {
    const source = createFixtureSource({ preparedSteps: true });
    const app = await open(source);
    await app.type("My own words");
    source.markStep = () => Promise.reject(new Error("The Mac can't be reached."));
    await app.press("I already sent it");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Did you send it to Sam?");
    await app.press("Yes, I sent it");
    expect(app.sheet().querySelector("[role=alert]")?.textContent).toContain("The Mac can't be reached.");
    expect(app.sheet().textContent).not.toContain("Sent to Sam");
    expect(app.field().value).toBe("My own words");
    expect((await app.step()).parked ?? null).toBeNull();
    await app.press("Not yet");
    expect(document.activeElement).toBe(app.find("I already sent it"));
  });

  it("offers no longer wait on a part that was ticked by hand and then put off", async () => {
    let now = new Date();
    const source = createFixtureSource({ preparedSteps: true, now: () => now.toISOString() });
    await source.markStep("PPN-5", { tick: { index: 0, checked: true }, park: { wake: { kind: "date", on: new Date(now.getTime() + 3_600_000).toISOString() } } });
    now = new Date(now.getTime() + 2 * 3_600_000);
    expect((await open(source)).find("No reply yet")).toBeUndefined();
  });

  it("takes back a send, and moves on when the person replied", async () => {
    const app = await open();
    await app.press("I already sent it");
    await app.press("Yes, I sent it");
    await app.press("I didn't send it");
    expect(await app.step()).toMatchObject({ checked: [] });
    expect((await app.step()).parked ?? null).toBeNull();
    expect(app.field()).toBeTruthy();
    expect(document.activeElement?.id).toBe("step-title");
    await app.press("I already sent it");
    await app.press("Yes, I sent it");
    await app.press("Sam replied");
    expect(app.sheet().textContent).toContain("Tell the coordinator what Sam said.");
    expect((await app.step()).checked).toEqual([0]);
  });

  it("comes back asking about the reply, and can wait longer without counting as put off", async () => {
    let now = new Date();
    const source = createFixtureSource({ preparedSteps: true, now: () => now.toISOString() });
    await source.markStep("PPN-5", { tick: { index: 0, checked: true }, park: { wake: { kind: "date", on: new Date(now.getTime() + 3_600_000).toISOString() }, sentPart: 0 } });
    now = new Date(now.getTime() + 2 * 3_600_000);
    const app = await open(source);
    expect(app.sheet().textContent).toContain("Time to see if Sam replied.");
    await app.press("No reply yet");
    await app.press("Keep waiting");
    expect((await app.step()).parked?.waitingOn).toEqual({ who: "Sam", part: 0 });
    expect((await app.step()).parkedTimes ?? 0).toBe(0);
  });

  it("with the switch off, or no message, the step is as it was", async () => {
    const off = await open(createFixtureSource());
    expect(off.sheet().querySelector("textarea")).toBeNull();
    expect(off.sheet().textContent).toContain("Done, next part");
    expect(off.sheet().textContent).not.toContain("Message to");
    off.close();
    const plain = await open(createFixtureSource({ preparedSteps: true }), "PPN-2");
    expect(plain.sheet().textContent).toContain("Done, next part");
    // Later, Not doing it and Already done are the switch's too (anotherWay.test.tsx); the parts themselves are untouched.
    const parts = (app: typeof plain) => app.sheet().querySelector(".instructions")!.innerHTML;
    const on = parts(plain);
    plain.close();
    expect(parts(await open(createFixtureSource(), "PPN-2"))).toBe(on);
  });
});

describe("writing it", () => {
  const verb = (source: ReturnType<typeof createFixtureSource>, preparedSteps: boolean) =>
    createCoordinatorActions({ source, log: { append: () => {} }, pulls: {} as never, reviews: {} as never, allowedRepos: async () => [], logFile: join(mkdtempSync(join(tmpdir(), "acts-")), "a.jsonl"), preparedSteps })({ slug: "ppn", operatorWords: "write it", stepCode: "PPN-2" }).find((v) => v.name === "revise_step")!;

  it("the coordinator attaches a message to one part, and the operator puts the earlier wording back in one press", async () => {
    const source = createFixtureSource({ preparedSteps: true });
    const revise = verb(source, true);
    expect(Object.keys(revise.params)).toEqual(expect.arrayContaining(["message", "message_to", "message_part"]));
    expect(await revise.run({ why: "Asking is quicker.", instructions: "Look at the log\nAsk Kim to check it", message: "Hi Kim,\n\nDid it run?", message_to: "Kim", message_part: "2" })).toMatch(/^Rewrote PPN-2/);
    const app = await open(source, "PPN-2");
    expect((await app.step()).instructions![1]).toEqual({ text: "Ask Kim to check it", message: { to: "Kim", body: "Hi Kim,\n\nDid it run?" } });
    await app.press("Put the earlier wording back");
    expect((await app.step()).instructions![0].text).toBe("Open the hosting dashboard and sign in.");
    expect(app.sheet().textContent).not.toContain("This step changed");
    await revise.run({ why: "Ask Kim.", message: "Hi Kim", message_to: "Kim" });
    expect((await app.step()).instructions![0].message).toEqual({ to: "Kim", body: "Hi Kim" });
    await revise.run({ why: "Kinder.", message: "Hello Kim" });
    expect((await app.step()).instructions![0].message).toEqual({ to: "Kim", body: "Hello Kim" });
    await revise.run({ why: "No need.", message: "" });
    expect((await app.step()).instructions![0].message).toBeUndefined();
    expect(await revise.run({ why: "w", message: "Hi" })).toMatch(/^Not done/);
    expect(await revise.run({ why: "w", message: "Hi", message_to: "Kim", message_part: "9" })).toMatch(/message_part must be from 1/);
  });

  it("isn't offered with the switch off", () => {
    expect(Object.keys(verb(createFixtureSource(), false).params)).toEqual(["why", "title", "detail", "instructions"]);
  });

  it("the route takes a sent part and refuses a wrong one", async () => {
    const source = createFixtureSource({ preparedSteps: true });
    const call = (body: unknown) => Promise.resolve().then(() => ROUTES.markStep.call(source, { code: "PPN-5" }, new URLSearchParams(), body));
    const wake = { kind: "date", on: checkBackDays(new Date())[0].on.toISOString() };
    await expect(call({ park: { wake, sentPart: "0" } })).rejects.toThrow(/sentPart/);
    await expect(call({ restoreWording: false })).rejects.toThrow(/restoreWording/);
    await expect(call({ park: { wake, sentPart: 1 } })).rejects.toThrow(/no message on that part/);
    expect(await call({ tick: { index: 0, checked: true }, park: { wake, sentPart: 0 } })).toMatchObject({ parked: { waitingOn: { who: "Sam" } } });
  });
});
