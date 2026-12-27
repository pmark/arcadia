/**
 * A project's Settings view (docs/design/settings/README.md §4.1, §5): every
 * row shows its value and saves, Name included; each row and field has its
 * own link that opens it; and every save goes through the host's loop verbs
 * (renameProject, updateSettings, moveProject), never anything else.
 */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { OperatorSource } from "../contract/operator.ts";
import { fieldDomId, ROOM_ROWS, ROW_FIELDS, rowDomId, settingsHref } from "../design/settingsRows.ts";
import { ROW_LABEL } from "../views/Settings.tsx";
import { deriveBrand, STATUS_HUES } from "../design/brand.ts";
import { BRAND_SWATCHES } from "../contract/newProject.ts";
import { BRANDS } from "../fixtures/data.ts";

const PLUM = BRAND_SWATCHES.find((s) => s.name === "Plum")!.hex;
// PPN's designed room (design/rooms.ts): a custom accent and a drawn mark.
const PPN_ACCENT = BRANDS.ppn.accent;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick();
};

async function draw(source: OperatorSource, hash: string) {
  act(() => root?.unmount());
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App labs />
      </SourceProvider>
    );
  });
  await settle();
}

/** A fixture host whose every verb is watched, so a test can say which ones a save used. */
function watched() {
  const source = createFixtureSource();
  const calls: string[] = [];
  const spied = new Proxy(source, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(key));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    }
  });
  const writes = () => calls.filter((name) => !READS.has(name));
  return { source: spied, raw: source, calls, writes };
}
const READS = new Set(["weather", "portfolio", "project", "personas", "conversation", "threads", "cards", "loopSwitch", "docs", "designs", "velocity", "portfolioVelocity", "releases", "doc", "board", "digest", "brief", "seen", "learned", "learnedCount", "library", "outputs", "taskSession", "threadCorrections", "markThreadSeen", "appUpdate", "coordinatorStatus", "folders", "lab", "labs", "way", "workPriority"]);

const row = (id: string) => document.getElementById(rowDomId(id))!;
const line = (id: string) => row(id).querySelector<HTMLButtonElement>(".settings-line")!;

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = (el: Element) => act(() => (el as HTMLElement).click());

