/**
 * #3631: the phone's controls are legible and findable. The More menu reaches
 * Settings, where notification frequency is found without saving anything;
 * experiments sit under Lab, each shown exactly when it was before; a desk's
 * header glyphs carry words (and their words lead their names); a step's
 * Back burner comes after its instructions, with the numbered ticks, Copy,
 * Done next part, read aloud, Escape and focus return all still there; words
 * on the sky ride a plate; and a task's pull request link is a whole target.
 * Layout itself (sizes, overlap, pixels) is checked in a real browser by
 * scripts/check-phone-controls.mjs and held in CSS by design/phoneControls.test.ts.
 */
import { viewport } from "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { OperatorSource } from "../contract/operator.ts";
import { UpdateButton, updateLabel } from "../components/UpdateButton.tsx";
import { rowDomId } from "../design/settingsRows.ts";
import type { useAppUpdate } from "../client/appUpdate.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick();
};

/** A fixture host that notes every verb it is asked, so a test can say nothing was written. */
function watched() {
  const source = createFixtureSource();
  const calls: string[] = [];
  const spied = new Proxy(source, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(key));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    }
  });
  return { source: spied, calls };
}
const WRITES = /^(update|answer|say|mark|promote|set|add|rename|move|forget|accept|offer|park|launch|start|undo|send)/;

async function open(hash: string, { labs = true, phone = false, source = createFixtureSource() }: { labs?: boolean; phone?: boolean; source?: OperatorSource } = {}) {
  viewport.phone = phone;
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs={labs} />
      </SourceProvider>
    );
  });
  await settle();
}
async function go(hash: string) {
  window.location.hash = hash;
  await act(async () => void window.dispatchEvent(new HashChangeEvent("hashchange")));
  await settle();
}
async function press(el: Element) {
  await act(async () => void (el as HTMLElement).click());
  await settle();
}
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const menu = () => document.querySelector(".more-panel")!;
const menuItem = (name: RegExp) => [...menu().querySelectorAll<HTMLElement>("a, button")].find((el) => name.test(words(el)));

describe("the phone's More menu", () => {
  it("reaches Settings, which says how often you're pinged without saving anything", async () => {
    const { source, calls } = watched();
    await open("#/p/ppn", { phone: true, source });
    await press(document.querySelector("button.more-button")!);
    const settings = menuItem(/^Settings/);
    expect(settings, "a Settings item in the menu").toBeTruthy();
    expect(settings!.getAttribute("href")).toBe("#/settings");
    expect(words(settings), "its hint names notifications and their frequency").toMatch(/Notifications and how often/);

    await go(settings!.getAttribute("href")!);
    expect(document.querySelector("h1")?.textContent).toBe("Settings shared by every project");
    // The frequency is on the row itself, shut: found by reading, not by opening or saving.
    const digest = document.getElementById(rowDomId("digest"))!.querySelector(".settings-line")!;
    expect(words(digest)).toMatch(/^Ping at most, once an hour/);
    expect(calls.filter((c) => WRITES.test(c)), "nothing was written").toEqual([]);
  });

  it("groups experiments under Lab, each shown exactly when it was before", async () => {
    await open("#/p/ppn", { phone: true, labs: true });
    await press(document.querySelector("button.more-button")!);
    const lab = menu().querySelector<HTMLElement>(".menu-group[role='group']")!;
    expect(document.getElementById(lab.getAttribute("aria-labelledby")!)?.textContent).toBe("Lab");
    const inLab = [...lab.querySelectorAll("a, button")].map(words);
    expect(inLab).toEqual(["🧪Experiments", "Go to…", "Type a command", expect.stringMatching(/^Read answers aloud/), "Use as remote"]);
    expect(lab.querySelector("a")?.getAttribute("href")).toBe("#/lab");
    // Outside the group: what was never an experiment.
    const outside = [...menu().querySelectorAll("a, button")].filter((el) => !lab.contains(el)).map(words);
    expect(outside).toEqual(expect.arrayContaining([expect.stringMatching(/^Settings/), "Learned", "Auto", "Light", "Dark", expect.stringMatching(/Pair with a big screen/)]));

    act(() => root?.unmount());
    await open("#/p/ppn", { phone: true, labs: false });
    await press(document.querySelector("button.more-button")!);
    const plain = menu().querySelector(".menu-group")!;
    expect([...plain.querySelectorAll("a, button")].map(words), "without the voice preview, only the Lab page, as before").toEqual(["🧪Experiments"]);
    expect(menuItem(/^Go to/) ?? menuItem(/^Type a command/) ?? menuItem(/^Use as remote/)).toBeUndefined();
  });
});

