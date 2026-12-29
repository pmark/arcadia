import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { draftClient } from "../client/drafts.ts";
import { SourceProvider } from "../client/data.tsx";
import type { DraftView } from "../contract/drafts.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { Focus } from "../views/Focus.tsx";

afterEach(() => vi.restoreAllMocks());

// Found on the operator's own board (M2 recheck, 2026-12-29): the board's button kept the idea without the step.
it("a Next: idea kept on an ordinary open step is linked to it and becomes its next action at once", async () => {
  const proto = window.HTMLDialogElement.prototype;
  const originals = ["showModal", "close"].map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
  Object.defineProperty(proto, "showModal", { configurable: true, writable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(proto, "close", { configurable: true, writable: true, value(this: HTMLDialogElement) { this.open = false; } });
  const base = createFixtureSource();
  const board = await base.board();
  const step = { ...board.steps.find((row) => row.kind === "you" && !row.doneAt && !row.parked)!, code: "XX-1", selectionRevision: "sel-1", task: null, taskId: undefined, planTask: undefined, prs: [], instructions: [] } as (typeof board.steps)[number];
  let current = step;
  const source = Object.assign(Object.create(base) as typeof base, { board: async () => ({ ...board, steps: [current] }), rememberStep: undefined });
  const items: { id: string; kind: string; text: string; ref?: string }[] = [];
  const view = () => ({ project: step.project, revision: items.length, consent: { operator: "on" }, design: { items: [...items] } }) as unknown as DraftView;
  vi.spyOn(draftClient, "read").mockImplementation(async () => view());
  vi.spyOn(draftClient, "submit").mockImplementation(async (_slug, _rev, ops) => {
    const op = ops[0] as { kind: string; text: string; ref?: string };
    items.push({ id: `item_${items.length}`, kind: op.kind, text: op.text, ref: op.ref });
    return {} as never;
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 600)); });
  try {
    await act(async () => root.render(<SourceProvider overHttp pollMs={400} source={source}><Focus step={null} focus={{ kind: "step", id: step.code }} /></SourceProvider>));
    await settle();
    const keepers = Array.from(host.querySelectorAll("button")).filter((b) => b.textContent === "Keep an idea");
    expect(keepers).toHaveLength(1);
    await act(async () => keepers[0].click());
    const field = host.querySelector("dialog textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Next: compare both icons");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const closed = vi.fn();
    window.addEventListener("keydown", closed);
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    window.removeEventListener("keydown", closed);
    expect(closed).not.toHaveBeenCalled();
    // Another device rewords the step, then finishes it, while the words are being typed: they stay, and so does their step.
    for (const change of [{ title: "Reworded", selectionRevision: "sel-2" }, { doneAt: "2026-12-29T00:00:00Z" }, { doneAt: undefined }]) {
      current = { ...current, ...change };
      await settle();
      expect(host.querySelector<HTMLTextAreaElement>("dialog textarea")?.value).toBe("Next: compare both icons");
    }
    expect(host.textContent).toContain("This step changed.");
    current = { ...step };
    await settle();
    await act(async () => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Save idea")!.click());
    await settle();
    expect(items).toMatchObject([{ kind: "idea", ref: "step:XX-1" }]);
    expect(host.querySelector('[aria-label="Working record"]')!.textContent).toContain("compare both icons");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else Reflect.deleteProperty(proto, name);
    }
  }
});