/** Save, read the change back, then Yes. Returns the read-back lines. */
async function saveRow(id: string): Promise<string[]> {
  const body = row(id);
  const save = [...body.querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!;
  expect(save).toBeTruthy();
  click(save);
  await tick();
  const lines = [...body.querySelectorAll(".settings-readback li")].map((li) => li.textContent ?? "");
  const yes = body.querySelector<HTMLButtonElement>("[data-confirm]")!;
  expect(yes).toBeTruthy();
  click(yes);
  await settle();
  return lines;
}

const SLUG = "ppn";

describe("a project's Settings view", () => {
  it("is one of the room's views and shows every listed row closed, each with its value", async () => {
    const { source } = watched();
    await draw(source, "#/p/ppn/docs");
    const views = [...document.querySelectorAll<HTMLAnchorElement>(".tabs a, .views-panel a")].map((a) => a.getAttribute("href"));
    expect(views).toContain(settingsHref(SLUG));
    await draw(source, settingsHref(SLUG));
    const project = await source.project(SLUG);
    expect(ROOM_ROWS).toEqual(["name", "instructions", "repository", "review", "push", "caps", "look", "icon", "links"]);
    for (const id of ROOM_ROWS) {
      expect(line(id).getAttribute("aria-expanded")).toBe("false");
      expect(line(id).textContent).toContain(ROW_LABEL[id]);
    }
    expect(line("name").textContent).toContain(project.title);
    expect(line("instructions").textContent).toContain("None");
    expect(line("repository").textContent).toContain(project.repoPath);
    expect(line("review").textContent).toContain("Automatic");
    expect(line("push").textContent).toContain("Follows the portfolio");
    expect(line("caps").textContent).toContain(`${project.settings.maxStartsPerDay} a day`);
    expect(line("look").textContent).toContain(`${PPN_ACCENT} accent, its drawn mark`);
    expect(line("icon").textContent).toContain("Automatic");
    expect(line("links").textContent).toContain("No links yet");
    // The accessible name carries the whole line and where the value comes from.
    expect(line("name").textContent).toBe(`Name, ${project.title}, set for this project.`);
    expect(line("push").textContent).toMatch(/follows the portfolio or the default\.$/);
  });

  it("gives every row and field its own link, which opens that row and focuses that field", async () => {
    const { source } = watched();
    for (const id of ROOM_ROWS) {
      await draw(source, settingsHref(SLUG, id));
      expect(line(id).getAttribute("aria-expanded")).toBe("true");
      for (const other of ROOM_ROWS.filter((o) => o !== id)) expect(line(other).getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement?.id).toBe(fieldDomId(id, ROW_FIELDS[id][0]));
      // The open row shows its own link, the same address.
      expect(row(id).querySelector(".settings-link")!.getAttribute("href")).toBe(settingsHref(SLUG, id));
    }
    await draw(source, settingsHref(SLUG, "caps", "starts"));
    expect(document.activeElement?.id).toBe(fieldDomId("caps", "starts"));
    // Links are stable strings other screens and pings can carry.
    expect(settingsHref("number-trek", "caps", "starts")).toBe("#/p/number-trek/settings/caps/starts");
    expect(settingsHref("number-trek", "name")).toBe("#/p/number-trek/settings/name");
  });

  it("says plainly when a link names a setting that isn't here", async () => {
    const { source } = watched();
    await draw(source, "#/p/ppn/settings/colour");
    expect(document.querySelector(".settings-gone")?.textContent).toBe("That setting isn't here any more.");
    for (const id of ROOM_ROWS) expect(line(id).getAttribute("aria-expanded")).toBe("false");
  });

  it("opening and closing a row replaces the address instead of adding history", async () => {
    const { source } = watched();
    await draw(source, settingsHref(SLUG));
    const before = window.history.length;
    click(line("review"));
    await tick();
    expect(window.location.hash).toBe(settingsHref(SLUG, "review"));
    click(line("review"));
    await tick();
    expect(window.location.hash).toBe(settingsHref(SLUG));
    expect(window.history.length).toBe(before);
  });

  it("saves Name through renameProject, after a read-back, with Undo", async () => {
    const { source, writes } = watched();
    await draw(source, settingsHref(SLUG, "name"));
    const before = (await source.project(SLUG)).title;
    type(document.getElementById(fieldDomId("name", "name")) as HTMLInputElement, "PPN Platform");
    expect(await saveRow("name")).toEqual([`Name: ${before} → PPN Platform`]);
    expect(writes()).toEqual(["renameProject"]);
    expect((await source.project(SLUG)).title).toBe("PPN Platform");
    expect(line("name").textContent).toContain("PPN Platform");
    const undo = [...row("name").querySelectorAll("button")].find((b) => b.textContent === "Undo")!;
    click(undo);
    await settle();
    expect((await source.project(SLUG)).title).toBe(before);
    expect(writes()).toEqual(["renameProject", "renameProject"]);
  });

  it("saves standing instructions, review skill, push channels and caps through updateSettings", async () => {
    const { source, writes, raw } = watched();
    const update = vi.spyOn(raw, "updateSettings");

    await draw(source, settingsHref(SLUG, "instructions"));
    type(document.getElementById(fieldDomId("instructions", "text")) as HTMLTextAreaElement, "Kid-friendly words.\nNo ads.");
    expect(await saveRow("instructions")).toEqual(["Standing instructions: none → Kid-friendly words. No ads."]);
    expect(update).toHaveBeenLastCalledWith(SLUG, { instructions: "Kid-friendly words.\nNo ads." });
    expect(line("instructions").textContent).toContain("Kid-friendly words.");

    await draw(source, settingsHref(SLUG, "review"));
    click(row("review").querySelectorAll<HTMLInputElement>("input[type=radio]")[1]);
    type(document.getElementById(fieldDomId("review", "skill")) as HTMLInputElement, "code-review");
    expect(await saveRow("review")).toEqual(["Review skill: auto → code-review"]);
    expect(update).toHaveBeenLastCalledWith(SLUG, { reviewSkill: "code-review" });
    expect(line("review").textContent).toContain("code-review");

    await draw(source, settingsHref(SLUG, "push"));
    click(row("push").querySelectorAll<HTMLInputElement>("input[type=radio]")[2]);
    await tick();
    click(document.getElementById(fieldDomId("push", "ntfy"))!);
    expect(await saveRow("push")).toEqual(["Push channels: Follows the portfolio → Only ntfy"]);
    expect(update).toHaveBeenLastCalledWith(SLUG, { push: ["ntfy"] });
    expect(line("push").textContent).toContain("Only ntfy");

    await draw(source, settingsHref(SLUG, "caps", "starts"));
    // The fixture's caps: 2 at once, 12 a day, 3 tries.
    type(document.getElementById(fieldDomId("caps", "starts")) as HTMLInputElement, "20");
    type(document.getElementById(fieldDomId("caps", "at-once")) as HTMLInputElement, "3");
    click(document.getElementById(fieldDomId("caps", "pause"))!);
    expect(await saveRow("caps")).toEqual(["At once: 2 → 3", "Starts a day: 12 → 20", "Paused: off → on"]);
    expect(update).toHaveBeenLastCalledWith(SLUG, { maxConcurrent: 3, maxStartsPerDay: 20, paused: true });
    expect(line("caps").textContent).toContain("3 at once · 20 a day · 3 tries · paused");

    expect(new Set(writes())).toEqual(new Set(["updateSettings"]));
  });

  it("takes the read-back away when a field changes after it, so Yes saves only what was read back", async () => {
    const { source, writes } = watched();
    await draw(source, settingsHref(SLUG, "name"));
    const input = document.getElementById(fieldDomId("name", "name")) as HTMLInputElement;
    type(input, "First try");
    click([...row("name").querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!);
    await tick();
    expect(row("name").querySelector("[data-confirm]")).not.toBeNull();
    type(input, "Second try");
    await tick();
    expect(row("name").querySelector("[data-confirm]")).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("refuses a caps value that isn't a whole number in the row, writing nothing", async () => {
    const { source, writes } = watched();
    await draw(source, settingsHref(SLUG, "caps", "tries"));
    type(document.getElementById(fieldDomId("caps", "tries")) as HTMLInputElement, "0");
    click([...row("caps").querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!);
    await tick();
    expect(row("caps").querySelector("[role=alert]")?.textContent).toBe("Tries per task must be a whole number of at least 1.");
    expect(writes()).toEqual([]);
  });

  it("saves the repository row through moveProject", async () => {
    const { source, writes, raw } = watched();
    const move = vi.spyOn(raw, "moveProject");
    await draw(source, settingsHref(SLUG, "repository", "index"));
    expect(document.activeElement?.id).toBe(fieldDomId("repository", "index"));
    type(document.getElementById(fieldDomId("repository", "index")) as HTMLInputElement, "docs/MEMORY.md");
    expect(await saveRow("repository")).toEqual(["Memory index: docs/INDEX.md → docs/MEMORY.md"]);
    expect(move).toHaveBeenLastCalledWith(SLUG, { memoryIndex: "docs/MEMORY.md" });
    expect(writes()).toEqual(["moveProject"]);
    expect(line("repository").textContent).toContain("docs/MEMORY.md");
  });

  it("saves Look through setTheme, after a read-back, and the room wears the new theme at once", async () => {
    const { source, writes, raw } = watched();
    const setTheme = vi.spyOn(raw, "setTheme");
    await draw(source, settingsHref(SLUG, "look"));
    expect(document.activeElement?.id).toBe(fieldDomId("look", "colour"));
    click(row("look").querySelector<HTMLInputElement>(`input[name=look-accent][value="${PLUM}"]`)!);
    click(row("look").querySelector<HTMLInputElement>('input[name=look-mark][value="🚀"]')!);
    await tick();
    // The preview is the room's header in the chosen theme.
    const preview = row("look").querySelector<HTMLElement>(".look-preview")!;
    expect(preview.style.getPropertyValue("--scope-accent-light")).toBe(deriveBrand({ accent: PLUM, tintAlpha: BRANDS.ppn.tintAlpha }).light["--scope-accent"]);
    expect(await saveRow("look")).toEqual([`Colour: ${PPN_ACCENT} → Plum`, "Mark: drawn mark → rocket"]);
    expect(setTheme).toHaveBeenLastCalledWith(SLUG, { accent: PLUM, mark: "🚀" });
    expect(writes()).toEqual(["setTheme"]);
    expect(line("look").textContent).toContain("🚀 Plum accent");
    // The room's frame (header and main) and its mark now carry the new theme.
    const frame = document.querySelector<HTMLElement>(".main[data-scope=project]")!;
    expect(frame.style.getPropertyValue("--scope-accent-light")).toBe(deriveBrand({ accent: PLUM, tintAlpha: BRANDS.ppn.tintAlpha }).light["--scope-accent"]);
    expect(frame.style.getPropertyValue("--scope-accent-dark")).toBe(deriveBrand({ accent: PLUM, tintAlpha: BRANDS.ppn.tintAlpha }).dark["--scope-accent"]);
    expect(document.querySelector(".chrome a.place[aria-current=page] .mark")?.textContent).toBe("🚀");
    // Undo puts the old look back.
    click([...row("look").querySelectorAll("button")].find((b) => b.textContent === "Undo")!);
    await settle();
    // Undo puts the drawn mark back too, and the room's sky stays throughout.
    expect(setTheme).toHaveBeenLastCalledWith(SLUG, { accent: PPN_ACCENT, mark: "drawn" });
    expect((await source.project(SLUG)).brand).toMatchObject({ accent: PPN_ACCENT, mark: BRANDS.ppn.mark, sky: BRANDS.ppn.sky });
  });

  it("warns when a picked colour sits near a status colour, and refuses a mark that isn't one emoji", async () => {
    const { source, writes } = watched();
    await draw(source, settingsHref(SLUG, "look", "mark"));
    expect(document.activeElement?.id).toBe(fieldDomId("look", "mark"));
    const well = row("look").querySelector<HTMLInputElement>("input[type=color]")!;
    type(well, STATUS_HUES.done);
    await tick();
    expect(row("look").textContent).toContain('close to the "done" status colour');
    type(row("look").querySelector<HTMLInputElement>(".mark-own")!, "ab");
    await tick();
    expect(row("look").querySelector("#look-mark-help")?.textContent).toBe("Just one emoji, please.");
    click([...row("look").querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!);
    await tick();
    expect(row("look").querySelector("[data-confirm]")).toBeNull();
    expect(writes()).toEqual([]);
  });
});