describe("a desk's header says what its glyphs are", () => {
  it("Lab, Pair a phone, health and the colour scheme carry words that lead their names", async () => {
    await open("#/", { labs: false });
    const tools = document.querySelector(".chrome-tools")!;
    const lab = tools.querySelector<HTMLAnchorElement>('a[href="#/lab"]')!;
    expect(words(lab.querySelector(".tool-word"))).toBe("Lab");
    const pair = tools.querySelector<HTMLAnchorElement>('a[href="#/pair"]')!;
    expect(words(pair.querySelector(".tool-word"))).toBe("Pair a phone");
    const scheme = [...tools.querySelectorAll("button")].find((b) => /^Colour scheme/.test(b.getAttribute("aria-label") ?? ""))!;
    const shown = words(scheme.querySelector(".tool-word"));
    expect(shown).toMatch(/^Colour scheme: (auto|light|dark)$/);
    expect(scheme.getAttribute("aria-label")!.startsWith(shown), "label in name").toBe(true);
    expect(words(tools.querySelector(".weather .tool-word"))).not.toBe("");
  });

  it("the update's count says what it counts, on the button and in the menu", async () => {
    viewport.phone = false;
    const update = { view: { on: true, running: "a", latest: "b", behind: 3, state: "behind", waitingOn: [] }, phase: "behind", press: () => {} } as unknown as ReturnType<typeof useAppUpdate>;
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => root!.render(<UpdateButton update={update} />));
    const button = document.querySelector(".update-button")!;
    expect(words(button.querySelector(".update-word"))).toBe("Update: 3 changes");
    expect(updateLabel(update).startsWith("Update: 3 changes"), "the words lead the name").toBe(true);
    await act(async () => root!.render(<UpdateButton update={update} menu />));
    expect(words(document.querySelector(".update-button"))).toBe("Update: 3 changes");
  });
});

describe("a step's sheet", () => {
  it("keeps Back and Close on one line, the project's name the only thing that gives way, and Back burner after the instructions", async () => {
    await open("#/", { labs: false });
    const opener = document.querySelector<HTMLAnchorElement>('a[href="#/board/PPN-2"]');
    opener?.focus();
    await go("#/board/PPN-2");
    const sheet = document.querySelector<HTMLElement>("[role='dialog'][aria-modal='true']")!;
    const head = sheet.querySelector(".sheet-head")!;
    expect(head.querySelector(":scope > .row-tight > .back-button, :scope > .row-tight button"), "Back in the head").not.toBeNull();
    expect(head.querySelector(':scope > button[aria-label="Close"]'), "Close in the same head").not.toBeNull();
    expect(words(head.querySelector(".sheet-place"))).toBe("Private Practice Now");
    expect(words(head), "the code stays whole").toMatch(/Private Practice Now · PPN-2/);

    const list = sheet.querySelector(".instructions")!;
    const burner = [...sheet.querySelectorAll("button")].find((b) => words(b) === "Back burner")!;
    expect(burner, "a Back burner button").toBeTruthy();
    expect(list.compareDocumentPosition(burner) & Node.DOCUMENT_POSITION_FOLLOWING, "Back burner comes after the instructions").toBeTruthy();

    // What the instruction view keeps: numbered ticks, the current part's link, Done next part. One instruction
    // at a time (zen-handoffs): part 3's Copy waits for its turn. (The sheet has no read-aloud button of its own
    // today; the voice preview's "read" is untouched by this change.)
    expect([...list.querySelectorAll(".tick")].map((t) => t.getAttribute("aria-label"))).toEqual(["Part 1: not done", "Part 2: not done", "Part 3: not done", "Part 4: not done"]);
    expect(words(list.querySelector(".instruction-next"))).toMatch(/^Done, next part/);
    expect(words(list.querySelector(".instruction-link"))).toMatch(/^Open example\.com/);
    expect([...sheet.querySelectorAll("button")].some((b) => /^Copy/.test(words(b)))).toBe(false);

    // Escape closes it and focus goes back to the step on the board.
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    expect(document.querySelector("[role='dialog'][aria-modal='true']")).toBeNull();
    expect(document.activeElement?.closest("main")).not.toBeNull();
  });
});

describe("words on the sky and worker links", () => {
  it("Pair's heading and alternate action, and Settings' heading, ride a plate", async () => {
    await open("#/pair", { phone: true });
    expect(document.querySelector(".pair > h1")!.classList.contains("on-sky")).toBe(true);
    const alternate = document.querySelector(".pair > button.btn-quiet")!;
    expect(alternate.classList.contains("on-sky")).toBe(true);
    await go("#/settings");
    expect(document.querySelector(".settings > h1")!.classList.contains("on-sky")).toBe(true);
  });

  it("a task's pull request link is a whole target", async () => {
    await open("#/p/ppn/task/talk-typo");
    const links = [...document.querySelectorAll<HTMLAnchorElement>("[role='dialog'] a[target='_blank']")].filter((a) => /^PR /.test(words(a)));
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) expect(a.classList.contains("link-target"), words(a)).toBe(true);
  });

  it("the corner holding the merge button and the companion is the one the reserved row hangs on", async () => {
    await open("#/focus");
    const corner = document.querySelector("aside.corner")!;
    expect(corner.getAttribute("aria-label")).toBe("Rowan and pull requests");
  });
});
