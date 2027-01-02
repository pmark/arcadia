/**
 * The portfolio's Settings view (docs/design/settings/README.md §4.2, §5):
 * the settings every project shares show and save through the host's loop
 * (updatePortfolioSettings), each row has its own link, and other screens
 * (Projects, a project's Settings, a refusal naming a rail) link to them.
 */
import "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { OperatorSource } from "../contract/operator.ts";
import { fieldDomId, PORTFOLIO_FIELDS, PORTFOLIO_ROWS, portfolioSettingsHref, rowDomId, settingsHref } from "../design/settingsRows.ts";
import { PORTFOLIO_LABEL } from "../views/PortfolioSettings.tsx";
import { SettingsFix } from "../components/SettingsFix.tsx";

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

const row = (id: string) => document.getElementById(rowDomId(id))!;
const line = (id: string) => row(id).querySelector<HTMLButtonElement>(".settings-line")!;
const click = (el: Element) => act(() => (el as HTMLElement).click());
function type(el: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Save, read the change back, then Yes. Returns the read-back lines. */
async function saveRow(id: string): Promise<string[]> {
  const body = row(id);
  click([...body.querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!);
  await tick();
  const lines = [...body.querySelectorAll(".settings-readback li")].map((li) => li.textContent ?? "");
  const yes = body.querySelector<HTMLButtonElement>("[data-confirm]");
  expect(yes).toBeTruthy();
  click(yes!);
  await settle();
  return lines;
}

describe("the portfolio's Settings view", () => {
  it("shows every shared row closed, each with its value", async () => {
    const source = createFixtureSource();
    await draw(source, "#/settings");
    expect(document.querySelector("h1")?.textContent).toBe("Settings shared by every project");
    for (const id of PORTFOLIO_ROWS) {
      expect(line(id).getAttribute("aria-expanded")).toBe("false");
      expect(line(id).textContent).toContain(PORTFOLIO_LABEL[id]);
    }
    expect(line("autopilot").textContent).toContain("Off");
    expect(line("push").textContent).toContain("ntfy off · Discord on · Pushover off");
    expect(line("digest").textContent).toContain("once an hour");
    expect(line("app-link").textContent).toContain("Not set");
    expect(line("digest").textContent).toBe("Ping at most, once an hour, quiet at night, shared by every project.");
  });

  it("gives every row and field its own link, which opens that row and focuses that field", async () => {
    const source = createFixtureSource();
    for (const id of PORTFOLIO_ROWS) {
      await draw(source, portfolioSettingsHref(id));
      expect(line(id).getAttribute("aria-expanded")).toBe("true");
      for (const other of PORTFOLIO_ROWS.filter((o) => o !== id)) expect(line(other).getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement?.id).toBe(fieldDomId(id, PORTFOLIO_FIELDS[id][0]));
      expect(row(id).querySelector(".settings-link")!.getAttribute("href")).toBe(portfolioSettingsHref(id));
    }
    await draw(source, portfolioSettingsHref("push", "discord"));
    expect(document.activeElement?.id).toBe(fieldDomId("push", "discord"));
    await draw(source, "#/settings/colour");
    expect(document.querySelector(".settings-gone")?.textContent).toBe("That setting isn't here any more.");
  });

  it("turns coding agents on, puts one first or has them take turns, and says why one can't take work", async () => {
    const source = createFixtureSource();
    const update = vi.spyOn(source, "updatePortfolioSettings");
    await draw(source, "#/settings");
    expect(line("agents").textContent).toContain("Claude Code only");

    await draw(source, portfolioSettingsHref("agents"));
    expect(row("agents").textContent).toContain("Rowan’s chat tries enabled Claude Code and Codex agents in order.");
    expect(row("agents").textContent).toContain("Independent pull request reviews use a separate reviewer.");
    const input = (text: string) => [...row("agents").querySelectorAll<HTMLInputElement>("input")].find((i) => i.parentElement?.textContent?.trim().startsWith(text))!;
    expect(row("agents").querySelectorAll("input[type=radio]")).toHaveLength(0);
    click(input("Codex"));
    click(input("Codex first"));
    expect(await saveRow("agents")).toEqual(["Coding agents: Claude Code only → Codex first, then Claude Code"]);
    expect(update).toHaveBeenLastCalledWith({ agents: { order: ["codex", "claude"], split: "in-order" } });

    await draw(source, portfolioSettingsHref("agents"));
    click(input("Take turns"));
    expect(await saveRow("agents")).toEqual(["Coding agents: Codex first, then Claude Code → Codex and Claude Code take turns"]);

    const shown = await source.portfolioSettings!();
    const agents = { ...shown.agents!, available: [{ id: "claude", label: "Claude Code", problem: null, limitedUntil: "2026-12-17T04:00:00.000Z" }, { id: "codex", label: "Codex", problem: "This Codex is too old.", limitedUntil: null }] };
    vi.spyOn(source, "portfolioSettings").mockResolvedValue({ ...shown, agents });
    await draw(source, portfolioSettingsHref("agents"));
    expect(line("agents").textContent).toContain("This Codex is too old.");
    expect(row("agents").textContent).toContain("Claude Code is out of usage until");
  });

  it("sets each agent's model and effort for new tasks and for Rowan, unset being its own default", async () => {
    const source = createFixtureSource();
    const update = vi.spyOn(source, "updatePortfolioSettings");
    await draw(source, "#/settings");
    expect(line("models").textContent).toContain("Each agent's own default");

    await draw(source, portfolioSettingsHref("models"));
    const select = (label: string) => row("models").querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    const choose = (label: string, value: string) =>
      act(() => {
        const el = select(label);
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    // Each agent offers only its own models and efforts.
    expect([...select("Codex model for New tasks").options].map((o) => o.value)).toEqual(["", "gpt-6-luna", "gpt-5.6-terra", "gpt-6.1-sol"]);
    expect([...select("Claude Code effort for Rowan").options].map((o) => o.value)).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
    expect(select("Claude Code model for New tasks").options[1].textContent).toBe("haiku (light)");
    choose("Claude Code model for New tasks", "sonnet");
    choose("Claude Code effort for New tasks", "high");
    choose("Claude Code model for Rowan", "opus");
    choose("Codex effort for New tasks", "low");
    expect(await saveRow("models")).toEqual([
      "Claude Code, new tasks: its own default → sonnet, high effort",
      "Claude Code, Rowan: its own default → opus",
      "Codex, new tasks: its own default → its own default model, low effort"
    ]);
    expect(line("models").textContent).toContain("Claude Code: sonnet, high effort; Rowan on opus · Codex: low effort");
    expect(update).toHaveBeenLastCalledWith({ agents: { order: ["claude"], split: "in-order", models: { claude: { tasks: { model: "sonnet", effort: "high" }, rowan: { model: "opus" } }, codex: { tasks: { effort: "low" } } } } });

    // Back to the agent's own default.
    await draw(source, portfolioSettingsHref("models"));
    for (const label of ["Claude Code model for New tasks", "Claude Code effort for New tasks", "Claude Code model for Rowan", "Codex effort for New tasks"]) choose(label, "");
    await saveRow("models");
    expect(update).toHaveBeenLastCalledWith({ agents: { order: ["claude"], split: "in-order", models: null } });
    expect(line("models").textContent).toContain("Each agent's own default");
  });

  it("turns triage off from shared Settings and restores it with Undo", async () => {
    const source = createFixtureSource();
    const update = vi.spyOn(source, "updatePortfolioSettings");
    await draw(source, portfolioSettingsHref("triage"));
    const toggle = row("triage").querySelector<HTMLInputElement>("input[type=checkbox]")!;
    expect(toggle.checked).toBe(true);
    click(toggle);
    expect(await saveRow("triage")).toEqual(["Triage: On → Off"]);
    expect(update).toHaveBeenLastCalledWith({ triage: false });
    expect(line("triage").textContent).toContain("Off");
    click([...row("triage").querySelectorAll("button")].find((b) => b.textContent === "Undo")!);
    await settle();
    expect(update).toHaveBeenLastCalledWith({ triage: true });
    expect((await source.portfolioSettings!()).triage).toBe(true);
  });

  it("makes agents' steps wait for a press from shared Settings", async () => {
    const source = createFixtureSource();
    await draw(source, portfolioSettingsHref("starts"));
    expect(line("starts").textContent).toContain("Start by themselves, except deploys");
    click(row("starts").querySelector<HTMLInputElement>("input[type=checkbox]")!);
    expect(await saveRow("starts")).toEqual(["Agents' steps: Start by themselves, except deploys → Wait for your press"]);
    expect((await source.portfolioSettings!()).startSteps).toBe(false);
  });

  it("chooses which news pings, one kind at a time", async () => {
    const source = createFixtureSource();
    await draw(source, portfolioSettingsHref("pings"));
    expect(line("pings").textContent).toContain("Only what needs me");
    const boxes = [...row("pings").querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    expect(boxes.map((box) => box.checked)).toEqual([true, true, true, true, true, false, false, false, false, false]);
    click(boxes[8]);
    expect(await saveRow("pings")).toEqual(["Work that finished: off → on"]);
    expect((await source.portfolioSettings!()).pings).toMatchObject({ merge: true, done: true, agents: false });
    expect(line("pings").textContent).toContain("6 of 10 kinds of news");
  });

  it("shows accepted standing rules and removes one from Settings", async () => {
    const rule = { id: "allow_test", label: "Deny · tail -n <files or words in its copy>", createdAt: "2026-12-27T00:00:00Z", project: null };
    let rules = [rule];
    const remove = vi.fn(async (id: string) => {
      rules = [];
      return { removed: id };
    });
    await draw({ ...createFixtureSource(), standingAllows: async () => rules, removeStandingAllow: remove }, "#/settings");
    const panel = document.querySelector('[aria-labelledby="standing-allows-title"]')!;
    expect(panel.textContent).toContain("Standing rules");
    expect(panel.textContent).toContain(rule.label);
    click(panel.querySelector("button")!);
    await settle();
    expect(remove).toHaveBeenCalledWith(rule.id);
    expect(panel.textContent).toContain("None yet.");
  });

  it("saves the digest window, the app address and the channels through updatePortfolioSettings, with Undo", async () => {
    const source = createFixtureSource();
    const update = vi.spyOn(source, "updatePortfolioSettings");

    await draw(source, portfolioSettingsHref("digest"));
    click([...row("digest").querySelectorAll<HTMLInputElement>("input[type=radio]")].find((r) => r.parentElement?.textContent?.includes("every 4 hours"))!);
    expect(await saveRow("digest")).toEqual(["Ping at most: once an hour → once every 4 hours"]);
    expect(update).toHaveBeenLastCalledWith({ digestEveryMinutes: 240 });
    expect(line("digest").textContent).toContain("once every 4 hours");
    click([...row("digest").querySelectorAll("button")].find((b) => b.textContent === "Undo")!);
    await settle();
    expect(update).toHaveBeenLastCalledWith({ digestEveryMinutes: 60 });
    expect((await source.portfolioSettings!()).digestEveryMinutes).toBe(60);

    await draw(source, portfolioSettingsHref("digest"));
    click(row("digest").querySelector<HTMLInputElement>("input[type=checkbox]")!);
    expect(await saveRow("digest")).toEqual(["Quiet at night: on → off"]);
    expect(update).toHaveBeenLastCalledWith({ quietNights: false });
    expect(line("digest").textContent).not.toContain("quiet at night");
    click([...row("digest").querySelectorAll("button")].find((b) => b.textContent === "Undo")!);
    await settle();
    expect(update).toHaveBeenLastCalledWith({ quietNights: true });

    await draw(source, portfolioSettingsHref("app-link"));
    type(document.getElementById(fieldDomId("app-link", "url")) as HTMLInputElement, "http://arcadia.local:5173");
    expect(await saveRow("app-link")).toEqual(["App address: none → http://arcadia.local:5173"]);
    expect(update).toHaveBeenLastCalledWith({ appUrl: "http://arcadia.local:5173" });
    expect(line("app-link").textContent).toContain("http://arcadia.local:5173");

    await draw(source, portfolioSettingsHref("push", "ntfy"));
    click(document.getElementById(fieldDomId("push", "ntfy"))!);
    click(document.getElementById(fieldDomId("push", "discord"))!);
    expect(await saveRow("push")).toEqual(["ntfy: off → on", "Discord: on → off"]);
    expect(update).toHaveBeenLastCalledWith({ ntfy: { enabled: true }, discord: { enabled: false } });
    // Turning ntfy on with no topic picks one on the host.
    expect((await source.portfolioSettings!()).push.ntfy.topic).toBeTruthy();
    expect(line("push").textContent).toContain("ntfy on · Discord off · Pushover off");
  });

  it("refuses in the row what the host refuses, and never asks for a key", async () => {
    const source = createFixtureSource();
    await draw(source, portfolioSettingsHref("push", "pushover"));
    expect(row("push").textContent).toContain("Key missing ✕. Add ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN to");
    expect(row("push").querySelector("input[type=password]")).toBeNull();
    click(document.getElementById(fieldDomId("push", "pushover"))!);
    click([...row("push").querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!);
    await tick();
    click(row("push").querySelector("[data-confirm]")!);
    await settle();
    expect(row("push").querySelector("[role=alert]")?.textContent).toMatch(/Pushover needs ARCADIA_PUSHOVER_USER/);
    expect((await source.portfolioSettings!()).push.pushover.enabled).toBe(false);
  });
});

describe("links to Settings from other screens", () => {
  it("Projects links to the shared settings", async () => {
    await draw(createFixtureSource(), "#/projects");
    expect([...document.querySelectorAll<HTMLAnchorElement>("a.tap-row")].find((a) => a.textContent === "Settings shared by every project")?.getAttribute("href")).toBe("#/settings");
    expect(document.querySelector<HTMLAnchorElement>('a[href="#/scheduled"]')?.textContent?.trim()).toBe("Scheduled work");
  });

  it("a project's Settings links up to the shared settings, and its push row to the channels", async () => {
    await draw(createFixtureSource(), settingsHref("ppn", "push"));
    expect(document.querySelector<HTMLAnchorElement>("a.settings-shared")?.getAttribute("href")).toBe("#/settings");
    const hrefs = [...row("push").querySelectorAll<HTMLAnchorElement>("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("#/settings/push");
  });

  it("a refusal naming a rail links to the one row that changes it", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
    await act(async () => root!.render(<SettingsFix slug="number-trek" message="daily cap reached (12 of 12 starts)" />));
    const link = document.querySelector<HTMLAnchorElement>("a.settings-fix")!;
    expect(link.getAttribute("href")).toBe("#/p/number-trek/settings/caps/starts");
    expect(link.textContent).toContain("Change the daily cap");
    await act(async () => root!.render(<SettingsFix slug="number-trek" message="Network down" />));
    expect(document.querySelector("a.settings-fix")).toBeNull();
  });

  it("a plan's Start that a rail holds back shows the fix link beside its note", async () => {
    const source = createFixtureSource();
    vi.spyOn(source, "startPlan").mockRejectedValue(new Error("daily cap reached (12 of 12 starts)"));
    await draw(source, "#/p/ppn/plan/notes-export");
    const start = [...document.querySelectorAll<HTMLButtonElement>(".plan-start button")][0];
    expect(start).toBeTruthy();
    click(start);
    await settle();
    expect(document.querySelector<HTMLAnchorElement>(".plan-note a.settings-fix")?.getAttribute("href")).toBe("#/p/ppn/settings/caps/starts");
  });

  it("says what the filing test sends before it sends anything, then shows the scores", async () => {
    const source = createFixtureSource();
    const start = vi.spyOn(source, "startFilingTest");
    const press = (text: string) => click([...row("filing").querySelectorAll("button")].find((b) => b.textContent === text)!);
    await draw(source, portfolioSettingsHref("filing"));
    press("Run the filing test");
    expect(row("filing").textContent).toContain("up to 100 of your past messages");
    expect(row("filing").textContent).toContain("Claude Haiku");
    expect(row("filing").textContent).toContain("the line you're on in each open step");
    expect(row("filing").textContent).toContain("messages you moved");
    expect(document.activeElement?.getAttribute("aria-describedby")).toBe("filing-test-sends");
    expect(start).not.toHaveBeenCalled();
    press("Not now");
    expect(start).not.toHaveBeenCalled();
    press("Run the filing test");
    press("Send and test");
    await settle();
    expect(start).toHaveBeenCalledTimes(1);
    expect(row("filing").textContent).toContain("Right project: 75% right, 1 wrong while sure, 9 it would ask about.");
    expect(row("filing").textContent).toContain("you'll still be asked");
  });
});
