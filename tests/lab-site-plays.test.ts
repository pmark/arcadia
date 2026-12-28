import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import worker, { LabStore } from "../templates/lab/worker/index.js";
import { parsePlayCounts } from "../apps/web/server/labSitePublish.ts";

function fixture() {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (query: string, ...args: (string | number)[]) => ({
    toArray: () => db.prepare(query).all(...args)
  }) };
  const store = new LabStore({ storage: { sql: {
    exec(query: string, ...args: (string | number)[]) {
      if (!query.startsWith("SELECT")) db.prepare(query).run(...args);
      return sql.exec(query, ...args);
    }
  } } });
  const forwarded = vi.fn((request: Request) => store.fetch(request));
  const env = {
    ASSETS: { fetch: (request: Request) => new URL(request.url).pathname === "/play/game/" ? new Response("<p>game</p>", { headers: { "content-type": "text/html" } }) : new Response(null, { status: 404 }) },
    STORE: { idFromName: (name: string) => name, get: () => ({ fetch: forwarded }) },
    PLAY_READ_KEY: "test-only"
  };
  const url = "https://maker.test/_lab/plays";
  const post = (fields: string, source = "same-origin") => worker.fetch(new Request(`${url}?${fields}`, {
    method: "POST", headers: { "sec-fetch-site": source, cookie: "visitor=1", "user-agent": "browser details", "cf-connecting-ip": "192.0.2.1", referer: "https://borrower.test/private" }
  }), env);
  const read = (key: string) => worker.fetch(new Request(url, { headers: { authorization: `Bearer ${key}` } }), env);
  return { db, post, read, forwarded };
}

describe("Lab Worker play totals", () => {
  it("stores only UTC day, piece, host and totals, strips all request headers, and sets no cookie", async () => {
    const { db, post, read, forwarded } = fixture();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T23:59:00Z"));
      const first = await post("piece=game&host=borrower.test&plays=1&seconds=0&visitor=not-stored");
      expect(first.status).toBe(204);
      expect(first.headers.has("set-cookie")).toBe(false);
      expect([...forwarded.mock.calls[0][0].headers]).toEqual([]);
      expect(forwarded.mock.calls[0][0].url).toBe("https://counts/?piece=game&host=borrower.test&plays=1&seconds=0");
      await post("piece=game&host=borrower.test&plays=0&seconds=45");
      vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
      await post("piece=game&host=borrower.test&plays=0&seconds=15");
      await post("piece=game&host=maker.test&plays=1&seconds=0");
      expect(db.prepare("SELECT * FROM plays ORDER BY day, host").all()).toEqual([
        { day: "2026-12-21", piece: "game", host: "borrower.test", plays: 1, seconds: 45 },
        { day: "2026-12-22", piece: "game", host: "borrower.test", plays: 0, seconds: 15 },
        { day: "2026-12-22", piece: "game", host: "maker.test", plays: 1, seconds: 0 }
      ]);
      expect((await read("wrong")).status).toBe(404);
      const weekly = await read("test-only");
      expect(weekly.headers.has("set-cookie")).toBe(false);
      expect(parsePlayCounts(await weekly.text())).toEqual([
        { piece: "game", host: "borrower.test", plays: 1, seconds: 60 },
        { piece: "game", host: "maker.test", plays: 1, seconds: 0 }
      ]);
      vi.setSystemTime(new Date("2026-12-28T00:00:00Z"));
      expect(await (await read("test-only")).json()).toEqual([]);
    } finally {
      vi.useRealTimers();
      db.close();
    }
  });

  it("rejects unknown pieces, full URLs, IP addresses, and cross-origin submissions", async () => {
    const { db, post, forwarded } = fixture();
    try {
      expect((await post("piece=hidden&host=borrower.test&plays=1&seconds=0")).status).toBe(404);
      expect((await post("piece=game&host=https://borrower.test/a&plays=1&seconds=0")).status).toBe(400);
      expect((await post("piece=game&host=192.0.2.1&plays=1&seconds=0")).status).toBe(400);
      expect((await post("piece=game&host=borrower.test&plays=1&seconds=0", "cross-site")).status).toBe(400);
      expect(forwarded).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });
});
