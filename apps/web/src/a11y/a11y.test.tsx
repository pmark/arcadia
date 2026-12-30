/**
 * Every screen navigable with VoiceOver: the whole app, drawn over the
 * fixtures in jsdom, at every place and with every sheet open.
 *
 * 1. Landmarks, headings and labels let VoiceOver reach every control: each
 *    place has a banner, a named navigation, one main and one h1; every
 *    control a screen reader can reach has a name and sits in a landmark or
 *    an open dialog; every dialog has a name and a heading.
 * 2. Focus moves into a sheet when it opens and back when it closes, and Tab
 *    stays inside an open sheet.
 * 3. axe checks run here and pass: no violations, and no rule that errored
 *    instead of running (jsdom has no layout, so colour contrast is the one
 *    rule off; brand.test.ts checks accent contrast).
 */
import { viewport } from "./dom.ts";
import { afterEach, beforeAll, chai, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { setUi } from "../client/ui.ts";
import { createFixtureSource } from "../fixtures/source.ts";

// Failures name every offending element in full.
chai.config.truncateThreshold = 0;

beforeAll(() => {
  axe.configure({
    // The app draws no icon fonts; with no canvas, axe must not try to measure them.
    checks: [{ id: "label-content-name-mismatch", options: { occurrenceThreshold: 0 } }]
  });
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  setUi({ switcher: false });
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

/** The app as the operator's browser draws it, at `hash`. */
async function open(hash: string, { labs = true, phone = false } = {}) {
  viewport.phone = phone;
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={createFixtureSource()} pollMs={0}>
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

async function key(k: string, opts: { shiftKey?: boolean; target?: Element } = {}) {
  const target = opts.target ?? document.activeElement ?? document.body;
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: !!opts.shiftKey, bubbles: true, cancelable: true })));
  await settle();
}

/**
 * Summary rows: one control that reads out a whole line of data (a project's
 * tile, a learning, a velocity line, the finished threads, an output). axe's label-in-name
 * check treats every visible character as the label, so a count or arrow drawn
 * beside the title fails it. For these, `labelLeads` checks instead that the
 * name holds the row's title word for word, which is what "tap <title>" in
 * Voice Control needs. Every other control gets axe's check as is.
 */
const SUMMARY_ROWS: [row: string, title: string][] = [
  ["a.tile", ".t-heading"],
  ["a.velocity-project", ".velocity-name"],
  ["a.velocity-home", ".t-heading"],
  ["button.learned-row", ".learned-text"],
  [".room-shipped-row > button.thread-open", ".room-shipped-titles"],
  ["a.output-row", ".output-name"]
];
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function labelLeads(): string[] {
  axe.setup(document);
  try {
    return SUMMARY_ROWS.flatMap(([row, title]) =>
      [...document.querySelectorAll(row)].flatMap((el) => {
        const name = words(tree.commons.text.accessibleTextVirtual(tree.utils.getNodeFromTree(el)));
        const shown = words(el.querySelector(title)?.textContent ?? "");
        return shown && name.includes(shown) ? [] : [`${row}: name "${name}" lacks its title "${shown}"`];
      })
    );
  } finally {
    axe.teardown();
  }
}

/** axe over the whole document: violations, and rules that errored rather than ran. */
async function audit() {
  const all = await axe.run(document, { rules: { "color-contrast": { enabled: false }, "label-content-name-mismatch": { enabled: false } } });
  const named = await axe.run({ include: [["body"]], exclude: SUMMARY_ROWS.map(([row]) => [row]) }, { runOnly: ["label-content-name-mismatch"] });
  const violations = [...all.violations, ...named.violations];
  const incomplete = [...all.incomplete, ...named.incomplete];
  const failed = violations.map((v) => `${v.id} (${v.help}): ${v.nodes.map((n) => `${n.target.join(" ")} = ${n.html.slice(0, 160)}`).join(" | ")}`);
  const errored = incomplete.filter((r) => r.nodes.some((n) => [...n.any, ...n.all, ...n.none].some((c) => c.id === "error-occurred"))).map((r) => r.id);
  return { failed: [...failed, ...labelLeads()], errored, passed: [...all.passes, ...named.passes].map((p) => p.id) };
}

/** A list that must be empty, failing with every item in full. */
const none = (items: string[], label?: string) => expect(items.join("\n"), label).toBe("");

