import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import { audioExt, createHostEars, silenceToEmpty } from "./hear.ts";

describe("host ears", () => {
  it("maps recording types to extensions", () => {
    expect(audioExt("audio/mp4")).toBe("m4a");
    expect(audioExt("audio/webm;codecs=opus")).toBe("webm");
    expect(audioExt("text/plain")).toBeNull();
  });
  it("takes whisper's silence phrases as nothing said", () => {
    expect(silenceToEmpty(" Thank you. ")).toBe("");
    expect(silenceToEmpty("you")).toBe("");
    expect(silenceToEmpty("Number one, yes.")).toBe("Number one, yes.");
  });
  it("transcribes, answers empty audio with nothing, and explains a failure", async () => {
    const ears = createHostEars(async (_audio, ext) => `heard ${ext}`);
    expect(await ears.hear(Buffer.from([1, 2]), "audio/mp4")).toBe("heard m4a");
    expect(await ears.hear(Buffer.alloc(0), "audio/mp4")).toBe("");
    await expect(ears.hear(Buffer.from([1]), "text/plain")).rejects.toThrow(/Send audio/);
    const broken = createHostEars(async () => Promise.reject(new Error("no model")));
    await expect(broken.hear(Buffer.from([1]), "audio/wav")).rejects.toThrow(/Couldn't hear that: no model/);
  });
});

async function post(ears: Parameters<typeof operatorAppHandler>[0]["ears"], body: Buffer) {
  const server = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist", ears }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/hear`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "audio/mp4", audio: body.toString("base64") }) });
  } finally {
    server.close();
  }
}

describe("POST /hear", () => {
  it("returns the words heard", async () => {
    const res = await post(createHostEars(async () => "Number one."), Buffer.from([1, 2, 3]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ words: "Number one." });
  });
  it("keeps the cross-site guard: raw audio is refused", async () => {
    const server = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist", ears: createHostEars(async () => "x") }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/hear`, { method: "POST", headers: { "content-type": "audio/mp4" }, body: "x" });
      expect(res.status).toBe(403);
    } finally {
      server.close();
    }
  });
  it("answers 503 when listening is off on this host", async () => {
    const res = await post(undefined, Buffer.from([1]));
    expect(res.status).toBe(503);
  });
});
