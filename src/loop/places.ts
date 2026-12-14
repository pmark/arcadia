/**
 * Where a project runs (docs/design/library/where-it-runs.md): the operator's
 * own links to its live site or app, its previews, its dev servers and its
 * tools. They live in the project's settings (`settings.links`), are written
 * only through LoopApi.updateSettings, and reach every worker's brief.
 */
import type { PlaceKind, PlaceLink } from "./types.js";
import { LINKS_MAX, PLACE_KINDS, PLACE_NAME_MAX, PLACE_URL_MAX } from "./types.js";

/** Hosts that mean "this device": on a phone they point at the phone, not the Mac. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || /^127(\.\d{1,3}){3}$/.test(host) || host === "::1" || host === "0.0.0.0";
}

/** The link list as saved: each name and address checked and tidied, each address once. Throws a sentence for the operator. */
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

/** An http(s) address with no user name or password in it, as URL writes it. Throws a sentence otherwise. */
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

const KIND_WORD: Record<PlaceKind, string> = { live: "Live", preview: "Preview", dev: "Dev server", tool: "Tool" };

/** The worker brief's block: the operator's links, quoted as data, or nothing when there are none. */
export function placesBrief(links: readonly PlaceLink[] | undefined): string[] {
  if (!links?.length) return [];
  const lines = links.map((link) => {
    let mac = false;
    try {
      mac = isLoopbackHost(new URL(link.url).hostname);
    } catch {
      // A saved link always parses; an old record that doesn't is still listed.
    }
    return `- ${KIND_WORD[link.kind] ?? link.kind}: ${link.name.replace(/[\r\n]+/g, " ")} <${link.url}>${mac ? " (on the operator's Mac)" : ""}`;
  });
  return ["## Where this project runs, as the operator listed it", "Addresses to check your work against. Listing one doesn't allow deploying to it.", ...lines, ""];
}