const hidden = (el: Element) => !!el.closest("[aria-hidden='true'], [hidden], [inert]");
const CONTROLS = "a[href], button, input:not([type='hidden']), textarea, select, [tabindex]:not([tabindex='-1']), [role='button'], [role='link'], [role='tab'], [role='switch'], [role='option']";
const LANDMARK = "header, nav, main, aside, footer, form[aria-label], form[aria-labelledby], section[aria-label], section[aria-labelledby], [role='banner'], [role='navigation'], [role='main'], [role='complementary'], [role='contentinfo'], [role='region'], [role='search'], [role='dialog'], [role='alertdialog']";

/** axe's own accessibility-tree helpers (public at runtime, not in its typings). */
const tree = axe as unknown as {
  utils: { getNodeFromTree(el: Element): unknown };
  commons: { text: { accessibleTextVirtual(node: unknown): string }; dom: { isVisibleToScreenReaders(node: unknown): boolean } };
};

/** What VoiceOver can reach on the screen now: each control, its spoken name, and the landmark it is found under. */
function reachable() {
  axe.setup(document);
  try {
    return [...document.querySelectorAll(CONTROLS)]
      .filter((el) => !hidden(el) && tree.commons.dom.isVisibleToScreenReaders(tree.utils.getNodeFromTree(el)))
      .map((el) => {
        const node = tree.utils.getNodeFromTree(el);
        const name = node ? tree.commons.text.accessibleTextVirtual(node).trim() : "";
        return { el, name, landmark: el.closest(LANDMARK), what: el.outerHTML.slice(0, 120) };
      });
  } finally {
    axe.teardown();
  }
}

function structure() {
  const h1 = [...document.querySelectorAll("h1")].filter((h) => !hidden(h));
  return {
    banner: document.querySelectorAll("header.chrome").length,
    nav: [...document.querySelectorAll("nav")].filter((n) => n.getAttribute("aria-label")).length,
    main: document.querySelectorAll("main").length,
    h1: h1.map((h) => h.textContent?.trim() ?? "")
  };
}

/** Every place, and every sheet over one, a fixture operator can reach. */
const PLACES: { hash: string; dialog?: string }[] = [
  { hash: "#/" },
  { hash: "#/focus" },
  { hash: "#/focus/card/card-ppn-email" },
  { hash: "#/focus/PPN-2" },
  { hash: "#/board/PPN-2", dialog: "nightly cleanup" },
  { hash: "#/projects" },
  { hash: "#/new" },
  { hash: "#/learned" },
  { hash: "#/plugins" },
  { hash: "#/lab" },
  { hash: "#/lab/hello" },
  { hash: "#/lab/tide-clock" },
  { hash: "#/velocity" },
  { hash: "#/activity" },
  { hash: "#/remote" },
  { hash: "#/pair" },
  { hash: "#/p/ppn" },
  { hash: "#/p/ppn/docs" },
  { hash: "#/p/ppn/crew" },
  { hash: "#/p/ppn/learned" },
  { hash: "#/p/ppn/history" },
  { hash: "#/p/ppn/velocity" },
  { hash: "#/p/ppn/settings" },
  { hash: "#/p/ppn/settings/caps/starts" },
  { hash: "#/p/ppn/settings/push" },
  { hash: "#/p/ppn/settings/look" },
  { hash: "#/settings" },
  { hash: "#/settings/push/ntfy" },
  { hash: "#/settings/autopilot" },
  { hash: "#/p/ppn/task/talk-email", dialog: "task details" },
  { hash: "#/p/ppn/task/talk-email/session", dialog: "task session" },
  { hash: "#/p/ppn/plan/intake-v2", dialog: "plan details" },
  { hash: "#/p/ppn/plan/notes-export", dialog: "plan details" },
  { hash: "#/p/ppn/proposal/p-sms", dialog: "proposal details" },
  { hash: "#/p/ppn/doc/docs%2FINDEX.md", dialog: "doc details" },
  { hash: "#/p/ppn/thread/topic%3Ageneral", dialog: "General" },
  { hash: "#/p/ppn/card/card-ppn-email", dialog: "confirmation email" }
];

