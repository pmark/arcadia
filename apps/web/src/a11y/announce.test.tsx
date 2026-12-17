/**
 * The app's live region over the fixtures in jsdom: each finished reply and
 * each new card is announced once, streaming text never reaches it, and
 * sentences queue rather than replace each other (client/announcer.tsx).
 */
import { viewport } from "./dom.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource } from "../contract/operator.ts";
import type { CoordinatorEvent } from "../contract/coordinator.ts";

// The live coordinator, played by the fixtures: the turn stores the operator's words
// (the fixture source adds its reply), then streams that reply in pieces before the stored one.
// With `raise` set, the reply only raises a card with that question, as a coordinator's ask does;
// with `keepWords` too, the reply keeps its words and carries the card after them.
const live = vi.hoisted(() => ({ source: null as OperatorSource | null, raise: null as string | null, keepWords: false }));
vi.mock("../client/coordinator.ts", () => ({
  coordinatorStatus: () => Promise.resolve({ live: true, persona: "rowan" }),
  useCoordinatorStatus: () => ({ live: true, persona: "rowan" }),
  async *streamTurn(slug: string, input: { text: string }): AsyncGenerator<CoordinatorEvent> {
    const s = live.source!;
    const said = await s.say(slug, input.text);
    yield { kind: "said", message: said };
    yield { kind: "tool", name: "Read" };
    const stored = (await s.conversation(slug)).at(-1)!;
    const raised = live.raise ? await s.raiseCard(slug, { question: live.raise, body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] }) : null;
    const card = raised ? { kind: "card" as const, cardId: raised.card.id } : null;
    const reply = card ? { ...stored, parts: live.keepWords ? [...stored.parts, card] : [card] } : stored;
    const words = reply.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("");
    for (const piece of [words.slice(0, 6), words.slice(6, 20), words.slice(20)]) {
      await new Promise((r) => setTimeout(r, 30));
      yield { kind: "delta", text: piece };
    }
    yield { kind: "reply", message: reply };
  }
}));

const { App } = await import("../App.tsx");
const { SourceProvider, useRead } = await import("../client/data.tsx");
const { AnnouncerProvider, MIN_HOLD_MS } = await import("../client/announcer.tsx");
const { TalkProvider, useTalk } = await import("../client/talk.tsx");
const { useMessageAnnouncements } = await import("../components/Companion.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");

