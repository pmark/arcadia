/**
 * A Project's own app icon in the Operator app (components/Mark.tsx). The
 * fixture has a Project with an icon (Number Trek), one whose icon file is
 * broken (PPN) and ones with none (Rebuster). The icon shows in the mark's
 * own box once it loads; until then, and for good when it fails, the drawn
 * mark and colour stay, with no broken image and nothing changing size. The
 * name is said once: by the mark, or by the words beside a decorative one.
 */
import { viewport } from "./dom.ts";
import axe from "axe-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Mark, ProjectIconProvider } from "../components/Mark.tsx";
import type { Brand } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { ROOM_THEMES } from "../design/rooms.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

async function draw(node: React.ReactNode) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(node));
  await settle();
  return document.getElementById("root")!;
}

async function open(hash: string, phone = false) {
  viewport.phone = phone;
  window.location.hash = hash;
  return draw(
    <SourceProvider source={createFixtureSource()} pollMs={0}>
      <App />
    </SourceProvider>
  );
}

const fire = (img: Element, type: "load" | "error") => act(async () => void img.dispatchEvent(new Event(type)));
const BRAND: Brand = { ...ROOM_THEMES["number-trek"], name: "Number Trek", mark: { kind: "emoji", value: "🔢" } };

describe("one mark", () => {
  it("with an icon: the drawn mark stays until the icon loads, then the icon shows in the same box", async () => {
    const host = await draw(<Mark brand={BRAND} size="lg" fallback="Number Trek" icon="/icon.png" />);
    const mark = host.querySelector(".mark")!;
    expect(mark.getAttribute("role")).toBe("img");
    expect(mark.getAttribute("aria-label")).toBe("Number Trek");
    expect(mark.className).toBe("mark sz-lg");
    expect(mark.getAttribute("data-icon")).toBe("loading");
    expect(mark.textContent).toBe("🔢");
    const img = mark.querySelector("img")!;
    // The span names the Project; the picture adds nothing for a screen reader.
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("src")).toBe("/icon.png");
    await fire(img, "load");
    expect(mark.getAttribute("data-icon")).toBe("shown");
    expect(mark.className).toBe("mark sz-lg");
  });

  it("a broken icon leaves the drawn mark and no image at all", async () => {
    const host = await draw(<Mark brand={BRAND} size="md" fallback="Number Trek" icon="/broken.png" decorative />);
    const mark = host.querySelector(".mark")!;
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    await fire(mark.querySelector("img")!, "error");
    expect(mark.querySelector("img")).toBeNull();
    expect(mark.hasAttribute("data-icon")).toBe(false);
    expect(mark.className).toBe("mark sz-md");
    expect(mark.textContent).toBe("🔢");
  });

  it("with no icon, exactly the mark it always drew", async () => {
    const host = await draw(
      <>
        <Mark brand={BRAND} size="lg" fallback="Number Trek" project="numbertrek" />
        <Mark brand={null} size="lg" fallback="rebuster" />
      </>
    );
    const [a, b] = [...host.querySelectorAll(".mark")];
    expect(a.outerHTML).toBe('<span class="mark sz-lg" role="img" aria-label="Number Trek">🔢</span>');
    expect(b.outerHTML).toBe('<span class="mark sz-lg" role="img" aria-label="rebuster">R</span>');
  });

  it("finds a Project's icon by its slug, and an explicit none wins", async () => {
    const icons = new Map([["numbertrek", "/trek.png"]]);
    const host = await draw(
      <ProjectIconProvider icons={icons}>
        <Mark brand={BRAND} fallback="Number Trek" project="numbertrek" />
        <Mark brand={BRAND} fallback="Number Trek" project="numbertrek" icon={null} />
        <Mark brand={BRAND} fallback="Other" project="other" />
      </ProjectIconProvider>
    );
    expect([...host.querySelectorAll(".mark")].map((m) => m.querySelector("img")?.getAttribute("src") ?? null)).toEqual(["/trek.png", null, null]);
  });
});

describe("across the app", () => {
  const marks = (host: Element, label: RegExp) =>
    [...host.querySelectorAll(".mark")].filter((m) => label.test(m.getAttribute("aria-label") ?? m.closest("[aria-label]")?.getAttribute("aria-label") ?? m.parentElement?.textContent ?? ""));

  for (const phone of [false, true]) {
    it(`Projects and the Focus Board show Number Trek's icon, keep PPN's mark when its icon breaks and Rebuster's with none (${phone ? "phone" : "desk"})`, async () => {
      const host = await open(href({ name: "portfolio" }), phone);
      const tiles = [...host.querySelectorAll(".tile")];
      const tile = (name: RegExp) => tiles.find((t) => name.test(t.getAttribute("aria-label") ?? ""))!;
      const trek = tile(/NumberTrek/).querySelector(".mark")!;
      const ppn = tile(/Private Practice|PPN/).querySelector(".mark")!;
      const rebuster = tile(/Rebuster/).querySelector(".mark")!;
      expect(trek.querySelector("img")).not.toBeNull();
      expect(rebuster.querySelector("img")).toBeNull();
      // The tile's own label names the Project, so its mark stays silent.
      expect(trek.getAttribute("aria-hidden")).toBe("true");
      const ppnImg = ppn.querySelector("img")!;
      expect(ppnImg).not.toBeNull();
      await fire(ppnImg, "error");
      expect(ppn.querySelector("img")).toBeNull();
      expect(ppn.querySelector("svg, .mark-drawn") ?? ppn.textContent).toBeTruthy();

      const board = await open(href({ name: "board", step: null, home: "full" }), phone);
      const icons = [...board.querySelectorAll(".mark img")].map((i) => i.getAttribute("src") ?? "");
      expect(icons.length).toBeGreaterThan(0);
      expect(icons.every((src) => /\/projects\/(numbertrek|midi|ppn)\/icon/.test(src))).toBe(true);
      expect(marks(board, /Rebuster/).every((m) => !m.querySelector("img"))).toBe(true);
      const results = await axe.run(board, { rules: { "color-contrast": { enabled: false } } });
      expect(results.violations.filter((v) => /image|alt|aria/.test(v.id)), JSON.stringify(results.violations.map((v) => v.id))).toEqual([]);
    });
  }

  it("the Project page and its room head show its own icon, named once", async () => {
    const host = await open(href({ name: "project", slug: "numbertrek", tab: "map", sheet: null }));
    const head = host.querySelector(".project-head .mark")!;
    expect(head.getAttribute("role")).toBe("img");
    expect(head.getAttribute("aria-label")).toBeTruthy();
    expect(head.querySelector("img")?.getAttribute("src")).toMatch(/\/projects\/numbertrek\/icon/);
    const crumb = host.querySelector('.places a[aria-current="page"] .mark')!;
    expect(crumb.querySelector("img")?.getAttribute("src")).toMatch(/\/projects\/numbertrek\/icon/);
    const results = await axe.run(host.querySelector(".project-head")!, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it("Settings offers each icon found, a file of the operator's own, and none", async () => {
    const host = await open("#/p/numbertrek/settings/icon");
    const row = host.querySelector("#settings-row-icon")!;
    expect(row.textContent).toContain("App icon");
    const radios = [...row.querySelectorAll('input[type="radio"]')] as HTMLInputElement[];
    // Automatic, the two icons found, none.
    expect(radios).toHaveLength(4);
    expect(radios[0].checked).toBe(true);
    expect(row.textContent).toContain("public/favicon.svg");
    expect(row.querySelector("#settings-icon-path")).not.toBeNull();
    const results = await axe.run(row, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
