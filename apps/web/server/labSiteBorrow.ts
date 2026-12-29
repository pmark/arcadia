/**
 * Borrowing (docs/design/lab-site/README.md, section 7): reads another Arcadia site's /lab-site.json with the same
 * guarded reading as a link (publicFetch.ts: public https: only, every name and redirect checked, a time and size
 * limit), and keeps from it only plain text and https: addresses on that very site. Nothing it reads ever runs here.
 */
import type { BorrowablePiece, BorrowableSite } from "../src/contract/labSite.ts";
import { Refused, addressProblem, fetchPublic, type FetchOptions } from "./publicFetch.ts";

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KINDS = new Set(["experiment", "link", "post"]);
const TYPES = new Set(["game", "puzzle", "music", "art", "tool", "other"]);
/** The most pieces read from one list. */
export const MAX_BORROWABLE = 200;

/** Plain text: no control or direction-changing characters, one line, at most `max` characters; or null. */
export function plain(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim();
  return s ? [...s].slice(0, max).join("") : null;
}

/** An address on the list's own site (relative to the list), https: and without a name or password; or null. */
export function onSite(v: unknown, list: URL): string | null {
  if (typeof v !== "string" || !v.trim() || v.length > 2000) return null;
  try {
    const url = new URL(v.trim(), list);
    return url.protocol === "https:" && url.origin === list.origin && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Where a pasted address's list could be: the address itself when it names one, else beside it, then at the site's root. */
export function listAddresses(address: string): string[] {
  const url = new URL(address);
  url.hash = "";
  url.search = "";
  if (url.pathname.endsWith("/lab-site.json")) return [url.href];
  const beside = new URL("lab-site.json", url.pathname.endsWith("/") ? url : new URL(`${url.pathname}/`, url)).href;
  const root = new URL("/lab-site.json", url).href;
  return beside === root ? [root] : [beside, root];
}

/** A /lab-site.json read from `at` (where it was read, after redirects), or why it isn't one. */
export function readSiteList(body: string, at: string): BorrowableSite | string {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    return "it has no Arcadia site list";
  }
  const list = new URL(at);
  const d = (doc && typeof doc === "object" && !Array.isArray(doc) ? doc : {}) as Record<string, unknown>;
  if (d.version !== 1 || !Array.isArray(d.pieces)) return "it has no Arcadia site list this version reads";
  const name = plain(d.name, 60) ?? list.host;
  const maker = plain(d.maker, 60) ?? name;
  const pieces: BorrowablePiece[] = [];
  const seen = new Set<string>();
  for (const raw of d.pieces.slice(0, MAX_BORROWABLE) as Record<string, unknown>[]) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !NAME.test(raw.id) || seen.has(raw.id)) continue;
    const kind = typeof raw.kind === "string" && KINDS.has(raw.kind) ? (raw.kind as BorrowablePiece["kind"]) : null;
    const embed = raw.embed && typeof raw.embed === "object" ? (raw.embed as Record<string, unknown>) : {};
    // Only what the maker offers for others' pages, at the size a borrowed piece is framed in.
    if (!kind || typeof embed[showFor(kind)] !== "string") continue;
    seen.add(raw.id);
    pieces.push({ id: raw.id, kind, type: typeof raw.type === "string" && TYPES.has(raw.type) ? raw.type : "other", title: plain(raw.title, 60) ?? raw.id, line: plain(raw.line, 160), maker, page: onSite(raw.page, list) ?? new URL(`${raw.id}/`, list).href, picture: onSite(raw.picture, list) });
  }
  return { address: new URL("./", list).href, name, maker, pieces };
}

/** The maker's size a borrowed piece is framed in: a running piece as its player, a link or post as its card. */
export const showFor = (kind: BorrowablePiece["kind"]) => (kind === "experiment" ? "player" : "card");

/**
 * Reads `address` as another Arcadia site: its list beside the address, or at its root. A refused address throws
 * Refused with a plain reason; an address that is a public site but not an Arcadia one gives that reason as a string.
 */
export async function findSite(address: string, opts?: FetchOptions): Promise<BorrowableSite | string> {
  const problem = addressProblem(new URL(address));
  if (problem) throw new Refused(problem);
  let why = "it has no Arcadia site list";
  for (const at of listAddresses(address)) {
    try {
      const got = await fetchPublic(at, { ...opts, maxBytes: 500_000 });
      const site = readSiteList(got.body.toString("utf8"), got.url);
      if (typeof site !== "string") return site;
      why = site;
    } catch (error) {
      if (!(error instanceof Refused) || /this computer or a private network|isn.t a public name/.test(error.message)) throw error;
      why = error.message;
    }
  }
  return why;
}

/** The site.json entry for a borrowed piece: only its addresses, words, maker and picture address. */
export function borrowedEntry(id: string, site: BorrowableSite, p: BorrowablePiece): Record<string, unknown> {
  return { id, kind: "borrowed", shown: true, address: p.page, site: site.address, from: p.id, show: showFor(p.kind), title: p.title, ...(p.line ? { line: p.line } : {}), maker: site.maker, type: p.type, ...(p.picture ? { picture: p.picture } : {}) };
}
