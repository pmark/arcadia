import "./dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { LoopApi } from "../../../../src/loop/api.ts";
import { createOperatorHandler } from "../../server/handler.ts";
import { SourceProvider } from "../client/data.tsx";
import { PassingIdea, PassingIdeasOnShelf } from "../components/PassingIdea.tsx";
import { createFixtureSource } from "../fixtures/source.ts";

/**
 * F08: related ideas stay related. The path the installed app takes: the
 * host's HTTP handler over the project's draft journal on disk, a fresh host
 * for a reload or another device, and the shelf component the Focus Board draws.
 */
it("keeps related ideas linked across reopening, a reload, another device, a drop and a bring-back", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-related-ideas-"));
  const source = createFixtureSource();
  const board = await source.board();
  const project = board.projects[0];
  new LoopApi(dir).registerProject({ slug: project.slug, title: project.title, repoPath: dir });
  // Each host reads the same records from disk, as a restarted app or a second device would.
  let handler = createOperatorHandler(source, { drafts: new LoopApi(dir).drafts, authenticateActivation: () => true });
  vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
    const body = typeof options?.body === "string" ? [Buffer.from(options.body)] : [];
    const req = Object.assign(Readable.from(body), {
      url, method: options?.method ?? "GET",
      headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" },
    });
    let output = "";
    const res = { statusCode: 200, headersSent: false, setHeader() {}, end(data: string) { output = data; } };
    await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return new Response(output, { status: res.statusCode });
  });
  const proto = window.HTMLDialogElement.prototype;
  const originalModalMethods = ["showModal", "close"].map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (child: React.ReactNode) => act(async () => root.render(<SourceProvider overHttp source={source}>{child}</SourceProvider>));
  const buttons = (label: string) => Array.from(host.querySelectorAll("button")).filter((b) => b.textContent === label || b.getAttribute("aria-label") === label);
  const click = (label: string) => act(async () => {
    expect(buttons(label)[0], label).toBeDefined();
    buttons(label)[0].click();
  });
  const setWords = (value: string) => act(async () => {
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  /** Each idea on the shelf with the ideas it links to, as a reader finds them. */
  const shelf = () => Array.from(host.querySelectorAll("li[data-idea]"), (li) => ({
    text: li.querySelector("[data-idea-text]")!.textContent,
    related: Array.from(li.querySelectorAll("a"), (a) => a.textContent),
  }));
  const keep = async (words: string) => {
    await setWords(words);
    await click("Save idea");
  };
  const rover = "Give the rover checklist a café stop.";
  const cafe = "Keep the rover checklist beside the café.";
  const unrelated = "Paint the shed green this spring.";
  try {
    await render(<PassingIdea project={project} />);
    await click("Keep an idea");
    await keep(unrelated);
    await click("Allow capture");
    await keep(rover);
    await keep(cafe);
    await click("Close");

    // Closed and reopened: the box opens fresh and reads the shelf back.
    await click("Keep an idea");
    await click(`Open ${project.title}’s back burner`);
    const linked = [
      { text: cafe, related: [`Related idea · ${rover}`] },
      { text: rover, related: [`Related idea · ${cafe}`] },
      { text: unrelated, related: [] },
    ];
    expect(shelf()).toEqual(linked);
    await click("Close");

    // A reload, then another device: a new host over the same records, nothing kept in this page.
    for (let reopen = 0; reopen < 2; reopen++) {
      await act(async () => root.render(null));
      handler = createOperatorHandler(source, { drafts: new LoopApi(dir).drafts, authenticateActivation: () => true });
      await render(<PassingIdeasOnShelf project={project} />);
      expect(shelf()).toEqual(linked);
    }

    // Dropping one idea leaves the others intact, and nothing links to the dropped one.
    await click(`Drop idea: ${cafe}`);
    expect(shelf()).toEqual([{ text: rover, related: [] }, { text: unrelated, related: [] }]);
    expect(host.textContent).toContain(`Dropped · ${cafe}`);
    handler = createOperatorHandler(source, { drafts: new LoopApi(dir).drafts, authenticateActivation: () => true });
    await act(async () => root.render(null));
    await render(<PassingIdeasOnShelf project={project} />);
    expect(shelf()).toEqual([{ text: rover, related: [] }, { text: unrelated, related: [] }]);

    // Bringing it back restores it with its links.
    await click(`Bring back idea: ${cafe}`);
    expect(shelf()).toEqual(linked);
    handler = createOperatorHandler(source, { drafts: new LoopApi(dir).drafts, authenticateActivation: () => true });
    await act(async () => root.render(null));
    await render(<PassingIdeasOnShelf project={project} />);
    expect(shelf()).toEqual(linked);
    expect(host.textContent).not.toContain("Dropped ·");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    for (const [name, descriptor] of originalModalMethods) {
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else Reflect.deleteProperty(proto, name);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
});
