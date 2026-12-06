import { describe, expect, it, vi } from "vitest";
import { probePressPath } from "../src/operatorActions/pressPathProbe.js";

const URL_ = "http://arcadia-1.example.ts.net:3020/api/operator-script/press-path";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("probePressPath", () => {
  it("sends one GET with Origin set to the URL's own origin and reports accept", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json({ accepted: true, host: "arcadia-1.example.ts.net:3020", origin: "http://arcadia-1.example.ts.net:3020", reason: null }));
    const result = await probePressPath({ url: URL_, fetch });
    expect(result).toMatchObject({ outcome: "accept", host: "arcadia-1.example.ts.net:3020" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetch.mock.calls[0];
    expect(calledUrl).toBe(URL_);
    expect(init?.method).toBe("GET");
    expect((init?.headers as Record<string, string>).origin).toBe("http://arcadia-1.example.ts.net:3020");
    expect(init?.body).toBeUndefined();
  });
  it("reports refuse with the host the server saw", async () => {
    const fetch = vi.fn(async () => json({ accepted: false, host: "127.0.0.1:3020", origin: "http://arcadia-1.example.ts.net:3020", reason: "loopback" }));
    expect(await probePressPath({ url: URL_, fetch })).toMatchObject({ outcome: "refuse", host: "127.0.0.1:3020" });
  });
  it("reports unreachable and never throws on a network error", async () => {
    const fetch = vi.fn(async () => { throw new Error("ECONNREFUSED"); });
    const result = await probePressPath({ url: URL_, fetch });
    expect(result.outcome).toBe("unreachable");
    expect(result.detail).toContain("ECONNREFUSED");
  });
  it("reports unreachable for a non-JSON or error reply and for a malformed URL", async () => {
    expect((await probePressPath({ url: URL_, fetch: async () => new Response("<html>", { status: 502 }) })).outcome).toBe("unreachable");
    const fetch = vi.fn();
    expect((await probePressPath({ url: "not a url", fetch })).outcome).toBe("unreachable");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("never sends anything but GET", async () => {
    const methods: string[] = [];
    await probePressPath({ url: URL_, fetch: async (_u, init) => { methods.push(String(init?.method)); return json({ accepted: true, host: "h", origin: "o", reason: null }); } });
    expect(methods).toEqual(["GET"]);
  });
  it("sends redirect: manual and an abort signal so a redirect or a hung server cannot mislead or stall it (#2679)", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json({ accepted: true, host: "h", origin: "o", reason: null }));
    await probePressPath({ url: URL_, fetch });
    const init = fetch.mock.calls[0][1];
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
  it("reports unreachable, not the redirect target's answer, when the URL redirects", async () => {
    const redirected = new Response(null, { status: 302, headers: { location: "http://other.example.ts.net:3020/api/operator-script/press-path" } });
    const result = await probePressPath({ url: URL_, fetch: async () => redirected });
    expect(result.outcome).toBe("unreachable");
    expect(result.detail).toMatch(/redirect/i);
    expect(result.detail).toContain("other.example.ts.net");
  });
  it("reports unreachable for an opaque redirect response", async () => {
    const opaque = { type: "opaqueredirect", status: 0, ok: false, headers: new Headers(), json: async () => ({ accepted: true }) } as unknown as Response;
    const result = await probePressPath({ url: URL_, fetch: async () => opaque });
    expect(result.outcome).toBe("unreachable");
    expect(result.detail).toMatch(/redirect/i);
  });
  it("times out a server that never answers, even when the fetch ignores the abort signal", async () => {
    const fetch = vi.fn(() => new Promise<Response>(() => undefined));
    const result = await probePressPath({ url: URL_, fetch, timeoutMs: 20 });
    expect(result.outcome).toBe("unreachable");
    expect(result.detail).toMatch(/timed out after 20ms/i);
  });
  it("aborts the in-flight request when the timeout fires", async () => {
    let signal: AbortSignal | undefined;
    const fetch = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      signal = init?.signal ?? undefined;
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const result = await probePressPath({ url: URL_, fetch, timeoutMs: 20 });
    expect(result.outcome).toBe("unreachable");
    expect(signal?.aborted).toBe(true);
  });
});
