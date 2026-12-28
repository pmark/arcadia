/**
 * Reads another site's page for Your site (docs/design/lab-site/README.md, sections 6 and 7): only public https: on its usual
 * port, within a time and size limit. Every address a name resolves to, and every redirect, is checked again, and the
 * connection goes to the very address checked, so a name can't be pointed at this computer between the check and the read.
 */
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

// Two lists: Node matches an IPv4 address against IPv6 rules for mapped addresses, which would refuse every one.
const BLOCKED4 = new BlockList();
const BLOCKED6 = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) BLOCKED4.addSubnet(net, bits, "ipv4");
// Mapped, NAT64 and 6to4 addresses can carry a private IPv4 one inside, so they are refused whole.
for (const [net, bits] of [["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) BLOCKED6.addSubnet(net, bits, "ipv6");

/** A public address: none of this computer, a private or link-local network, or a reserved range. */
export function publicAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(bare);
  return family === 4 ? !BLOCKED4.check(bare, "ipv4") : family === 6 && !BLOCKED6.check(bare, "ipv6");
}

export class Refused extends Error {}

export interface Got { status: number; location: string | null; type: string; body: AsyncIterable<Buffer>; close(): void }
/** One GET of `url`, connecting to `ip` only. */
export type Getter = (url: URL, ip: string, signal: AbortSignal, authorization?: string) => Promise<Got>;
export interface FetchOptions { resolve?: (host: string) => Promise<string[]>; get?: Getter; timeoutMs?: number; maxBytes?: number; maxRedirects?: number; authorization?: string }

const resolveAll = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

const httpsGet: Getter = (url, ip, signal, authorization) =>
  new Promise((resolve, reject) => {
    const family = isIP(ip);
    const req = request(url, { method: "GET", signal, headers: { accept: "text/html, image/*;q=0.9", "user-agent": "ArcadiaLabSite/1", ...(authorization ? { authorization } : {}) }, lookup: (_h, o, cb) => ((o as { all?: boolean }).all ? (cb as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ip, family }]) : cb(null, ip, family)) }, (res) =>
      resolve({ status: res.statusCode ?? 0, location: typeof res.headers.location === "string" ? res.headers.location : null, type: String(res.headers["content-type"] ?? ""), body: res, close: () => res.destroy() })
    );
    req.on("error", reject);
    req.end();
  });

/** Why `url` may not be read, or null. */
export function addressProblem(url: URL): string | null {
  if (url.protocol !== "https:") return `${url.protocol.replace(/:$/, "")} isn't https, so the host won't read it.`;
  if (url.username || url.password) return "An address with a name and password in it isn't read.";
  if (url.port) return "Only the usual https port is read.";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !publicAddress(host)) return `${host} is this computer or a private network, so the host won't read it.`;
  if (!isIP(host) && (!host.includes(".") || /\.(localhost|local|internal|lan|home|arpa)$/i.test(host) || host.toLowerCase() === "localhost")) return `${host} isn't a public name, so the host won't read it.`;
  return null;
}

/** GETs a public https: address, following up to four redirects, each checked again. Throws Refused with a plain reason. */
export async function fetchPublic(address: string, opts: FetchOptions = {}): Promise<{ url: string; type: string; body: Buffer }> {
  const { resolve = resolveAll, get = httpsGet, timeoutMs = 8000, maxBytes = 1_000_000, maxRedirects = 4 } = opts;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    let url = new URL(address);
    for (let hop = 0; ; hop++) {
      const problem = addressProblem(url);
      if (problem) throw new Refused(problem);
      const host = url.hostname.replace(/^\[|\]$/g, "");
      const ips = isIP(host) ? [host] : await resolve(host).catch(() => [] as string[]);
      if (!ips.length) throw new Refused(`${host} couldn't be found.`);
      const bad = ips.find((ip) => !publicAddress(ip));
      if (bad) throw new Refused(`${host} points at ${bad}, this computer or a private network, so the host won't read it.`);
      const got = opts.authorization ? await get(url, ips[0], abort.signal, opts.authorization) : await get(url, ips[0], abort.signal);
      if (got.status >= 300 && got.status < 400 && got.location) {
        got.close();
        if (opts.authorization || hop >= maxRedirects) throw new Refused("It sent the host round too many redirects.");
        url = new URL(got.location, url);
        continue;
      }
      if (got.status !== 200) {
        got.close();
        throw new Refused(`${host} answered ${got.status}.`);
      }
      const parts: Buffer[] = [];
      let size = 0;
      for await (const chunk of got.body) {
        size += chunk.length;
        if (size > maxBytes) {
          got.close();
          throw new Refused(`It is larger than ${Math.round(maxBytes / 1000)} kB, so the host stopped reading.`);
        }
        parts.push(chunk);
      }
      return { url: url.href, type: got.type.split(";")[0].trim().toLowerCase(), body: Buffer.concat(parts) };
    }
  } catch (error) {
    if (abort.signal.aborted) throw new Refused(`It took longer than ${Math.round(timeoutMs / 1000)} seconds.`, { cause: error });
    throw error instanceof Refused ? error : new Refused(error instanceof Error ? error.message : String(error), { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|apos|#(\d+)|#x([0-9a-f]+));/gi, (m, n: string, d?: string, x?: string) => (d ? String.fromCodePoint(Number(d)) : x ? String.fromCodePoint(parseInt(x, 16)) : ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" } as Record<string, string>)[n.toLowerCase()] ?? m));
const clean = (s: string | undefined, max: number) => (s ? decode(s).replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A page's title, line and picture address (https: only), all as plain text. */
export function linkDetails(html: string, base: string): { title: string; line: string; picture: string | null } {
  const head = html.slice(0, 200_000);
  const meta = (key: string) => {
    for (const tag of head.match(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) ?? []) {
      const attr = (a: string) => new RegExp(`\\b${a}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
      const k = attr("property") ?? attr("name");
      if ((k?.[2] ?? k?.[3])?.toLowerCase() === key) return (attr("content")?.[2] ?? attr("content")?.[3]) || undefined;
    }
    return undefined;
  };
  const title = clean(meta("og:title") ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1], 60) || new URL(base).host;
  let picture: string | null = null;
  try {
    const at = meta("og:image") ?? meta("twitter:image");
    if (at) picture = new URL(decode(at), base).protocol === "https:" ? new URL(decode(at), base).href : null;
  } catch {
    picture = null;
  }
  return { title, line: clean(meta("og:description") ?? meta("description"), 160), picture };
}