describe("landmarks, headings and labels let VoiceOver reach every control", () => {
  for (const { hash, dialog } of PLACES) {
    it(`${hash}: one banner, named navigation, one main, one h1; every control named and in a landmark`, async () => {
      await open(hash);
      const s = structure();
      expect(s.banner, "banner").toBe(1);
      expect(s.nav, "named navigation").toBeGreaterThanOrEqual(1);
      expect(s.main, "main").toBe(1);
      expect(s.h1, "one h1 names the place").toHaveLength(1);
      expect(s.h1[0]).not.toBe("");
      const controls = reachable();
      expect(controls.length).toBeGreaterThan(5);
      none(controls.filter((c) => !c.name).map((c) => c.what), "controls with no spoken name");
      none(controls.filter((c) => !c.landmark).map((c) => c.what), "controls outside every landmark");
      for (const d of document.querySelectorAll("[role='dialog']")) {
        const name = d.getAttribute("aria-label") ?? document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent ?? "";
        expect(name, "dialog name").not.toBe("");
        // A heading inside, so VoiceOver's rotor finds the sheet's title.
        expect(d.querySelector("h1, h2, h3, [role='heading']"), `${name}: a heading`).not.toBeNull();
      }
      if (dialog) {
        const open = [...document.querySelectorAll("[role='dialog'][aria-modal='true']")];
        expect(open.map((d) => d.getAttribute("aria-label") ?? document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent ?? "").join(" | ")).toContain(dialog);
      }
    });
  }

  it("the phone's header folds into one named menu whose items are all reachable", async () => {
    await open("#/p/ppn", { phone: true });
    const more = document.querySelector("button.more-button")!;
    expect(more.getAttribute("aria-label")).toMatch(/^More/);
    await press(more);
    expect(document.activeElement?.closest(".more-panel"), "focus moves into the menu").not.toBeNull();
    const inMenu = reachable().filter((c) => c.el.closest(".more-panel"));
    expect(inMenu.length).toBeGreaterThan(3);
    none(inMenu.filter((c) => !c.name).map((c) => c.what));
    none(inMenu.filter((c) => !c.landmark).map((c) => c.what));
  });
});

describe("focus moves into a sheet when it opens and back when it closes", () => {
  /** Focus `opener`, open what it opens, and return the open modal sheet. */
  async function openFrom(opener: HTMLElement) {
    opener.focus();
    expect(document.activeElement).toBe(opener);
    const target = opener.getAttribute("href");
    if (target?.startsWith("#")) await go(target);
    else await press(opener);
    const sheets = [...document.querySelectorAll<HTMLElement>("[role='dialog'][aria-modal='true']")];
    expect(sheets.length, "a modal sheet is open").toBeGreaterThan(0);
    const sheet = sheets[sheets.length - 1];
    expect(sheet.contains(document.activeElement), `focus is inside the sheet (it is on ${document.activeElement?.outerHTML.slice(0, 80)})`).toBe(true);
    return sheet;
  }

  it("a thread: opens from its row in the room, Escape puts focus back on the row", async () => {
    await open("#/p/ppn");
    // A card's thread: it still needs the operator after a look, so its row stays in the room.
    const row = document.querySelector<HTMLButtonElement>("button.thread-open[data-focus-key='card:card-ppn-icons']")!;
    const sheet = await openFrom(row);
    expect(sheet.getAttribute("aria-label")).toContain("site icons");
    await key("Escape");
    expect(document.querySelector("[role='dialog'][aria-modal='true']")).toBeNull();
    // The same thread's row (redrawn or not), not the top of the page.
    expect(document.activeElement?.getAttribute("data-focus-key")).toBe("card:card-ppn-icons");
  });

  it("all threads: focus goes to its search, and back to the All threads button", async () => {
    await open("#/p/ppn");
    const all = document.querySelector<HTMLButtonElement>("button.room-all")!;
    await openFrom(all);
    expect(document.activeElement?.id).toBe("threads-find");
    await key("Escape");
    expect(document.activeElement).toBe(document.querySelector("button.room-all"));
  });

  it("a doc: opens from the docs list and gives focus back to its link", async () => {
    await open("#/p/ppn/docs");
    const link = document.querySelector<HTMLAnchorElement>("a[href='#/p/ppn/doc/docs%2FINDEX.md']")!;
    const sheet = await openFrom(link);
    expect(sheet.getAttribute("aria-label")).toBe("doc details");
    await press(sheet.querySelector("button[aria-label='Close']")!);
    expect(document.querySelector("[role='dialog'][aria-modal='true']")).toBeNull();
    expect(document.activeElement?.getAttribute("href")).toBe("#/p/ppn/doc/docs%2FINDEX.md");
  });

  it("a board step: opens from Steps and gives focus back to that link", async () => {
    await open("#/focus");
    // Unfold the first project on the board; folded projects hide their steps.
    await press(document.querySelector("button.project-toggle")!);
    const steps = [...document.querySelectorAll<HTMLAnchorElement>("a.btn[href^='#/board/']")].find((a) => !a.closest("[hidden]"))!;
    const target = steps.getAttribute("href");
    const sheet = await openFrom(steps);
    expect(sheet.getAttribute("aria-labelledby")).toBe("step-title");
    await key("Escape");
    expect(document.querySelector("[role='dialog'][aria-modal='true']")).toBeNull();
    expect(document.activeElement?.getAttribute("href")).toBe(target);
  });

  it("the pull requests sheet: opens from the merge button and gives focus back to it", async () => {
    await open("#/p/ppn");
    const fab = document.querySelector<HTMLButtonElement>("button.merge-fab")!;
    // The button arrives (stops being inert) a moment after the page settles.
    for (let i = 0; i < 100 && fab.hasAttribute("inert"); i++) await tick();
    expect(fab.hasAttribute("inert")).toBe(false);
    const sheet = await openFrom(fab);
    expect(sheet.getAttribute("aria-labelledby")).toBe("merge-sheet-title");
    await press(sheet.querySelector("button[aria-label='Close']")!);
    expect(document.querySelector("[role='dialog'][aria-modal='true']")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("button.merge-fab"));
  });

  it("a sheet reached by a link from another place: focus lands on the place's heading, not the top of the page", async () => {
    await open("#/p/ppn/task/talk-email");
    expect(document.activeElement?.getAttribute("role")).toBe("dialog");
    await key("Escape");
    expect(document.querySelector("[role='dialog'][aria-modal='true']")).toBeNull();
    expect(document.activeElement?.tagName).toBe("H1");
    expect(document.activeElement?.closest("main")).not.toBeNull();
  });

  it("Tab and Shift-Tab stay inside an open sheet", async () => {
    await open("#/p/ppn/task/talk-email");
    const sheet = document.querySelector<HTMLElement>("[role='dialog'][aria-modal='true']")!;
    const { tabbables } = await import("../components/useSheetFocus.ts");
    const items = tabbables(sheet);
    expect(items.length).toBeGreaterThan(1);
    const [first, last] = [items[0], items[items.length - 1]];
    last.focus();
    await key("Tab");
    expect(document.activeElement).toBe(first);
    await key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(last);
    // Focus that wandered out (a click on the page behind) comes back in on the next Tab.
    document.querySelector<HTMLElement>("header.chrome a")!.focus();
    await key("Tab");
    expect(document.activeElement).toBe(first);
  });
});

