/** Arrange a page and Add to your site (docs/design/lab-site/README.md, section 6), drawn in jsdom over the fixture site. */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AddScreen, Arrange, BorrowedRow, SitePlays } from "../views/LabSite.tsx";
import { fixtureLabSite } from "../client/labSite.ts";
import type { LabSiteView, SiteChange, SiteLayout } from "../contract/labSite.ts";

let root: Root | null = null;

it("shows approximate weekly totals and their sources, or says why there are no numbers", async () => {
  const view = await fixtureLabSite().open();
  document.body.innerHTML = '<div id="root"></div>';
  const el = document.getElementById("root")!;
  root = createRoot(el);
  const sent: SiteChange[] = [];
  const draw = (plays: LabSiteView["plays"]) => act(async () => root!.render(
    <SitePlays view={{ ...view, publicAddress: "https://maker.test/", plays }} busy={false} change={async (c) => (sent.push(c), false)} />
  ));
  await draw([
    { piece: "hello", host: "borrower.test", plays: 2, seconds: 90, newcomers: 2 },
    { piece: "hello", host: "maker.test", plays: 1, seconds: 30, newcomers: 0 }
  ]);
  expect(el.textContent).toContain("Approximate plays and minutes since Monday (UTC).");
  expect(el.textContent).toContain("Hello, Lab3 plays, 2 new players, 2 minutes");
  expect(el.textContent).toContain("borrower.test · 2 plays, 2 new players, 1.5 minutes");
  expect(el.textContent).toContain("maker.test · 1 play, 0.5 minutes");
  await draw([]);
  expect(el.textContent).toContain("No plays this week.");
  await draw(null);
  expect(el.textContent).toContain("Couldn't read this week's plays.");
  await draw("publish");
  expect(el.textContent).toContain("Play counts start after you publish an update.");
  expect(el.textContent).not.toContain("Couldn't read");
  await draw(undefined);
  expect(el.textContent).toContain("Reopen Your site to read this week's plays.");
  await act(async () => document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Show visitors what\'s hot"]')!.click());
  expect(sent).toEqual([{ op: "hot", hot: false }]);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

async function draw(layout: SiteLayout) {
  const client = fixtureLabSite();
  const start = await client.open();
  const sent: SiteChange[] = [];
  const laid = (v: LabSiteView) => ({ ...v, pages: v.pages.map((p) => (p.id === "front" ? { ...p, layout } : p)) });
  function Host({ screen }: { screen: "arrange" | "add" }) {
    const [view, setView] = useState<LabSiteView>(laid(start));
    const [undo, setUndo] = useState<SiteChange | null>(null);
    const [words, setWords] = useState("");
    // Iris needs the host: on fixtures her change fails, as when she can't answer.
    const change = async (c: SiteChange) => {
      sent.push(c);
      if (c.op === "ask") return false;
      const r = await client.change(c);
      setView(laid(r.view));
      setUndo(r.undo ?? null);
      return r;
    };
    return screen === "arrange" ? <Arrange view={view} pageId="front" busy={false} change={change} undo={undo} words={words} setWords={setWords} /> : <AddScreen view={view} busy={false} change={change} />;
  }
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  return { sent, show: (screen: "arrange" | "add") => act(async () => root!.render(<Host screen={screen} />)) };
}
const buttons = (within: Element) => [...within.querySelectorAll("button")].map((b) => b.textContent);
const toolbar = () => document.querySelector('[role="toolbar"]')!;
const piece = (title: RegExp) => [...document.querySelectorAll<HTMLButtonElement>(".arrange-piece")].find((b) => title.test(b.getAttribute("aria-label") ?? ""))!;
const press = (b: HTMLElement) => act(async () => b.click());
const type = (el: HTMLTextAreaElement | HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("Arrange a page", () => {
  it.each([
    ["front", ["Small", "Medium", "Large", "Earlier", "Later", "Take off", "Undo"]],
    ["wall", ["Small", "Medium", "Large", "Earlier", "Later", "Take off", "Undo"]],
    ["gallery", ["Earlier", "Later", "Take off", "Undo"]],
    ["feed", ["Take off", "Undo"]]
  ] as const)("a %s offers only %j for a tapped piece", async (layout, offered) => {
    const ui = await draw(layout);
    await ui.show("arrange");
    expect(buttons(toolbar())).toEqual(offered);
    expect([...toolbar().querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    expect(toolbar().getAttribute("aria-label")).toBe("Tap a piece to change it");
    const hello = piece(/^Hello, Lab/);
    expect(hello.tagName).toBe("BUTTON");
    await press(hello);
    expect(hello.getAttribute("aria-pressed")).toBe("true");
    expect(toolbar().getAttribute("aria-label")).toBe("Change Hello, Lab");
    expect([...toolbar().querySelectorAll("button")].find((b) => b.textContent === "Take off")!.disabled).toBe(false);
  });

  it("changes size and order, takes a piece off, Undo sends the earlier places back, and a tap changes the look", async () => {
    const ui = await draw("front");
    await ui.show("arrange");
    expect(piece(/^Hello, Lab/).getAttribute("aria-label")).toBe("Hello, Lab, large, 1 of 2");
    await press(piece(/^Kite flyer/));
    const tool = (name: string) => [...toolbar().querySelectorAll("button")].find((b) => b.textContent === name)!;
    expect(tool("Later").disabled).toBe(true);
    await press(tool("Medium"));
    expect(ui.sent.at(-1)).toEqual({ op: "arrange", page: "front", places: [{ piece: "hello", size: "large" }, { piece: "kite-flyer", size: "medium" }] });
    await press(tool("Earlier"));
    expect(piece(/^Kite flyer/).getAttribute("aria-label")).toBe("Kite flyer, medium, 1 of 2");
    await press(tool("Take off"));
    expect(document.querySelectorAll(".arrange-piece")).toHaveLength(1);
    expect(buttons(document.querySelector('[aria-label="Shown pieces not on this page"]')!)).toEqual(["Put on this page"]);
    await press(tool("Undo"));
    expect(ui.sent.at(-1)).toEqual({ op: "arrange", page: "front", places: [{ piece: "kite-flyer", size: "medium" }, { piece: "hello", size: "large" }] });
    expect(document.querySelectorAll(".arrange-piece")).toHaveLength(2);
    // The page is drawn in the site's look, which a tap changes.
    expect(document.querySelector<HTMLElement>(".arrange-page")!.style.getPropertyValue("--l-paper")).toBe((await fixtureLabSite().open()).look.colors.paper);
    await press([...document.querySelectorAll<HTMLButtonElement>('[aria-label="Look"] button')].find((b) => b.textContent === "Night")!);
    expect(ui.sent.at(-1)).toEqual({ op: "arrange", look: "night" });
    expect(document.querySelector<HTMLElement>(".arrange-page")!.dataset.scheme).toBe("dark");
  });

  it("keeps the words in the box when Iris can't answer, and says tapping still works", async () => {
    const ui = await draw("front");
    await ui.show("arrange");
    expect(document.body.textContent).toContain("Iris isn't on this host, so your words wait here; tapping still works.");
    const box = document.querySelector<HTMLTextAreaElement>("textarea")!;
    await type(box, "Make the kites big");
    await press([...document.querySelectorAll("button")].find((b) => b.textContent === "Ask Iris")!);
    expect(ui.sent.at(-1)).toEqual({ op: "ask", page: "front", words: "Make the kites big" });
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Make the kites big");
  });
});

describe("Add to your site", () => {
  it("takes an address or a post in one box, then lists the Lab's hidden experiments with Add", async () => {
    const ui = await draw("front");
    await ui.show("add");
    const box = document.querySelector<HTMLTextAreaElement>("textarea")!;
    const submit = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await type(box, "https://kites.example/shop");
    expect(submit().textContent).toBe("Add");
    await press(submit());
    expect(ui.sent.slice(-2)).toEqual([{ op: "read-site", address: "https://kites.example/shop" }, { op: "add-link", address: "https://kites.example/shop" }]);
    const link = document.querySelector<HTMLAnchorElement>('a[href="https://kites.example/shop"]')!;
    expect(link.target).toBe("_blank");
    await type(document.querySelector<HTMLTextAreaElement>("textarea")!, "The wind is up.");
    expect(submit().textContent).toBe("Add the post");
    await press(submit());
    expect(ui.sent.at(-1)).toEqual({ op: "add-post", words: "The wind is up." });
    expect(document.querySelector("#site-posts-head")!.textContent).toBe("Posts, newest first");
    expect(buttons(document.querySelector('[aria-labelledby="site-hidden-head"]')!)).toEqual(["Add"]);
    await press(document.querySelector<HTMLButtonElement>('[aria-label="Add Tide clock"]')!);
    expect(ui.sent.at(-1)).toEqual({ op: "show", piece: "tide-clock", shown: true });
  });

  it("lists another Arcadia site's pieces after saying they keep running from the maker's site, which can change or take them down", async () => {
    const ui = await draw("front");
    await ui.show("add");
    await type(document.querySelector<HTMLTextAreaElement>("textarea")!, "https://juniper.example/");
    await press(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    expect(ui.sent.at(-1)).toEqual({ op: "read-site", address: "https://juniper.example/" });
    const list = document.querySelector('[aria-labelledby="site-borrow-head"]')!;
    const note = list.querySelector('[role="note"]')!;
    expect(note.textContent).toBe("A piece you add from here keeps running from juniper.example, made by Juniper, with their name and link. Juniper can change it or take it down at any time; if they do, it leaves your site by itself.");
    const add = list.querySelector<HTMLButtonElement>('[aria-label="Add Pocket Comet by Juniper"]')!;
    // The operator reads it before the Add button, in reading order.
    expect(note.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await press(add);
    expect(ui.sent.at(-1)).toEqual({ op: "borrow", address: "https://juniper.example/", piece: "comet" });
    expect(document.querySelector('[aria-labelledby="site-borrow-head"]')).toBeNull();
  });

  it("adds the address it read as a link, and drops the list when the box changes", async () => {
    const ui = await draw("front");
    await ui.show("add");
    const box = () => document.querySelector<HTMLTextAreaElement>("textarea")!;
    const list = () => document.querySelector('[aria-labelledby="site-borrow-head"]');
    await type(box(), "https://juniper.example/");
    await press(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    expect(list()).not.toBeNull();
    await type(box(), "https://kites.example/shop");
    expect(list()).toBeNull();
    await type(box(), "https://juniper.example/");
    await press(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await press([...list()!.querySelectorAll("button")].find((b) => b.textContent === "Add it as a link instead")!);
    expect(ui.sent.at(-1)).toEqual({ op: "add-link", address: "https://juniper.example/" });
  });

  it("still tries an address as a link when its list can't be read", async () => {
    const sent: SiteChange[] = [];
    const view = await fixtureLabSite().open();
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => root!.render(<AddScreen view={view} busy={false} change={async (c) => (sent.push(c), false)} />));
    await type(document.querySelector<HTMLTextAreaElement>("textarea")!, "https://kites.example/shop");
    await press(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    expect(sent.map((c) => c.op)).toEqual(["read-site", "add-link"]);
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("https://kites.example/shop");
  });

  it("gives the same piece borrowed twice its own name each time, so taking one off leaves the other", async () => {
    const client = fixtureLabSite();
    await client.change({ op: "borrow", address: "https://juniper.example/", piece: "comet" });
    const second = await client.change({ op: "borrow", address: "https://juniper.example/", piece: "comet" });
    const { view } = await client.change(second.undo!);
    expect(view.pieces.filter((p) => p.kind === "borrowed" && p.title === "Pocket Comet")).toHaveLength(1);
  });

  it("still draws a borrowed piece whose saved address is broken, so it can be taken off", async () => {
    const piece = { id: "comet", kind: "borrowed" as const, title: "Pocket Comet", shown: true, embed: true, status: "live" as const, cover: null, line: null, date: null, words: null, address: "not an address", maker: "Juniper" };
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => root!.render(<ul><BorrowedRow piece={piece} busy={false} change={async () => false} /></ul>));
    expect(document.body.textContent).toContain("running from its maker's site");
  });

  it("names a borrowed piece's maker and where it runs, and hides it in one tap", async () => {
    const sent: SiteChange[] = [];
    const piece = { id: "comet", kind: "borrowed" as const, title: "<b>Pocket Comet</b>", shown: true, embed: true, status: "live" as const, cover: null, line: null, date: null, words: null, address: "https://juniper.example/comet/", maker: "Juniper" };
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => root!.render(<ul><BorrowedRow piece={piece} busy={false} change={async (c) => (sent.push(c), false)} /></ul>));
    expect(document.body.textContent).toContain("By Juniper, running from juniper.example. On your site");
    expect(document.querySelector("b")).toBeNull();
    await press(document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="<b>Pocket Comet</b> on your site"]')!);
    expect(sent).toEqual([{ op: "show", piece: "comet", shown: false }]);
  });
});
