/**
 * Where a project runs (docs/design/library/where-it-runs.md). Mirrors
 * src/loop/types.ts (PlaceLink, PLACE_KINDS, LINKS_MAX) and src/loop/places.ts
 * (the checks), so the app refuses what the loop would refuse before it asks.
 *
 * A project's links come from two places: the operator's own (saved in its
 * settings as `links`) and the ones Arcadia finds itself (`found` on the
 * project read: its GitHub repo, the Lab's share address), which are never
 * stored and can't be removed.
 */

export const PLACE_KINDS = ["live", "preview", "dev", "tool"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export interface PlaceLink {
  kind: PlaceKind;
  name: string;
  url: string;
}

/** A link Arcadia found itself. */
export type FoundLink = PlaceLink & { found: true };

export const LINKS_MAX = 30;
export const PLACE_NAME_MAX = 80;
export const PLACE_URL_MAX = 500;

/** The kinds' words, in the order the list groups them. */
export const PLACE_KIND_WORD: Record<PlaceKind, string> = { live: "Live", preview: "Preview", dev: "Dev server", tool: "Tool" };

/** Hosts that mean "this device": on a phone they point at the phone, not the Mac. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || /^127(\.\d{1,3}){3}$/.test(host) || host === "::1" || host === "0.0.0.0";
}

/** Whether a link only opens on the Mac that runs Arcadia (a loopback address). `away` in placeLabel: the app is open on another device. */
export function macOnly(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** What a row shows of the address: the host, with its port, and no "www.". */
export function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return u.host.replace(/^www\./, "") + (u.pathname !== "/" && u.hostname === "github.com" ? u.pathname.replace(/\/$/, "") : "");
  } catch {
    return url;
  }
}

const TOOL_HOSTS = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|dash\.cloudflare\.com|appstoreconnect\.apple\.com|console\.firebase\.google\.com|analytics\.google\.com|vercel\.com|app\.netlify\.com|dashboard\.stripe\.com|sentry\.io)$/;

/** The kind a new address most likely is; the operator can change it. */
export function guessKind(url: string): PlaceKind {
  let u: URL;
  try {
    u = new URL(url.trim().includes("://") ? url.trim() : `https://${url.trim()}`);
  } catch {
    return "live";
  }
  const host = u.hostname.toLowerCase();
  if (isLoopbackHost(host) || /\.local$/.test(host)) return "dev";
  if (host === "testflight.apple.com" || /(^|[.-])(preview|staging|stage|pr-\d+)([.-]|$)/.test(host) || /\.pages\.dev$/.test(host) && host.split(".").length > 3) return "preview";
  if (TOOL_HOSTS.test(host) || (host === "play.google.com" && u.pathname.startsWith("/console"))) return "tool";
  return "live";
}

/** "numbertrek.com" becomes "https://numbertrek.com/": a bare host gets https, a loopback host http. */
export function withScheme(text: string): string {
  const t = text.trim();
  if (!t || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return t;
  // A bracketed IPv6 host keeps its brackets ([::1]:5173); any other host ends at the first / : ? or #.
  const host = t.startsWith("[") && t.includes("]") ? t.slice(0, t.indexOf("]") + 1) : t.split(/[/:?#]/)[0];
  return `${isLoopbackHost(host) ? "http" : "https"}://${t}`;
}

/** An address as it is saved: http(s), no user name or password. Throws a sentence otherwise. */
export function placeUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("A link needs an address.");
  if (value.trim().length > PLACE_URL_MAX) throw new Error(`A link's address is at most ${PLACE_URL_MAX} characters.`);
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${value.trim()} isn't a web address. Start it with https:// or http://.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("A link must be an https:// or http:// address.");
  if (url.username || url.password) throw new Error("A link can't carry a user name or password.");
  return url.href;
}

/** The link list as the loop saves it (src/loop/places.ts checkPlaceLinks). Throws a sentence for the operator. */
export function checkPlaceLinks(value: unknown): PlaceLink[] {
  if (!Array.isArray(value)) throw new Error("links must be a list.");
  if (value.length > LINKS_MAX) throw new Error(`A project keeps at most ${LINKS_MAX} links (this list has ${value.length}).`);
  const seen = new Set<string>();
  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Link ${index + 1} must be an object with kind, name and url.`);
    const { kind, name, url } = raw as Record<string, unknown>;
    if (typeof kind !== "string" || !(PLACE_KINDS as readonly string[]).includes(kind)) throw new Error(`Link ${index + 1}'s kind must be one of ${PLACE_KINDS.join(", ")}.`);
    if (typeof name !== "string" || !name.replace(/\s+/g, " ").trim()) throw new Error(`Link ${index + 1} needs a name.`);
    const tidy = name.replace(/\s+/g, " ").trim();
    if (tidy.length > PLACE_NAME_MAX) throw new Error(`A link's name is at most ${PLACE_NAME_MAX} characters.`);
    const address = placeUrl(url);
    if (seen.has(address)) throw new Error(`${address} is listed twice.`);
    seen.add(address);
    return { kind: kind as PlaceKind, name: tidy, url: address };
  });
}

/** Found links first within each kind, then the operator's in their order; an operator link with a found address replaces it. */
export function allLinks(own: readonly PlaceLink[] | undefined, found: readonly FoundLink[] | undefined): (PlaceLink | FoundLink)[] {
  const mine = own ?? [];
  const taken = new Set(mine.map((l) => l.url));
  const merged: (PlaceLink | FoundLink)[] = [...(found ?? []).filter((l) => !taken.has(l.url)), ...mine];
  return PLACE_KINDS.flatMap((kind) => merged.filter((l) => l.kind === kind));
}

/** The row's whole accessible name: "Number Trek site, live, numbertrek.com, opens in a new tab." */
export function placeLabel(link: PlaceLink, away: boolean): string {
  const where = macOnly(link.url) && away ? "opens only on the Mac" : "opens in a new tab";
  return `${link.name}, ${PLACE_KIND_WORD[link.kind].toLowerCase()}, ${hostOf(link.url)}, ${where}.`;
}
