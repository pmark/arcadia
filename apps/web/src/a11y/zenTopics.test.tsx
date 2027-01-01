import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SourceProvider, useBump } from "../client/data.tsx";
import { TalkProvider } from "../client/talk.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { ZenTalk } from "../views/ZenTalk.tsx";

it("keeps a draft but revokes its topic when a local read fails with old data still present", async () => {
  const fixtures = createFixtureSource({ latencyMs: 0 });
  let failed = false;
  const say = vi.fn((...args: Parameters<typeof fixtures.say>) => fixtures.say(...args));
  const source = { ...fixtures, say, cards: async (...args: Parameters<typeof fixtures.cards>) => {
    if (failed) throw new Error("Cards unavailable");
    return fixtures.cards(...args);
  } };
  let refresh = () => {};
  function View() {
    refresh = useBump();
    return <ZenTalk />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
  try {
    await act(async () => root.render(<SourceProvider source={source}><TalkProvider><View /></TalkProvider></SourceProvider>));
    await settle();
    const topic = document.querySelector<HTMLButtonElement>(".zen-topic-list button")!;
    expect(topic).not.toBeNull();
    act(() => topic.click());
    await settle();
    const field = document.querySelector<HTMLTextAreaElement>(".zen-composer-page")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Keep this draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    failed = true;
    act(() => refresh());
    await settle();
    expect(document.querySelector(".zen-topics")?.textContent).toContain("Your draft is kept.");
    expect(document.querySelector(".zen-topics a")).toBeNull();
    const send = document.querySelector<HTMLButtonElement>(".zen-composer-actions .btn-primary")!;
    act(() => send.click());
    await settle();
    expect(say).not.toHaveBeenCalled();
    expect(field.value).toBe("Keep this draft");
  } finally {
    act(() => root.unmount());
    host.remove();
    sessionStorage.clear();
    localStorage.clear();
  }
});
