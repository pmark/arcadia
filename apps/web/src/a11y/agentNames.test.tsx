/**
 * Settings › Agent names: the coordinator's id stays `rowan`, only its shown
 * name changes. A conversation and a task written before the rename read with
 * the new name, nothing stored is rewritten, and a second screen picks the
 * name up on its next refresh.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ConversationMessage, LoopPlan, LoopTask, OperatorSource } from "../contract/operator.ts";
import { fieldDomId, rowDomId } from "../design/settingsRows.ts";
import { coordinatorName, setPersonaNames } from "../contract/personaNames.ts";

const roots: Root[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = "";
  // The registry is the app's one module state: back to the shipped names.
  setPersonaNames([]);
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: () => string, ms = 10_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out. ${what()}`);
    await wait(40);
  }
}

const OLD_TASK = "task_0a1d0a1d0a";
const OLD_MESSAGE = "old-rowan-1";

/**
 * A fixture host with records from before the rename: a coordinator message
 * that names Rowan in its words (and quotes the operator saying it), and a
 * running task assigned to `rowan` in the conversation's plan.
 */
function hostWithOldRecords(): { source: OperatorSource; stored: () => Promise<{ message: ConversationMessage; task: LoopTask }> } {
  const base = createFixtureSource();
  const message: ConversationMessage = {
    id: OLD_MESSAGE,
    project: "ppn",
    at: "2026-12-10T05:59:00Z",
    from: { kind: "persona", persona: "rowan" },
    parts: [
      { kind: "text", text: "Rowan's crew started on it. You said “ask Rowan first”, so I did. See `rowan-off-ppn`." },
      { kind: "ref", ref: { kind: "task", id: OLD_TASK } }
    ]
  };
  const plan = (p: LoopPlan): LoopPlan => ({ ...p, id: "plan-old-convo", title: "From the conversation", source: { kind: "conversation" }, status: "paused" });
  const project = async (slug: string) => {
    const p = await base.project(slug);
    if (slug !== "ppn") return p;
    const like = p.tasks[0];
    const task: LoopTask = { ...like, id: OLD_TASK, planId: "plan-old-convo", title: "Split what Rowan planned into steps", persona: "rowan", status: "running", attempts: [], acceptance: ["Rowan lists the steps"] };
    return { ...p, plans: [...p.plans, plan(p.plans[0])], tasks: [...p.tasks, task] };
  };
  const source: OperatorSource = {
    ...base,
    project,
    conversation: async (slug, opts) => {
      const list = await base.conversation(slug, opts);
      return slug === "ppn" ? [...list, structuredClone(message)] : list;
    }
  };
  return {
    source,
    // What the host stores, read raw: never rewritten by a rename.
    stored: async () => ({ message: structuredClone(message), task: (await project("ppn")).tasks.find((t) => t.id === OLD_TASK)! })
  };
}

async function mount(source: OperatorSource, hash: string, pollMs = 0) {
  window.location.hash = hash;
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () =>
    root.render(
      <SourceProvider source={source} pollMs={pollMs}>
        <App labs />
      </SourceProvider>
    )
  );
  await wait(200);
  return el;
}

const oldBubble = (el: Element) => [...el.querySelectorAll(".msg")].find((m) => m.textContent?.includes("crew started on it"));
const oldRow = (el: Element) => [...el.querySelectorAll(".task-row")].find((r) => r.getAttribute("aria-label")?.includes("Split what"));

