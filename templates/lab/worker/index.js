/*
 * The Lab's one Worker: the public site's files come from static assets
 * (public-site/, built from only the shown pieces), and
 * /_lab/kv/<experiment>/<key> is a shown experiment's store, one Durable
 * Object per experiment. Same API as the Arcadia Operator app's
 * local store (apps/web/server/lab.ts in Arcadia).
 */
import { DurableObject } from "cloudflare:workers";

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KEY = /^[A-Za-z0-9._:-]{1,200}$/;
const keyOk = (key) => KEY.test(key) && !/^\.+$/.test(key);
const bytes = (text) => new TextEncoder().encode(text).length;
const MAX_VALUE = 64 * 1024;
const MAX_KEYS = 1000;

const json = (status, value) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

export class LabStore extends DurableObject {
  async fetch(request) {
    const key = new URL(request.url).searchParams.get("key") ?? "";
    const storage = this.ctx.storage;
    if (!key) {
      const keys = [...(await storage.list({ limit: MAX_KEYS })).keys()];
      return json(200, { keys });
    }
    if (request.method === "GET") {
      // A missing key reads as null, as on the Operator app.
      const value = await storage.get(key);
      return json(200, { value: value === undefined ? null : value });
    }
    const text = await request.text();
    if (bytes(text) > MAX_VALUE + 1024) return json(413, { message: "Values are up to 64 KB" });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { message: "Send { value } or { remove: true } as JSON" });
    }
    if (body && typeof body === "object" && body.remove === true) {
      await storage.delete(key);
      return json(200, { ok: true });
    }
    if (!body || typeof body !== "object" || !("value" in body)) return json(400, { message: "Send { value } or { remove: true } as JSON" });
    if (bytes(JSON.stringify(body.value ?? null)) > MAX_VALUE) return json(413, { message: "Values are up to 64 KB" });
    if ((await storage.get(key)) === undefined && (await storage.list({ limit: MAX_KEYS })).size >= MAX_KEYS) {
      return json(413, { message: "An experiment keeps up to 1,000 keys" });
    }
    await storage.put(key, body.value);
    return json(200, { ok: true });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = /^\/_lab\/kv\/([^/]+)\/([^/]*)$/.exec(url.pathname);
    if (!match) return env.ASSETS.fetch(request);
    // Only an experiment's own pages ask (their origin is theirs once deployed); a foreign page's Origin is refused.
    const from = request.headers.get("origin");
    if (from && from !== url.origin) return json(403, { message: "The store answers only the Lab's own pages" });
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" } });
    }
    let name, key;
    try {
      name = decodeURIComponent(match[1]);
      key = decodeURIComponent(match[2]);
    } catch {
      return json(400, { message: "That address isn't one the store knows" });
    }
    // Only an experiment that is really here gets a store, so a stranger can't make stores at will.
    if (!NAME.test(name) || !(await env.ASSETS.fetch(new URL(`/${name}/experiment.json`, url))).ok) return json(404, { message: "No such experiment" });
    if (key && !keyOk(key)) return json(400, { message: "A key is 1 to 200 letters, numbers or . _ : -" });
    if (request.method !== "GET" && !(request.method === "POST" && key)) return json(405, { message: "GET a key or the list; POST a key" });
    const stub = env.STORE.get(env.STORE.idFromName(name));
    return stub.fetch(`https://store/?key=${encodeURIComponent(key)}`, { method: request.method, body: request.method === "POST" ? request.body : undefined });
  }
};
