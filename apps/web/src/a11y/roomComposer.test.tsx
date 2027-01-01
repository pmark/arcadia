/**
 * The room's head and composer for the friends beta (plan "Make the first
 * session clear and reliable", issue 3631), over the whole app in jsdom with
 * fixture data and fixture replies only:
 * 1. Active work folds while a request waits (counts kept, still opens by
 *    hand, and stays as the operator left it); Pause and Views show their
 *    words, and Pause's description says exactly what it affects.
 * 4. On a phone the mic, names, Enter to send and the routed pair's tools
 *    stay. The composer's contrast on every sky and the phone CSS (floating
 *    buttons, scroll, keyboard) are proven in views/roomComposer.test.ts.
 */
import { viewport } from "./dom.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource, Persona } from "../contract/operator.ts";
import { appCss } from "../../scripts/css-sources.mjs";

type Handler = ((e: unknown) => void) | null;
class FakeRecognition {
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: Handler = null;
  onerror: Handler = null;
  onend: (() => void) | null = null;
  start() {}
  stop() {
    setTimeout(() => this.onend?.(), 10);
  }
  abort() {
    setTimeout(() => this.onend?.(), 10);
  }
}
const g = globalThis as Record<string, unknown>;
const w = window as unknown as Record<string, unknown>;
beforeEach(() => {
  for (const target of [g, w]) {
    target.webkitSpeechRecognition = FakeRecognition;
    target.speechSynthesis = { speaking: false, speak: (u: { onend?: () => void }) => setTimeout(() => u.onend?.(), 0), cancel: () => {} };
    target.SpeechSynthesisUtterance = class {
      lang = "";
      constructor(public text: string) {}
    };
  }
});

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { ActiveWork } = await import("../components/ActiveWork.tsx");
const { PAUSE_EFFECT, PAUSED_EFFECT } = await import("../views/Project.tsx");

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  for (const target of [g, w]) {
    delete target.webkitSpeechRecognition;
    delete target.speechSynthesis;
    delete target.SpeechSynthesisUtterance;
  }
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: () => string, ms = 20_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out. ${what()}`);
    await wait(25);
  }
}
async function mount(source: OperatorSource, hash = "#/p/ppn") {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs />
      </SourceProvider>
    )
  );
  await wait(300);
}

const css = appCss();
const toggle = (d: HTMLDetailsElement, open: boolean) =>
  act(async () => {
    d.open = open;
    d.dispatchEvent(new Event("toggle"));
  });

describe("1. Active work folds while a request waits; Pause and Views say what they are", () => {
  const people: Persona[] = [];
  const work = [{ slug: "ppn", title: "PPN", activeTasks: [{ id: "t1", title: "Check the email", persona: "ellis", state: "working", pending: [] }] }] as never;
  const details = () => document.querySelector<HTMLDetailsElement>("details.active-work")!;
  const draw = (waiting: number) => act(async () => root!.render(<ActiveWork projects={work} people={people} single waiting={waiting} />));

  it("opens with nothing waiting, folds when a request arrives, keeps its counts, and opens again by hand", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await draw(0);
    expect(details().open).toBe(true);
    await draw(1);
    expect(details().open, "a waiting request folds it").toBe(false);
    const summary = details().querySelector("summary")!;
    expect(summary.textContent).toContain("1 working");
    expect(summary.textContent).toContain("Folded: 1 request waits for you below");
    // Its summary is the browser's own disclosure: reachable and named by its words.
    expect(summary.parentElement).toBe(details());
    await toggle(details(), true);
    expect(details().open).toBe(true);
    // Another request arriving doesn't take the operator's choice away.
    await draw(2);
    expect(details().open, "opened by hand, it stays open").toBe(true);
  });

  it("in the PPN room, where a Decision card waits, starts folded, with Pause and Views in words", async () => {
    const source = createFixtureSource();
    const open = (await source.cards({ project: "ppn" })).filter((c) => !c.answer);
    expect(open.length, "the fixture room has a request waiting").toBeGreaterThan(0);
    await mount(source);
    await until(() => !!document.querySelector(".project-head .pause-button"), () => "No room head.");
    await until(() => !!document.querySelector("details.active-work[data-folded]"), () => `Active work isn't folded: ${document.querySelector("details.active-work")?.outerHTML.slice(0, 200) ?? "none drawn"}`);
    const fold = document.querySelector<HTMLDetailsElement>("details.active-work")!;
    expect(fold.open).toBe(false);
    expect(fold.querySelector("summary")!.textContent).toMatch(/Folded: \d+ requests? waits? for you below/);
    const pause = document.querySelector<HTMLButtonElement>(".project-head .pause-button")!;
    expect(pause.textContent).toBe("Pause");
    const effect = document.getElementById(pause.getAttribute("aria-describedby")!)!;
    expect(effect.textContent).toBe(PAUSE_EFFECT);
    expect(document.querySelector(".project-head .views-button")!.textContent).toBe("Views");
    // Nothing hides the words on a phone any more.
    expect(css).not.toMatch(/\.pause-word \{[^}]*clip-path/);
    expect(css).not.toMatch(/\.views-word \{[^}]*(display: none|clip-path)/);
    // Paused, the effect shows on screen.
    await act(async () => pause.click());
    await until(() => document.querySelector(".project-head .pause-button")!.textContent === "Resume", () => "Pause didn't take.");
    const shown = document.querySelector(".project-head .pause-effect")!;
    expect(shown.textContent).toBe(PAUSED_EFFECT);
    expect(shown.classList.contains("sr-only")).toBe(false);
  }, 60_000);
});

