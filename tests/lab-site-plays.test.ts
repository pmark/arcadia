import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import worker, { LabStore } from "../templates/lab/worker/index.js";
import { parsePlayCounts } from "../apps/web/server/labSitePublish.ts";

function fixture(hotFile = true, site?: string, key = "test-only") {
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
    ASSETS: { fetch: (request: Request) => new URL(request.url).pathname === "/hot.json" && hotFile ? Response.json({ pieces: [{ id: "game", title: "Game" }, { id: "quiet", title: "Quiet" }] }) : ["/play/game/", "/play/quiet/", "/play/gone/"].includes(new URL(request.url).pathname) ? new Response("<p>game</p>", { headers: { "content-type": "text/html" } }) : new Response(null, { status: 404 }) },
    STORE: { idFromName: (name: string) => name, get: (_name: string) => ({ fetch: forwarded }) },
    PLAY_READ_KEY: key,
    ...(site ? { PLAY_SITE: site } : {})
  };
  const origin = `https://${site ?? "maker.test"}`;
  const url = `${origin}/_lab/plays`;
  const post = (fields: string, signal = "1") => worker.fetch(new Request(`${url}?${fields}`, {
    method: "POST", headers: { "x-lab-play": signal, cookie: "visitor=1", "user-agent": "browser details", "cf-connecting-ip": "192.0.2.1", referer: "https://borrower.test/private" }
  }), env);
  const read = (key: string) => worker.fetch(new Request(url, { headers: { authorization: `Bearer ${key}` } }), env);
  const hot = () => worker.fetch(new Request(`${origin}/hot.json`), env);
  return { db, post, read, hot, forwarded, env };
}

