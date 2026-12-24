/**
 * Calm and quick reads (pmark, 2026-12-20): the app polls every read every 15
 * seconds, and the Arcadia room alone pulled about 6.5 MB a time. A read that
 * finds nothing changed now costs a 304 with no body and hands back the very
 * same object, so nothing draws again.
 */
import { describe, expect, it } from "vitest";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { createOperatorHandler, matchesTag, takesGzip } from "../../server/handler.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { createHttpSource } from "./http.ts";
import { sameShallow } from "./data.tsx";
import { nearEnd } from "./chatScroll.ts";

async function withServer(fn: (base: string, hits: { method: string; status: number; url: string }[]) => Promise<void>) {
  const handle = createOperatorHandler(createFixtureSource());
  const hits: { method: string; status: number; url: string }[] = [];
  const server = createServer((req, res) => {
    res.on("finish", () => hits.push({ method: req.method!, status: res.statusCode, url: req.url! }));
    void handle(req, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, hits);
  } finally {
    server.close();
  }
}

function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("the host: a read carries its tag, and an unchanged one comes back empty", () => {
  it("answers 304 with no body when the app holds the same body, 200 again once it changed", async () => {
    await withServer(async (base) => {
      const url = `${base}/api/v1/projects/ppn/conversation`;
      const first = await get(url);
      expect(first.status).toBe(200);
      const tag = String(first.headers.etag);
      expect(tag).toMatch(/^"[\w-]+"$/);
      const again = await get(url, { "if-none-match": tag });
      expect(again.status).toBe(304);
      expect(again.body.length).toBe(0);
      expect(matchesTag(`W/${tag}, "other"`, tag)).toBe(true);
      expect(matchesTag('"other"', tag)).toBe(false);
      // A comma or star inside quotes is part of a tag, not a list.
      expect(matchesTag('"a,*,b"', tag)).toBe(false);
      expect(matchesTag("*", tag)).toBe(true);
    });
  });

  it("gzips a big body for a client that takes it, and leaves a small one plain", async () => {
    await withServer(async (base) => {
      const big = await get(`${base}/api/v1/projects/ppn`, { "accept-encoding": "gzip" });
      expect(big.headers["content-encoding"]).toBe("gzip");
      expect(JSON.parse(gunzipSync(big.body).toString("utf8"))).toMatchObject({ slug: "ppn" });
      expect(takesGzip("gzip;q=0, identity")).toBe(false);
      expect(takesGzip("br, gzip;q=0.5")).toBe(true);
      expect(takesGzip("*")).toBe(true);
      expect(takesGzip(undefined)).toBe(false);
      const small = await get(`${base}/api/v1/personas`, { "accept-encoding": "gzip" });
      expect(small.headers["content-encoding"]).toBeUndefined();
      expect(Array.isArray(JSON.parse(small.body.toString("utf8")))).toBe(true);
    });
  });
});

describe("the app: same body, same object; one read for many views", () => {
  it("hands back the very same object when nothing changed, and a new one after a change", async () => {
    await withServer(async (base, hits) => {
      const client = createHttpSource(base);
      const a = await client.conversation("ppn");
      const b = await client.conversation("ppn");
      expect(b).toBe(a);
      expect(hits.filter((h) => h.url.endsWith("/projects/ppn/conversation")).map((h) => h.status)).toEqual([200, 304]);
      await client.say("ppn", "One more thing");
      const c = await client.conversation("ppn");
      expect(c).not.toBe(a);
      expect(c.some((m) => m.parts.some((p) => p.kind === "text" && p.text === "One more thing"))).toBe(true);
    });
  });

  it("sends a read asked by several views at once over the wire once", async () => {
    await withServer(async (base, hits) => {
      const client = createHttpSource(base);
      const [a, b, c] = await Promise.all([client.portfolio(), client.portfolio(), client.portfolio()]);
      expect(b).toBe(a);
      expect(c).toBe(a);
      expect(hits.filter((h) => h.url.endsWith("/portfolio"))).toHaveLength(1);
    });
  });

  it("never shares a read asked after a write with one asked before it", async () => {
    await withServer(async (base) => {
      const client = createHttpSource(base);
      const before = client.conversation("ppn");
      const write = client.say("ppn", "After the read");
      await write;
      const after = await client.conversation("ppn");
      expect(after.some((m) => m.parts.some((p) => p.kind === "text" && p.text === "After the read"))).toBe(true);
      await before;
    });
  });

  it("still fails a read the host refused, with its code", async () => {
    await withServer(async (base) => {
      const client = createHttpSource(base);
      await expect(client.project("nope")).rejects.toMatchObject({ code: "not_found" });
    });
  });
});

describe("unchanged data redraws nothing (client/data.tsx useRead)", () => {
  it("counts a list or record put together from the same parts as the same", () => {
    const x = { id: 1 };
    const y = { id: 2 };
    expect(sameShallow([x, y], [x, y])).toBe(true);
    expect(sameShallow([x, y], [x, { id: 2 }])).toBe(false);
    expect(sameShallow({ ppn: [x], lab: [y] }, { ppn: [x], lab: [y] })).toBe(false); // new arrays inside: not the same
    const list = [x];
    expect(sameShallow({ ppn: list }, { ppn: list })).toBe(true);
    expect(sameShallow({ ppn: list }, { ppn: list, lab: list })).toBe(false);
    expect(sameShallow(null, null)).toBe(true);
    expect(sameShallow(new Date(0), new Date(0))).toBe(false);
  });
});

describe("the thread's end (client/chatScroll.ts)", () => {
  it("counts a line's worth of slack as at the end, and reading further up as away", () => {
    expect(nearEnd({ scrollTop: 900, scrollHeight: 1600, clientHeight: 700 })).toBe(true);
    expect(nearEnd({ scrollTop: 840, scrollHeight: 1600, clientHeight: 700 })).toBe(true);
    expect(nearEnd({ scrollTop: 600, scrollHeight: 1600, clientHeight: 700 })).toBe(false);
  });
});
