import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SourceProvider, useBump } from "../client/data.tsx";
import { forgetPrFlow, previewPrFlow } from "../client/prFlow.ts";
import { TalkProvider } from "../client/talk.tsx";
import { createFixturePrFlow } from "../fixtures/prFlow.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { ZenTalk } from "../views/ZenTalk.tsx";

it.each([
  { problems: ["A local checkout could not fast-forward."], unreadRepos: [], status: null },
  { problems: ["acme/garden: HTTP 502"], unreadRepos: ["acme/garden"], status: "Some pull requests couldn’t be checked." },
])("shows verified PRs with $problems", async ({ problems, unreadRepos, status }) => {
  const flow = createFixturePrFlow();
  forgetPrFlow();
  const actOnPr = vi.fn(flow.act);
  previewPrFlow({ view: async () => ({ ...await flow.view(), problems, unreadRepos }), act: actOnPr });
  const source = createFixtureSource({ latencyMs: 0 });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SourceProvider source={source}><TalkProvider><ZenTalk /></TalkProvider></SourceProvider>));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
    const topics = document.querySelector(".zen-topics")!;
    expect(topics.querySelector('a[href="#/merge"]')?.textContent).toContain("2 pull requests are ready for your merge");
    expect(topics.querySelector('[role="status"]')?.textContent ?? null).toBe(status);
    expect(actOnPr).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    forgetPrFlow();
    previewPrFlow(createFixturePrFlow());
  }
});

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