describe("Lab Worker play totals", () => {
  it("keeps private totals and Hot now separate for the same piece on two sites and keeps the Lab's original object", async () => {
    const key = "arcadia:site-plays:v1";
    const lab = fixture();
    const alpha = fixture(true, "alpha.test", "alpha-key");
    const beta = fixture(true, "beta.test", "beta-key");
    const objects = new Map([[key, lab], [`${key}:alpha.test`, alpha], [`${key}:beta.test`, beta]]);
    // All three requests deliberately share one binding. The configured site chooses its object.
    const get = vi.fn((id: string) => ({ fetch: objects.get(id)!.forwarded }));
    for (const source of objects.values()) source.env.STORE.get = get;
    try {
      for (let i = 0; i < 20; i++) await alpha.post("piece=game&host=borrower.test&plays=1&seconds=0");
      await beta.post("piece=game&host=borrower.test&plays=1&seconds=0");
      await lab.post("piece=game&host=borrower.test&plays=1&seconds=0");
      expect(await (await alpha.read("alpha-key")).json()).toMatchObject([{ piece: "game", plays: 20 }]);
      expect(await (await beta.read("beta-key")).json()).toMatchObject([{ piece: "game", plays: 1 }]);
      expect(await (await lab.read("test-only")).json()).toMatchObject([{ piece: "game", plays: 1 }]);
      expect((await beta.read("alpha-key")).status).toBe(404);
      expect(await (await alpha.hot()).json()).toMatchObject({ pieces: [{ id: "game", plays: 20 }] });
      expect(await (await beta.hot()).json()).toEqual({ pieces: [] });
      expect(await (await lab.hot()).json()).toEqual({ pieces: [] });
      expect(get).toHaveBeenCalledWith(key);
    } finally {
      for (const source of objects.values()) source.db.close();
    }
  });
  it("stores only UTC day, piece, host and totals, strips all request headers, and sets no cookie", async () => {
    const { db, post, read, forwarded } = fixture();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T23:59:00Z"));
      const first = await post("piece=game&host=borrower.test&plays=1&seconds=0&new=1&visitor=not-stored");
      expect(first.status).toBe(204);
      expect(first.headers.has("set-cookie")).toBe(false);
      expect([...forwarded.mock.calls[0][0].headers]).toEqual([]);
      expect(forwarded.mock.calls[0][0].url).toBe("https://counts/?piece=game&host=borrower.test&plays=1&seconds=0&new=1");
      await post("piece=game&host=borrower.test&plays=0&seconds=45");
      vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
      await post("piece=game&host=borrower.test&plays=0&seconds=15");
      await post("piece=game&host=maker.test&plays=1&seconds=0");
      expect(db.prepare("SELECT * FROM plays ORDER BY day, host").all()).toEqual([
        { day: "2026-12-21", piece: "game", host: "borrower.test", plays: 1, seconds: 45, newcomers: 1 },
        { day: "2026-12-22", piece: "game", host: "borrower.test", plays: 0, seconds: 15, newcomers: 0 },
        { day: "2026-12-22", piece: "game", host: "maker.test", plays: 1, seconds: 0, newcomers: 0 }
      ]);
      expect((await read("wrong")).status).toBe(404);
      const weekly = await read("test-only");
      expect(weekly.headers.has("set-cookie")).toBe(false);
      expect(parsePlayCounts(await weekly.text())).toEqual([
        { piece: "game", host: "borrower.test", plays: 1, seconds: 60, newcomers: 1 },
        { piece: "game", host: "maker.test", plays: 1, seconds: 0, newcomers: 0 }
      ]);
      vi.setSystemTime(new Date("2026-12-28T00:00:00Z"));
      expect(await (await read("test-only")).json()).toEqual([]);
    } finally {
      vi.useRealTimers();
      db.close();
    }
  });

  it("keeps every day's total per piece for good, and which site it came from for 35 days", async () => {
    const { db, post } = fixture();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-05T12:00:00Z"));
      await post("piece=game&host=borrower.test&plays=1&seconds=0&new=1");
      await post("piece=game&host=maker.test&plays=1&seconds=0&new=0");
      vi.setSystemTime(new Date("2026-02-09T12:00:00Z"));
      await post("piece=game&host=maker.test&plays=1&seconds=0&new=0");
      expect(db.prepare("SELECT host FROM plays WHERE day = '2026-01-05' ORDER BY host").all()).toEqual([{ host: "borrower.test" }, { host: "maker.test" }]);
      for (const at of ["2026-02-10T12:00:00Z", "2027-02-10T12:00:00Z"]) {
        vi.setSystemTime(new Date(at));
        await post("piece=game&host=maker.test&plays=1&seconds=0&new=0");
        expect(db.prepare("SELECT * FROM plays WHERE day = '2026-01-05'").all()).toEqual([{ day: "2026-01-05", piece: "game", host: "*", plays: 2, seconds: 0, newcomers: 1 }]);
      }
      expect(db.prepare("SELECT SUM(plays) AS plays FROM plays").all()).toEqual([{ plays: 5 }]);
    } finally {
      vi.useRealTimers();
      db.close();
    }
  });

  it("tells visitors only what's hot: shown pieces with 20 plays in 7 days, the recent first, with growth", async () => {
    const { db, post, hot } = fixture();
    const play = async (piece: string, times: number, fresh = 0) => {
      for (let i = 0; i < times; i++) await post(`piece=${piece}&host=maker.test&plays=1&seconds=0&new=${i < fresh ? 1 : 0}`);
    };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
      await play("game", 20);
      vi.setSystemTime(new Date("2026-12-27T12:00:00Z"));
      await play("game", 30, 12);
      await play("quiet", 19);
      await play("gone", 40);
      const answer = await hot();
      expect(answer.headers.get("cache-control")).toBe("public, max-age=300");
      expect(await answer.json()).toEqual({ pieces: [{ id: "game", title: "Game", plays: 30, newcomers: 12, growth: 50 }] });
      // What was played today is hotter than as much a few days ago; new plays show within 5 minutes.
      vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
      await play("quiet", 11);
      expect((await (await hot()).json()).pieces.map((p: { id: string; growth: number | null }) => [p.id, p.growth])).toEqual([["quiet", null], ["game", 50]]);
      await play("game", 20);
      expect((await (await hot()).json()).pieces[0].id).toBe("quiet");
      vi.setSystemTime(new Date("2026-12-29T12:06:00Z"));
      expect((await (await hot()).json()).pieces.map((p: { id: string }) => p.id)).toEqual(["game", "quiet"]);
    } finally {
      vi.useRealTimers();
      db.close();
    }
  });

  it("tells visitors nothing when the operator turned it off, and no numbers when the counter fails", async () => {
    const off = fixture(false);
    expect((await off.hot()).status).toBe(404);
    expect(off.forwarded).not.toHaveBeenCalled();
    off.db.close();
    const broken = fixture();
    broken.forwarded.mockRejectedValue(new Error("down"));
    expect((await (await broken.hot()).json()).pieces.every((p: { plays?: number }) => p.plays === undefined)).toBe(true);
    broken.db.close();
  });

  it("counts a flood of made-up sites as unknown, so the table and the answer stay small", async () => {
    const { db, post, read } = fixture();
    try {
      for (let i = 0; i < 130; i++) await post(`piece=game&host=site-${i}.test&plays=1&seconds=0&new=0`);
      const rows = (await (await read("test-only")).json()) as { host: string; plays: number }[];
      expect(rows).toHaveLength(101);
      expect(rows.find((r) => r.host === "unknown")?.plays).toBe(30);
    } finally {
      db.close();
    }
  });

  it("adds the newcomers column to a site published before they were counted", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE plays (day TEXT, piece TEXT, host TEXT, plays INTEGER, seconds INTEGER, PRIMARY KEY (day, piece, host))");
    db.exec("INSERT INTO plays VALUES ('2026-12-28', 'game', 'maker.test', 4, 60)");
    const sql = { exec: (query: string, ...args: string[]) => (query.startsWith("SELECT") ? { toArray: () => db.prepare(query).all(...args) } : (db.prepare(query).run(...args), { toArray: () => [] })) };
    for (let i = 0; i < 2; i++) new LabStore({ storage: { sql } });
    expect(db.prepare("SELECT * FROM plays").all()).toEqual([{ day: "2026-12-28", piece: "game", host: "maker.test", plays: 4, seconds: 60, newcomers: 0 }]);
    db.close();
  });

  it("rejects unknown pieces, full URLs, IP addresses, and cross-origin submissions", async () => {
    const { db, post, forwarded } = fixture();
    try {
      expect((await post("piece=hidden&host=borrower.test&plays=1&seconds=0")).status).toBe(404);
      expect((await post("piece=game&host=https://borrower.test/a&plays=1&seconds=0")).status).toBe(400);
      expect((await post("piece=game&host=192.0.2.1&plays=1&seconds=0")).status).toBe(400);
      expect((await post("piece=game&host=borrower.test&plays=1&seconds=0", "")).status).toBe(400);
      expect((await post("piece=game&host=borrower.test&plays=0&seconds=5&new=1")).status).toBe(400);
      expect((await post("piece=game&host=borrower.test&plays=1&seconds=0&new=yes")).status).toBe(400);
      expect(forwarded).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });
});
