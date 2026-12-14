/**
 * "Each receipt is spoken once when voice is on": the receipt hook
 * (components/Receipt.tsx useReceiptVoice) drawn in jsdom under the real
 * VoiceProvider, with the browser's speech replaced by a recorder.
 */
import "../a11y/dom.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { VoiceProvider, useVoice } from "../voice/VoiceProvider.tsx";
import { useReceiptVoice } from "../components/Receipt.tsx";
import { ReceiptHerald, type Receipt, type ReceiptStep } from "../design/receipt.ts";
import type { Persona } from "../contract/operator.ts";

const people = [{ id: "rowan", name: "Rowan" }, { id: "ellis", name: "Ellis" }] as Persona[];
let spoken: string[] = [];
let captions: string[] = [];
let root: Root | null = null;
const source = createFixtureSource();

beforeEach(() => {
  spoken = [];
  captions = [];
  const w = window as unknown as Record<string, unknown>;
  w.speechSynthesis = { cancel() {}, speak: (u: { text: string }) => void spoken.push(u.text), speaking: false };
  (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = class {
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  };
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  delete (window as unknown as Record<string, unknown>).speechSynthesis;
});

function Probe({ receipts, herald }: { receipts: Map<string, Receipt> | null; herald: ReceiptHerald }) {
  useReceiptVoice("ppn", receipts, people, "rowan", herald);
  const voice = useVoice();
  captions = voice ? voice.captions.filter((c) => c.who === "arcadia").map((c) => c.text) : [];
  return null;
}

const rc = (...steps: ReceiptStep[]): Receipt => ({ steps, worker: steps.includes("handed") ? "ellis" : null });
async function draw(voice: boolean, receipts: Map<string, Receipt> | null, herald: ReceiptHerald) {
  await act(async () => {
    root!.render(createElement(SourceProvider, { source, pollMs: 0, children: createElement(VoiceProvider, { enabled: voice, children: createElement(Probe, { receipts, herald }) }) }));
  });
}

describe("2. each receipt is spoken once when voice is on", () => {
  it("old receipts stay quiet; each new step is spoken and captioned once, as it happens", async () => {
    const herald = new ReceiptHerald();
    // Not read yet: nothing is learned, so the log's first reading isn't news.
    await draw(true, null, herald);
    await draw(true, new Map([["old", rc("sent", "seen", "answered")]]), herald);
    expect(spoken).toEqual([]);

    const next = (m: Receipt) => new Map([["old", rc("sent", "seen", "answered")], ["new", m]]);
    await draw(true, next(rc("sent")), herald);
    expect(spoken).toEqual(["Sent."]);
    await draw(true, next(rc("sent")), herald);
    await draw(true, next(rc("sent", "seen")), herald);
    await draw(true, next(rc("sent", "seen", "handed")), herald);
    await draw(true, next(rc("sent", "seen", "handed", "answered")), herald);
    await draw(true, next(rc("sent", "seen", "handed", "answered")), herald);
    expect(spoken).toEqual(["Sent.", "Seen by Rowan.", "Handed to Ellis.", "Answered."]);
    expect(captions).toEqual(["Sent.", "Seen by Rowan.", "Handed to Ellis.", "Answered."]);
  });

  it("with voice off nothing is said", async () => {
    const herald = new ReceiptHerald();
    await draw(false, new Map(), herald);
    await draw(false, new Map([["m", rc("sent", "seen")]]), herald);
    expect(spoken).toEqual([]);
  });

  it("read-back off: the receipt is captioned once, not spoken", async () => {
    localStorage.setItem("arcadia.readBack", "0");
    const herald = new ReceiptHerald();
    await draw(true, new Map(), herald);
    await draw(true, new Map([["m", rc("sent")]]), herald);
    await draw(true, new Map([["m", rc("sent")]]), herald);
    expect(spoken).toEqual([]);
    expect(captions).toEqual(["Sent."]);
  });
});