let root: Root | null = null;
let watch: MutationObserver | null = null;
afterEach(() => {
  watch?.disconnect();
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  live.raise = null;
  live.keepWords = false;
  document.body.innerHTML = "";
  localStorage.clear();
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** Waits until `ok`, or fails with what was heard. The whole app in jsdom reads slowly. */
async function until(ok: () => boolean, heard: string[], ms = 20_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Not heard in time. Heard: ${heard.join(" | ")}`);
    await wait(100);
  }
}

/** Every sentence the live region carried, in order. */
function listen(): string[] {
  const region = document.querySelectorAll("[data-announcer]");
  expect(region.length, "one announcer region").toBe(1);
  const heard: string[] = [];
  watch = new MutationObserver(() => {
    const t = region[0].textContent ?? "";
    if (t && heard.at(-1) !== t) heard.push(t);
  });
  watch.observe(region[0], { childList: true, characterData: true, subtree: true });
  return heard;
}

async function mount(node: React.ReactNode) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(node));
  await wait(200);
}

describe("live announcements", () => {
  it("announces each new card once, by its title, however many parts of the app see it", async () => {
    window.location.hash = "#/projects/ppn";
    const source = createFixtureSource();
    // labs on: the activity ticker and the voice are drawn too, and must not say the card again.
    await mount(
      <SourceProvider source={source} pollMs={250}>
        <App labs />
      </SourceProvider>
    );
    const heard = listen();
    const open = (await source.cards({ open: true })).length;
    expect(open, "cards already open aren't announced").toBeGreaterThan(0);

    await source.raiseCard("ppn", { question: "Which domain goes live first", body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] });
    await source.raiseCard("midi", { question: "Keep the old logo", body: "", options: [{ label: "Yes", consequence: "y" }, { label: "No", consequence: "n" }] });
    const about = (title: string) => heard.filter((t) => t.includes(title));
    await until(() => about("Keep the old logo").length > 0 && about("Which domain goes live first").length > 0, heard);
    // Several more polls: the cards are in every read from now on, and nothing says them again.
    await wait(MIN_HOLD_MS * 3);

    expect(about("Which domain goes live first"), heard.join(" | ")).toHaveLength(1);
    expect(about("Which domain goes live first")[0]).toMatch(/New card in Private Practice Now: Which domain goes live first/);
    expect(about("Keep the old logo"), heard.join(" | ")).toHaveLength(1);
    expect(about("Keep the old logo")[0]).toMatch(/New card in MIDI Opener: Keep the old logo/);
    expect(heard.some((t) => /card/i.test(t) && /Pick the icon|confirmation email/i.test(t)), "a card open at the start is not announced").toBe(false);
  }, 60_000);

  it("announces the finished reply once, whole, never the text as it streams, and the companion doesn't repeat it", async () => {
    window.location.hash = "#/";
    const source = createFixtureSource();
    live.source = source;
    let send: ((slug: string, text: string) => Promise<unknown>) | null = null;
    function Sender() {
      send = useTalk().send;
      return null;
    }
    function Corner() {
      const portfolio = useRead("portfolio", (s) => s.portfolio());
      useMessageAnnouncements(portfolio.data ?? null);
      return null;
    }
    await mount(
      <SourceProvider source={source} pollMs={60}>
        <AnnouncerProvider>
          <TalkProvider>
            <Sender />
            <Corner />
          </TalkProvider>
        </AnnouncerProvider>
      </SourceProvider>
    );
    const heard = listen();

    await act(async () => void (await send!("ppn", "Is the site live?")));
    await wait(MIN_HOLD_MS * 2);

    const replies = heard.filter((t) => t.includes("Noted."));
    expect(replies, heard.join(" | ")).toEqual(["Rowan replied in Private Practice Now: Noted. (Fixture reply: the coordinator isn't connected yet.)"]);
    // Nothing partial: no sentence holds only the start of the reply.
    expect(heard.filter((t) => t.includes("Noted") && !t.includes("connected yet"))).toEqual([]);
    // The operator's own words aren't read back to them.
    expect(heard.some((t) => t.includes("Is the site live?"))).toBe(false);
  }, 60_000);

  it("queues: a card landing while a reply is being said waits its turn", async () => {
    window.location.hash = "#/";
    const source = createFixtureSource();
    live.source = source;
    let send: ((slug: string, text: string) => Promise<unknown>) | null = null;
    function Sender() {
      send = useTalk().send;
      return null;
    }
    function Cards() {
      // The app's own card announcer, drawn here without the rest of the shell.
      useCardsHook();
      return null;
    }
    const { useCardAnnouncements: useCardsHook } = await import("../components/Activity.tsx");
    await mount(
      <SourceProvider source={source} pollMs={60}>
        <AnnouncerProvider>
          <TalkProvider>
            <Sender />
            <Cards />
          </TalkProvider>
        </AnnouncerProvider>
      </SourceProvider>
    );
    const region = document.querySelector("[data-announcer]")!;
    const heard = listen();

    await act(async () => void (await send!("ppn", "Status?")));
    await source.raiseCard("ppn", { question: "Approve the copy", body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] });
    await wait(300);
    // The reply is still showing: the card hasn't replaced it.
    expect(region.textContent).toMatch(/^Rowan replied/);
    await wait(MIN_HOLD_MS * 4);
    expect(heard.filter((t) => /replied|Approve the copy/.test(t)), heard.join(" | ")).toEqual([
      "Rowan replied in Private Practice Now: Noted. (Fixture reply: the coordinator isn't connected yet.)",
      "New card in Private Practice Now: Approve the copy."
    ]);
  }, 60_000);

  it("a streamed reply that only raises a card is heard as the card, by its title, once", async () => {
    window.location.hash = "#/";
    const source = createFixtureSource();
    live.source = source;
    live.raise = "Ship the landing page";
    let send: ((slug: string, text: string) => Promise<unknown>) | null = null;
    function Sender() {
      send = useTalk().send;
      return null;
    }
    function Cards() {
      useCardsHook();
      return null;
    }
    const { useCardAnnouncements: useCardsHook } = await import("../components/Activity.tsx");
    await mount(
      <SourceProvider source={source} pollMs={60}>
        <AnnouncerProvider>
          <TalkProvider>
            <Sender />
            <Cards />
          </TalkProvider>
        </AnnouncerProvider>
      </SourceProvider>
    );
    const heard = listen();

    await act(async () => void (await send!("ppn", "What's next?")));
    await until(() => heard.some((t) => t.includes("Ship the landing page")), heard);
    await wait(MIN_HOLD_MS * 2);
    expect(heard.filter((t) => /replied|Ship the landing page/.test(t)), heard.join(" | ")).toEqual(["New card in Private Practice Now: Ship the landing page."]);
  }, 60_000);

  it("hears both the words of a reply that raises a card and the card itself, each once", async () => {
    window.location.hash = "#/";
    const source = createFixtureSource();
    live.source = source;
    live.raise = "Pick the launch day";
    live.keepWords = true;
    let send: ((slug: string, text: string) => Promise<unknown>) | null = null;
    function Sender() {
      send = useTalk().send;
      return null;
    }
    function Cards() {
      useCardsHook();
      return null;
    }
    function Corner() {
      const portfolio = useRead("portfolio", (s) => s.portfolio());
      useMessageAnnouncements(portfolio.data ?? null);
      return null;
    }
    const { useCardAnnouncements: useCardsHook } = await import("../components/Activity.tsx");
    await mount(
      <SourceProvider source={source} pollMs={60}>
        <AnnouncerProvider>
          <TalkProvider>
            <Sender />
            <Cards />
            <Corner />
          </TalkProvider>
        </AnnouncerProvider>
      </SourceProvider>
    );
    const heard = listen();

    await act(async () => void (await send!("ppn", "When do we launch?")));
    await until(() => heard.some((t) => t.includes("Pick the launch day")) && heard.some((t) => t.includes("Noted.")), heard);
    await wait(MIN_HOLD_MS * 3);
    expect(heard.filter((t) => t.includes("Noted.")), heard.join(" | ")).toEqual([
      "Rowan replied in Private Practice Now: Noted. (Fixture reply: the coordinator isn't connected yet.)"
    ]);
    expect(heard.filter((t) => t.includes("Pick the launch day")), heard.join(" | ")).toEqual(["New card in Private Practice Now: Pick the launch day."]);
  }, 60_000);

  it("a message with words and a card landing in the companion is heard for its words, and the card by its title", async () => {
    window.location.hash = "#/";
    const source = createFixtureSource();
    // The message lands by polling (not a Talk turn): the fixture reply, carrying a card after its words.
    // The card is kept out of the open cards until the message has been heard, so the companion hears it first.
    const raised = await source.raiseCard("ppn", { question: "Choose the launch city", body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] });
    const cardId = raised.card.id;
    let messageHeard = false;
    const cardsOf = source.cards.bind(source);
    source.cards = async (o) => (await cardsOf(o)).filter((c) => c.id !== cardId || messageHeard);
    let withCard = false;
    const conversationOf = source.conversation.bind(source);
    source.conversation = async (slug) =>
      (await conversationOf(slug)).map((m) => (withCard && slug === "ppn" && m.from.kind === "persona" && m.parts.some((p) => p.kind === "text" && p.text.startsWith("Noted.")) ? { ...m, parts: [...m.parts, { kind: "card" as const, cardId }] } : m));
    function Cards() {
      useCardsHook();
      return null;
    }
    function Corner() {
      const portfolio = useRead("portfolio", (s) => s.portfolio());
      useMessageAnnouncements(portfolio.data ?? null);
      return null;
    }
    const { useCardAnnouncements: useCardsHook } = await import("../components/Activity.tsx");
    await mount(
      <SourceProvider source={source} pollMs={60}>
        <AnnouncerProvider>
          <Cards />
          <Corner />
        </AnnouncerProvider>
      </SourceProvider>
    );
    const heard = listen();

    withCard = true;
    await act(async () => void (await source.say("ppn", "When do we launch?")));
    await until(() => heard.some((t) => t.includes("Noted.")), heard);
    messageHeard = true;
    await until(() => heard.some((t) => t.includes("Choose the launch city")), heard);
    await wait(MIN_HOLD_MS * 3);
    expect(heard.filter((t) => t.includes("Noted.")), heard.join(" | ")).toEqual([
      "New message from Rowan in Private Practice Now: Noted. (Fixture reply: the coordinator isn't connected yet.)"
    ]);
    expect(heard.filter((t) => t.includes("Choose the launch city")), heard.join(" | ")).toEqual(["New card in Private Practice Now: Choose the launch city."]);
  }, 60_000);

  it("announces a coordinator message on the remote, where the companion isn't drawn", async () => {
    window.location.hash = "#/remote";
    const source = createFixtureSource();
    await mount(
      <SourceProvider source={source} pollMs={250}>
        <App labs />
      </SourceProvider>
    );
    expect(document.querySelector(".companion-fab, .companion"), "no companion on the remote").toBeNull();
    const heard = listen();
    // Let the first reads count as heard, then a reply lands.
    await wait(1000);
    await source.say("ppn", "Is the site live?");
    await until(() => heard.some((t) => t.includes("Noted.")), heard);
    await wait(MIN_HOLD_MS * 2);
    expect(heard.filter((t) => t.includes("Noted.")), heard.join(" | ")).toEqual([
      "New message from Rowan in Private Practice Now: Noted. (Fixture reply: the coordinator isn't connected yet.)"
    ]);
  }, 60_000);
});
