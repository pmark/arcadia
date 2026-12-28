const PATH = "/_lab/plays";
const PIECE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
const reply = (status) => new Response(null, { status, headers: { "cache-control": "no-store" } });
const day = (date) => date.toISOString().slice(0, 10);
const daysBefore = (date, days) => day(new Date(date.getTime() - days * 86_400_000));
/** How long a day keeps which site each play came from. After that only the day's total per piece stays, for good. */
const HOST_DAYS = 35;
/** The host an older day's total is kept under. */
const ALL = "*";
/** The most sites one piece's day tells apart; plays from any more count as "unknown". Anyone can send a host name. */
const MAX_HOSTS = 100;

// A separate object from all legacy game saves, using the existing SQLite class.
// Only the Worker can call it, with a newly made request carrying aggregate fields.
export class LabStore {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS plays (
      day TEXT, piece TEXT, host TEXT, plays INTEGER, seconds INTEGER,
      newcomers INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, piece, host)
    )`);
    // A site published before newcomers were counted has the table without that column.
    if (!this.sql.exec("SELECT name FROM pragma_table_info('plays') WHERE name = 'newcomers'").toArray().length)
      this.sql.exec("ALTER TABLE plays ADD COLUMN newcomers INTEGER NOT NULL DEFAULT 0");
  }

  fetch(request) {
    const today = new Date();
    const monday = new Date(today);
    monday.setUTCDate(today.getUTCDate() - (today.getUTCDay() + 6) % 7);
    if (request.method === "GET") {
      const rows = this.sql.exec("SELECT piece, host, SUM(plays) AS plays, SUM(seconds) AS seconds, SUM(newcomers) AS newcomers FROM plays WHERE day >= ? GROUP BY piece, host ORDER BY piece, host", day(monday)).toArray();
      return Response.json(rows, { headers: { "cache-control": "no-store" } });
    }
    this.fold(today);
    const fields = new URL(request.url).searchParams;
    const piece = fields.get("piece");
    let host = fields.get("host");
    const hosts = this.sql.exec("SELECT host FROM plays WHERE day = ? AND piece = ?", day(today), piece).toArray();
    if (hosts.length >= MAX_HOSTS && !hosts.some((row) => row.host === host)) host = "unknown";
    this.sql.exec(`INSERT INTO plays (day, piece, host, plays, seconds, newcomers) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (day, piece, host) DO UPDATE SET
      plays = plays + excluded.plays, seconds = seconds + excluded.seconds, newcomers = newcomers + excluded.newcomers`,
    day(today), piece, host, Number(fields.get("plays")), Number(fields.get("seconds")), Number(fields.get("new")));
    return reply(204);
  }

  // Once a day: days past HOST_DAYS become one total per piece, so how a piece grew stays known and the table small.
  fold(today) {
    if (this.folded === day(today)) return;
    const before = daysBefore(today, HOST_DAYS);
    this.sql.exec(`INSERT INTO plays (day, piece, host, plays, seconds, newcomers)
      SELECT day, piece, '${ALL}', SUM(plays), SUM(seconds), SUM(newcomers) FROM plays
      WHERE day < ? AND host <> '${ALL}' GROUP BY day, piece
      ON CONFLICT (day, piece, host) DO UPDATE SET
      plays = plays + excluded.plays, seconds = seconds + excluded.seconds, newcomers = newcomers + excluded.newcomers`, before);
    this.sql.exec(`DELETE FROM plays WHERE day < ? AND host <> '${ALL}'`, before);
    this.folded = day(today);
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
    // "1" when this browser hadn't played the piece before; a page cached from an older version leaves it out.
    const isNew = url.searchParams.get("new") ?? "0";
    if (!PIECE.test(piece) || host.length > 253 || (host !== "unknown" && !HOST.test(host)) ||
        !/^(?:0|[1-9][0-9]?)$/.test(seconds) || Number(seconds) > 60 ||
        !((plays === "1" && seconds === "0") || (plays === "0" && Number(seconds) > 0)) ||
        !(isNew === "0" || (isNew === "1" && plays === "1"))) return reply(400);
    // Only a running, published experiment has a shell. Hidden, missing, links and posts cannot count.
    const shell = await env.ASSETS.fetch(new Request(new URL(`/play/${piece}/`, url)));
    if (shell.status !== 200 || !shell.headers.get("content-type")?.startsWith("text/html")) return reply(404);
    const fields = new URLSearchParams({ piece, host, plays, seconds, new: isNew });
    return store().fetch(new Request(`https://counts/?${fields}`, { method: "POST" }));
  }
};
