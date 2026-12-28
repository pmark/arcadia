const PATH = "/_lab/plays";
const PIECE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
const reply = (status) => new Response(null, { status, headers: { "cache-control": "no-store" } });
const day = (date) => date.toISOString().slice(0, 10);

// A separate object from all legacy game saves, using the existing SQLite class.
// Only the Worker can call it, with a newly made request carrying aggregate fields.
export class LabStore {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS plays (
      day TEXT, piece TEXT, host TEXT, plays INTEGER, seconds INTEGER,
      PRIMARY KEY (day, piece, host)
    )`);
  }

  fetch(request) {
    const today = new Date();
    const monday = new Date(today);
    monday.setUTCDate(today.getUTCDate() - (today.getUTCDay() + 6) % 7);
    this.sql.exec("DELETE FROM plays WHERE day < ?", day(monday));
    if (request.method === "GET") {
      const rows = this.sql.exec("SELECT piece, host, SUM(plays) AS plays, SUM(seconds) AS seconds FROM plays GROUP BY piece, host ORDER BY piece, host").toArray();
      return Response.json(rows, { headers: { "cache-control": "no-store" } });
    }
    const fields = new URL(request.url).searchParams;
    this.sql.exec(`INSERT INTO plays VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (day, piece, host) DO UPDATE SET
      plays = plays + excluded.plays, seconds = seconds + excluded.seconds`,
    day(today), fields.get("piece"), fields.get("host"), Number(fields.get("plays")), Number(fields.get("seconds")));
    return reply(204);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== PATH) return env.ASSETS.fetch(request);
    if (!env.STORE) return reply(503);
    const store = () => env.STORE.get(env.STORE.idFromName("arcadia:site-plays:v1"));
    // The Operator host alone reads the aggregates. The key is never in an asset.
    if (request.method === "GET") {
      if (!env.PLAY_READ_KEY || request.headers.get("authorization") !== `Bearer ${env.PLAY_READ_KEY}`) return reply(404);
      return store().fetch(new Request("https://counts/"));
    }
    if (request.method !== "POST") return reply(405);
    // Cross-origin pages cannot add this header without a successful CORS preflight.
    if (request.headers.get("x-lab-play") !== "1" || url.search.length > 512) return reply(400);
    const piece = url.searchParams.get("piece") ?? "";
    const host = url.searchParams.get("host") ?? "";
    const plays = url.searchParams.get("plays");
    const seconds = url.searchParams.get("seconds") ?? "";
    if (!PIECE.test(piece) || host.length > 253 || (host !== "unknown" && !HOST.test(host)) ||
        !/^(?:0|[1-9][0-9]?)$/.test(seconds) || Number(seconds) > 60 ||
        !((plays === "1" && seconds === "0") || (plays === "0" && Number(seconds) > 0))) return reply(400);
    // Only a running, published experiment has a shell. Hidden, missing, links and posts cannot count.
    const shell = await env.ASSETS.fetch(new Request(new URL(`/play/${piece}/`, url)));
    if (shell.status !== 200 || !shell.headers.get("content-type")?.startsWith("text/html")) return reply(404);
    const fields = new URLSearchParams({ piece, host, plays, seconds });
    return store().fetch(new Request(`https://counts/?${fields}`, { method: "POST" }));
  }
};
