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
import { endProtectedFocus, protectFocus, protectedFocus } from "../client/protectedFocus.ts";
import { PassingIdea, PassingIdeasOnShelf } from "../components/PassingIdea.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { ProtectedFocus } from "../views/ProtectedFocus.tsx";
import * as voice from "../voice/speech.ts";

it("keeps typed and spoken ideas on the project's shelf while the focus stays open", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-passing-idea-"));
  const api = new LoopApi(dir);
  const source = createFixtureSource();
  const board = await source.board();
  const step = board.steps.find((row) => row.code === "AR-1")!;
  const project = board.projects.find((p) => p.slug === step.project)!;
  api.registerProject({ slug: project.slug, title: project.title, repoPath: dir });
  let handler = makeHandler(api);
  let operator = false;
  function makeHandler(state: LoopApi) {
    return createOperatorHandler(source, { drafts: state.drafts, authenticateActivation: () => operator });
  }
  // Exercise the real HTTP handler and journal without binding a port.
  vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
    const body = typeof options?.body === "string" ? [Buffer.from(options.body)] : [];
    const req = Object.assign(Readable.from(body), {
      url, method: options?.method ?? "GET",
      headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" },
    });
    let output = "";
    const res = {
      statusCode: 200, headersSent: false,
      setHeader() {},
      end(data: string) { output = data; },
    };
    await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return new Response(output, { status: res.statusCode });
  });
  const proto = window.HTMLDialogElement.prototype;
  const originalModalMethods = ["showModal", "close"].map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  vi.spyOn(voice, "recognitionAvailable").mockReturnValue(true);
  let recognition: Parameters<typeof voice.listenOnce>[0] | undefined;
  vi.spyOn(voice, "listenOnce").mockImplementation((handlers) => {
    recognition = handlers;
    return { stop() {}, abort() {} };
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (child: React.ReactNode) => act(async () => root.render(<SourceProvider overHttp source={source}>{child}</SourceProvider>));
  const button = (label: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label);
  const click = (label: string) => act(async () => {
    expect(button(label), label).toBeDefined();
    button(label)!.click();
  });
  const setWords = (value: string) => act(async () => {
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const original = "  Give the rover checklist a café stop.  ";
  const spoken = "Keep the rover checklist beside the café.";
  try {
    await render(<PassingIdea project={project} />);
    await click("Keep an idea");
    await setWords(original);
    await click("Save idea");
    expect(host.querySelector("textarea")?.value).toBe(original);
    expect(host.textContent).toContain("Capture hasn’t been allowed for this project.");
    await click("Allow capture");
    expect(host.textContent).toContain("Only the verified operator");
    expect(api.drafts.context(project.slug).design.items).toEqual([]);
    expect(host.querySelector("textarea")?.value).toBe(original);

    operator = true;
    await click("Allow capture");
    expect(host.textContent).toContain(`Saved to ${project.title}’s back burner. It comes back when you open the back burner.`);
    expect(host.querySelector("textarea")?.value).toBe("");
    await click("Close");

    protectFocus({ kind: "step", id: step.code, project: step.project, title: step.title });
    const focus = protectedFocus()!;
    await render(<ProtectedFocus focus={focus} />);
    await click("Keep an idea");
    await click("Say it");
    await act(async () => {
      recognition!.onText("Partial words", false);
      recognition!.onText(spoken, true);
      recognition!.onEnd();
    });
    const related = Array.from(host.querySelectorAll("a")).find((a) => a.textContent?.startsWith("Related idea"))!;
    expect(related.textContent).toContain(original);
    await act(async () => related.click());
    expect(document.activeElement?.textContent).toBe(original);
    expect(button("Allow capture")).toBeUndefined();
    await act(async () => host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true, bubbles: true })));
    expect(host.querySelector("dialog")).toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe(step.title);
    expect(protectedFocus()).toEqual(focus);

    handler = makeHandler(new LoopApi(dir));
    await render(<PassingIdeasOnShelf project={project} />);
    expect(Array.from(host.querySelectorAll("[data-idea-text]"), (item) => item.textContent)).toEqual([spoken, original]);

    const other = { slug: "other", title: "Other" };
    api.registerProject({ ...other, repoPath: path.join(dir, other.slug) });
    await render(<PassingIdea project={other} />);
    await click("Keep an idea");
    await setWords("Keep this sentence in the box.");
    await click("Save idea");
    await click("Don't allow");
    await click("Save idea");
    expect(button("Allow capture")).toBeUndefined();
    expect(host.querySelector("textarea")?.value).toBe("Keep this sentence in the box.");
    expect(host.textContent).toContain("Capture is off for this project.");
    expect(api.drafts.context(other.slug).design.items).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    endProtectedFocus();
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