describe("4. the phone keyboard, scroll and floating buttons leave the field clear", () => {
  it("finds Ellis by task, shows the specialty, and inserts a mention without sending", async () => {
    viewport.phone = true;
    const source = createFixtureSource();
    await mount(source);
    const composer = document.querySelector<HTMLFormElement>('[data-composer="room"] form.ask-composer')!;
    const field = composer.querySelector("textarea")!;
    const mention = composer.querySelector<HTMLButtonElement>('button[aria-label="Mention an agent (@)"]')!;
    const options = () => Array.from(composer.querySelectorAll<HTMLButtonElement>(".ask-mention-choice"));
    const thread = await source.conversation("ppn");
    const typeDraft = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // No suggestion chips: plain names and service requests stay exactly as typed.
    for (const words of ["Can you program this?", "Ask Ellis to fix the player", "Review my code"]) {
      await typeDraft(words);
      expect(document.querySelector(".ask-agent-hints")).toBeNull();
      expect(document.querySelector('[data-composer="room"]')!.textContent).not.toMatch(/Agent suggestions|Ellis · Engineer|Sage · Code reviewer/);
      expect(options()).toHaveLength(0);
      expect(field.value).toBe(words);
    }
    await typeDraft("Can you help?");
    field.setSelectionRange(3, 3);
    await act(async () => mention.click());
    expect(options()).toHaveLength(9);
    expect(field.value).toBe("Can you help?");
    const search = composer.querySelector<HTMLInputElement>('input[aria-label="Search by name or task"]')!;
    expect(document.activeElement).toBe(search);
    const find = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const rows = options();
    expect(rows.map((row) => row.querySelector("strong")?.textContent)).toEqual(
      ["Rowan", "Iris", "Mira", "Ellis", "Nadia", "Sage", "Quinn", "Clara", "Vida"]);
    expect(rows.map((row) => row.querySelector(".t-small")?.textContent)).toEqual(
      ["Coordinator", "Designer", "Investigator", "Engineer", "Plan critic", "Code reviewer", "Acceptance verifier", "Technical writer", "Health assessor"]);
    expect(rows.every((row) => row.querySelector('svg[aria-hidden="true"]'))).toBe(true);
    await find("review code");
    expect(options()[0].textContent).toBe("SageCode reviewer");
    await find("zzzzzz");
    expect(composer.querySelector(".ask-mention-empty")?.textContent).toBe("No matching agents");
    await act(async () => void search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(field.value).toBe("Can you help?");
    expect(await source.conversation("ppn")).toEqual(thread);
    for (const word of ["code", "coding", "program", "programming", "programmer"]) {
      await find(word);
      expect(options()[0].textContent).toBe("EllisEngineer");
      expect(options()[0].querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    }
    // WebKit needs the touch pointer press to complete before it emits the click.
    expect(options()[0].dispatchEvent(new window.MouseEvent("pointerdown", { button: 0, bubbles: true, cancelable: true }))).toBe(true);
    await act(async () => void search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(field.value).toBe("Can @Ellis you help?");
    expect(document.activeElement).toBe(field);
    expect(options()).toHaveLength(0);
    await typeDraft("Can @Ellis help with the player?");
    expect(options()).toHaveLength(0);
    await typeDraft("Can @Iri");
    expect(options().map((option) => option.textContent)).toEqual(["IrisDesigner"]);
    expect(await source.conversation("ppn")).toEqual(thread);
  });

  it.each(["Ask Ellis to fix the search", "@Ellis fix the search", "Can someone review my code?"])(
    "sends %s in the operator's own words", async (words) => {
      viewport.phone = true;
      const source = createFixtureSource();
      await mount(source);
      await until(() => !!document.querySelector('[data-composer="room"] textarea'), () => "No room composer.");
      const field = document.querySelector<HTMLTextAreaElement>('[data-composer="room"] textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(document.querySelector(".ask-agent-hints")).toBeNull();
      await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await until(() => field.value === "", () => `Not sent: ${field.value}`);
      const said = (await source.conversation("ppn")).filter((message) => message.from.kind === "operator")
        .flatMap((message) => message.parts.flatMap((part) => part.kind === "text" ? [part.text] : []));
      expect(said).toContain(words);
    }, 60_000);

  it("on a phone keeps the mic, the names and Enter to send, with a fixture reply", async () => {
    viewport.phone = true;
    const source = createFixtureSource();
    await mount(source);
    await until(() => !!document.querySelector('[data-composer="room"] textarea'), () => "No room composer.");
    const field = document.querySelector<HTMLTextAreaElement>('[data-composer="room"] textarea')!;
    expect(document.querySelector(`label[for="${field.id}"]`)!.textContent).toBe("Talk to Rowan");
    expect(field.placeholder).toBe("Ask Rowan about this project");
    const mic = document.querySelector<HTMLButtonElement>('[data-composer="room"] button.ask-talk')!;
    expect(mic.getAttribute("aria-label")).toBe("Talk to Rowan. Hold to speak, let go to send");
    expect(document.querySelector('[data-composer="room"] button[type="submit"]')!.getAttribute("aria-label")).toBe("Send");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Where are we?");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    await until(
      () => !!document.querySelector(".room-routed") && /saved your message/.test(document.querySelector(".room-routed")!.textContent ?? ""),
      () => `No routed pair with the fixture reply: ${document.querySelector(".room-routed")?.textContent ?? "none"}`
    );
    expect(field.value).toBe("");
    // The routed pair keeps its own tools (Move, New and Undo live under the said message's menu).
    expect(document.querySelector(".room-routed .room-routed-said")).not.toBeNull();
  }, 60_000);
});
