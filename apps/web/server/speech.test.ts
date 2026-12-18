import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { writeFileSync } from "node:fs";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import { createLocalSpeech, type Narrator } from "./speech.ts";

const fakeNarrator = (said: string[]): Narrator => async (text, out) => {
  said.push(text);
  writeFileSync(out, Buffer.from(`RIFF${text}`));
};

describe("Arcadia's voice on the host", () => {
  it("speaks the words as a voice should hear them, compressed when it can", async () => {
    const said: string[] = [];
    const speech = createLocalSpeech({ narrate: fakeNarrator(said), compress: async (_wav, m4a) => writeFileSync(m4a, "AAC") });
    const audio = await speech.speak("**Still open:** merge [PR 42](https://github.com/x/y/pull/42) now.");
    expect(audio.type).toBe("audio/mp4");
    expect(audio.bytes.toString()).toBe("AAC");
    expect(said).toEqual(["Still open: merge PR 42 now."]);
  });

  it("falls back to the WAV when the default converter fails, and caches the result", async () => {
    const said: string[] = [];
    // The fake narrator writes a RIFF prefix and text, which ffmpeg cannot decode as WAV.
    const speech = createLocalSpeech({ narrate: fakeNarrator(said) });
    const first = await speech.speak("Nothing needs you.");
    const again = await speech.speak("Nothing needs you.");
    expect(first.type).toBe("audio/wav");
    expect(first.bytes.toString()).toBe("RIFFNothing needs you.");
    expect(again).toBe(first);
    expect(said).toHaveLength(1);
  });

  it("says plainly when the local voice is down", async () => {
    const speech = createLocalSpeech({ narrate: async () => Promise.reject(new Error("fetch failed")), compress: async () => undefined });
    await expect(speech.speak("Hello.")).rejects.toThrow(/Arcadia's voice couldn't speak: fetch failed/);
  });

  it("refuses empty or overlong words", async () => {
    const speech = createLocalSpeech({ narrate: fakeNarrator([]), compress: async () => undefined });
    await expect(speech.speak("  ")).rejects.toThrow(/Nothing to say/);
    await expect(speech.speak("a".repeat(9000))).rejects.toThrow(/At most/);
  });
});

describe("POST /speech", () => {
  async function serve(speech?: ReturnType<typeof createLocalSpeech>) {
    const source = createFixtureSource();
    const server = createServer(operatorAppHandler({ source, distDir: "/nonexistent-dist", speech }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/speech` };
  }

  it("returns the audio itself", async () => {
    const { server, url } = await serve(createLocalSpeech({ narrate: fakeNarrator([]), compress: async (_w, m4a) => writeFileSync(m4a, "AAC") }));
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Two things need you." }) });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("audio/mp4");
      expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("AAC");
    } finally {
      server.close();
    }
  });

  it("answers 503 when the voice is off, so the app uses the device's own", async () => {
    const { server, url } = await serve();
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hi." }) });
      expect(res.status).toBe(503);
    } finally {
      server.close();
    }
  });
});

describe("POST /speech when the voice fails", () => {
  it("answers 502 with the reason, not 503, so the app can tell broken from off", async () => {
    const source = createFixtureSource();
    const speech = createLocalSpeech({ narrate: async () => Promise.reject(new Error("fetch failed")), compress: async () => undefined });
    const server = createServer(operatorAppHandler({ source, distDir: "/nonexistent-dist", speech }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/speech`;
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hi." }) });
      expect(res.status).toBe(502);
      expect(((await res.json()) as { message: string }).message).toMatch(/fetch failed/);
    } finally {
      server.close();
    }
  });

  it("narrates the same words asked twice at once only once", async () => {
    const said: string[] = [];
    const speech = createLocalSpeech({ narrate: fakeNarrator(said), compress: async () => Promise.reject(new Error("none")) });
    const [a, b] = await Promise.all([speech.speak("Same words."), speech.speak("Same words.")]);
    expect(a).toBe(b);
    expect(said).toHaveLength(1);
  });
});