describe("Agent names in Settings", () => {
  it("renaming Rowan to Relay shows Relay on a conversation and a task written before, and rewrites nothing", async () => {
    const { source, stored } = hostWithOldRecords();
    const before = JSON.stringify(await stored());
    await source.updatePortfolioSettings!({ personaNames: { rowan: "Relay" } });

    const el = await mount(source, "#/p/ppn/history");
    await until(() => !!oldBubble(el) && !!oldRow(el), () => `${el.textContent?.slice(0, 600)} msgs ${el.querySelectorAll(".msg").length} rows ${el.querySelectorAll(".task-row").length}: ${[...el.querySelectorAll(".msg")].map((m) => m.textContent?.slice(0, 60)).join(" | ")}`);
    const bubble = oldBubble(el)!;
    // The header (insignia) and the words, outside quotes and code.
    expect(bubble.querySelector("[aria-label^='Relay, Coordinator']")).toBeTruthy();
    expect(bubble.textContent).toContain("Relay's crew started on it.");
    expect(bubble.textContent).toContain("“ask Rowan first”");
    expect(bubble.textContent).toContain("rowan-off-ppn");
    // The task: its assignee and its title.
    const row = oldRow(el)!;
    expect(row.getAttribute("aria-label")).toContain("Split what Relay planned into steps. Relay is working");
    expect(row.querySelector("[aria-label^='Relay, Coordinator']")).toBeTruthy();
    // Headers and notices: the corner landmark names the coordinator too.
    expect(el.querySelector("aside.corner")?.getAttribute("aria-label")).toBe("Relay and pull requests");
    expect(el.textContent).not.toMatch(/\bRowan's crew\b/);
    // Stored records are byte for byte as before; ids stay rowan.
    expect(JSON.stringify(await stored())).toBe(before);
    const people = await source.personas();
    expect(people.find((p) => p.id === "rowan")).toMatchObject({ id: "rowan", name: "Relay", defaultName: "Rowan" });
  });

  it("a second screen refreshes to the new name saved elsewhere", async () => {
    const { source } = hostWithOldRecords();
    const el = await mount(source, "#/p/ppn/history", 100);
    await until(() => !!oldBubble(el), () => "The old message didn't draw.");
    expect(oldBubble(el)!.querySelector("[aria-label^='Rowan, Coordinator']")).toBeTruthy();
    expect(oldBubble(el)!.textContent).toContain("Rowan's crew");

    // Another device saves the name: nothing in this screen's own realm changed it.
    await source.updatePortfolioSettings!({ personaNames: { rowan: "Relay" } });
    await until(
      () => !!oldBubble(el)?.querySelector("[aria-label^='Relay, Coordinator']") && !!oldBubble(el)?.textContent?.includes("Relay's crew"),
      () => `Still: ${oldBubble(el)?.textContent}`
    );
    expect(coordinatorName()).toBe("Relay");
    expect(el.querySelector("aside.corner")?.getAttribute("aria-label")).toBe("Relay and pull requests");
  });

  it("Settings › Agent names saves Relay with a read-back, and Undo goes back to Rowan", async () => {
    const source = createFixtureSource();
    const el = await mount(source, "#/settings/names/rowan");
    await until(() => !!document.getElementById(fieldDomId("names", "rowan")), () => "No Agent names row.");
    const row = document.getElementById(rowDomId("names"))!;
    const input = document.getElementById(fieldDomId("names", "rowan")) as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Relay");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => [...row.querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent === "Save")!.click());
    await wait(40);
    expect([...row.querySelectorAll(".settings-readback li")].map((li) => li.textContent)).toEqual(["Coordinator (Rowan): Rowan → Relay"]);
    act(() => row.querySelector<HTMLButtonElement>("[data-confirm]")!.click());
    await until(() => !!row.querySelector(".settings-saved"), () => "Not saved.");
    expect((await source.personas()).find((p) => p.id === "rowan")?.name).toBe("Relay");
    await until(() => row.querySelector(".settings-line")?.textContent?.includes("Rowan is Relay") ?? false, () => `Line: ${row.querySelector(".settings-line")?.textContent}`);

    act(() => [...row.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo")!.click());
    await until(() => !row.querySelector(".settings-line")?.textContent?.includes("Rowan is Relay"), () => "Undo didn't go back.");
    expect((await source.personas()).find((p) => p.id === "rowan")?.name).toBe("Rowan");
    expect(el).toBeTruthy();
  });

  it("refuses another agent's name", async () => {
    const source = createFixtureSource();
    await expect(source.updatePortfolioSettings!({ personaNames: { rowan: "Ellis" } })).rejects.toThrow(/another agent's name/);
  });
});