describe("axe checks pass", () => {
  for (const { hash } of PLACES) {
    it(`${hash}: no violations, no rule skipped`, async () => {
      await open(hash);
      const r = await audit();
      none(r.failed);
      none(r.errored, "rules that errored instead of running");
      // The rules this task is about ran here, not just passed by absence.
      for (const rule of ["landmark-one-main", "page-has-heading-one", "region", "button-name", "link-name", "aria-dialog-name"]) {
        if (rule === "aria-dialog-name" && !document.querySelector("[role='dialog']")) continue;
        expect(r.passed, rule).toContain(rule);
      }
    });
  }

  it("with the voice preview off, the plain app passes too", async () => {
    for (const hash of ["#/", "#/projects", "#/p/ppn", "#/p/ppn/task/talk-email"]) {
      await open(hash, { labs: false });
      const r = await audit();
      none(r.failed, hash);
      none(r.errored, hash);
      act(() => root?.unmount());
    }
  });

  it("on a phone, with the More menu open, it passes", async () => {
    await open("#/p/ppn", { phone: true });
    await press(document.querySelector("button.more-button")!);
    const r = await audit();
    none(r.failed);
    none(r.errored);
  });

  it("once the pull requests button has arrived, it passes", async () => {
    await open("#/p/ppn");
    // The button arrives on a 1.2 s timer; audit it shown, not inert, every time.
    await act(() => new Promise((done) => setTimeout(done, 1300)));
    const fab = document.querySelector("button.merge-fab")!;
    expect(hidden(fab), "the button has arrived").toBe(false);
    const r = await audit();
    none(r.failed);
    none(r.errored);
  });

  it("with Go to and the pull requests sheet open, it passes", async () => {
    await open("#/p/ppn");
    await press(document.querySelector("button.merge-fab")!);
    let r = await audit();
    none(r.failed);
    await key("Escape");
    await act(async () => void setUi({ switcher: true }));
    await settle();
    expect(document.querySelector("[role='dialog'][aria-label='Go to']")).not.toBeNull();
    r = await audit();
    none(r.failed);
    none(r.errored);
  });
});
