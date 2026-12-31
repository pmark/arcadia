/**
 * Your site (docs/design/lab-site/README.md, section 6): the Lab's own public
 * site, kept in the Lab's site/ files (templates/lab/site/FORMAT.md) and
 * changed one small change at a time from #/lab/site. Nothing here publishes.
 * Server: server/labSite.ts. Set ARCADIA_LAB_SITE=0 to turn it off.
 */
import { EXPERIMENT_NAME } from "./lab.ts";

/** Under the operator API prefix. */
export const LAB_SITE_PATH = "/lab/site";
/** A piece's picture, GET /lab/site/cover/<piece>. */
export const LAB_SITE_COVER_PREFIX = "/lab/site/cover/";
/** POST: builds what Publish will send and opens it privately (server/labSitePublish.ts). */
export const LAB_SITE_PREVIEW_PATH = "/lab/site/preview";
export const LAB_SITE_PUBLISH_PATH = "/lab/site/publish";

/** What will change against what is live, by title. */
export interface SiteChanges {
  /** False when nothing was published from here yet: everything listed goes up. */
  live: boolean;
  /** "New page: …", "Changed: …", "Taken off: …", and the look. */
  pages: string[];
  /** Pieces that become public. */
  up: string[];
  /** Pieces taken down. */
  down: string[];
  /** Published files with new content, grouped by their first folder. */
  updated?: string[];
}

/** The plain list: one line per change, or one saying there is none. */
export function changeLines(c: SiteChanges): string[] {
  const lines = [...c.pages, ...c.up.map((t) => `Becomes public: ${t}`), ...c.down.map((t) => `Taken down: ${t}`), ...(c.updated ?? []).map((area) => `Published files change: ${area}`)];
  return lines.length ? lines : ["Nothing changes against what is live."];
}

export interface SitePreview {
  id?: string;
  /** The private address of the exact build Publish will send, under its own token. */
  href: string | null;
  files: number;
  changes: SiteChanges;
  /** What the builder left out, named. */
  left: string[];
}

export interface SitePublishReview {
  confirmation: string;
  address: string;
  preview: SitePreview;
  legacy: string[];
}

export interface SitePublished {
  address: string;
  view: LabSiteView;
}

/** As in templates/lab/scripts/site/pages.mjs. */
export const SITE_LAYOUTS = ["front", "feed", "wall", "gallery"] as const;
export type SiteLayout = (typeof SITE_LAYOUTS)[number];
export const LAYOUT_NAME: Record<SiteLayout, string> = { front: "Front page", feed: "Feed", wall: "Wall", gallery: "Gallery" };
/** Names the site keeps for itself (templates/lab/scripts/build-site.mjs RESERVED), never a page's. */
export const SITE_RESERVED = ["_lab", "play", "pieces", "posts", "covers", "fonts", "embed", "embed.js", "site.js", "lab-site.json", "feed.xml", "index.html"];
export const PAGE_ID = EXPERIMENT_NAME;
export const SITE_SIZES = ["small", "medium", "large"] as const;
export type SiteSize = (typeof SITE_SIZES)[number];
/** What each layout lets the operator change about a placed piece (pages.mjs and site.css draw only these). */
export const LAYOUT_OFFERS: Record<SiteLayout, { sizes: boolean; order: boolean }> = { front: { sizes: true, order: true }, feed: { sizes: false, order: false }, wall: { sizes: true, order: true }, gallery: { sizes: false, order: true } };
export interface SitePlace { piece: string; size: SiteSize }
/** The look's colours, as in templates/lab/scripts/site/looks/<name>.json. */
export const LOOK_COLORS = ["paper", "ink", "soft", "rule", "accent", "onAccent", "tile", "tileInk", "drawn", "drawnInk"] as const;
export type LookColor = (typeof LOOK_COLORS)[number];
/** A look Iris made from words: kept in site.json as the look itself, on a shipped look's shape. */
export interface LookSpec { label: string; base: "newsprint" | "night"; scheme: "light" | "dark"; colors: Partial<Record<LookColor, string>> }
export interface SiteLook { name: string; label: string; scheme: "light" | "dark"; colors: Record<LookColor, string>; made: boolean }

export interface SitePage {
  id: string;
  title: string;
  layout: SiteLayout;
  /** How many pieces it places (or, without places, how many shown pieces it lists). */
  pieces: number;
  /** Its pieces in order, as visitors see them (without places in site.json: every shown piece, small). */
  places: SitePlace[];
}

/** "live": on the public site; "up": goes up when you publish; "down": comes down when you publish; "you": only you. */
export type PieceStatus = "live" | "up" | "down" | "you";

export interface SitePiece {
  id: string;
  kind: "experiment" | "link" | "post" | "borrowed";
  title: string;
  shown: boolean;
  /** Others may put it on their sites. */
  embed: boolean;
  status: PieceStatus;
  /** Its picture on this host (LAB_SITE_COVER_PREFIX…), or null: the site draws a title card. */
  cover: string | null;
  /** Its line; a post's date (YYYY-MM-DD) and words; a link's address. */
  line: string | null;
  date: string | null;
  words: string | null;
  address: string | null;
  /** A borrowed piece's maker, by name. */
  maker?: string | null;
}

/** A piece another Arcadia site lists in its /lab-site.json for others to embed, read as plain text and https: addresses only. */
export interface BorrowablePiece { id: string; kind: "experiment" | "link" | "post"; type: string; title: string; line: string | null; maker: string; page: string; picture: string | null }
/** Another Arcadia site, from its /lab-site.json: `address` is where that list is, the maker's own site. */
export interface BorrowableSite { address: string; name: string; maker: string; pieces: BorrowablePiece[] }

/** What the operator reads before borrowing from `site`, every time. */
export function borrowNotice(site: Pick<BorrowableSite, "address" | "maker">): string {
  const host = new URL(site.address).host;
  return `A piece you add from here keeps running from ${host}, made by ${site.maker}, with their name and link. ${site.maker} can change it or take it down at any time; if they do, it leaves your site by itself.`;
}

/** `newcomers`: plays from browsers that hadn't played the piece before; 0 from a site published before they were counted. */
export interface SitePlayCount { piece: string; host: string; plays: number; seconds: number; newcomers: number }

export interface LabSiteView {
  /** This week (UTC). `publish` means the live version needs updating. Null means a read failed. */
  plays?: SitePlayCount[] | "publish" | "own-worker" | null;
  /** Visitors see what's hot (site.json hot, on unless false). */
  hot: boolean;
  publicAddress?: string;
  publishAddress?: string;
  /** The site's name in Cloudflare, which its workers.dev address starts with. */
  siteName?: string;
  /** Pages in order; a site without any shows its one implied front page. */
  pages: SitePage[];
  pieces: SitePiece[];
  /** Changes made since the last publish, which only the operator can see. */
  pending: number;
  /**
   * One sentence naming the Lab's file that could still publish experiments/ as it is
   * (a hand-changed wrangler.jsonc, or a workflow that deploys), or null.
   */
  risk: string | null;
  /** What opening it did to a Lab made before sites, and the files left because they were changed by hand. */
  did: string[];
  /** The site's look, the shipped looks, and whether Iris can take words on this host. */
  look: SiteLook;
  looks: { name: string; label: string }[];
  iris: boolean;
}

export type SiteChange =
  | { op: "show"; piece: string; shown: boolean }
  | { op: "embed"; piece: string; embed: boolean }
  /** Whether visitors see what's hot: play numbers and "Hot now". */
  | { op: "hot"; hot: boolean }
  | { op: "add-page"; title: string; layout: SiteLayout }
  | { op: "rename-page"; page: string; title: string }
  | { op: "layout"; page: string; layout: SiteLayout }
  | { op: "remove-page"; page: string }
  /** Undo of remove-page: the page as it was, back at its place. */
  | { op: "restore-page"; page: Record<string, unknown>; at: number }
  /** Take a new picture of the running piece on this host. */
  | { op: "capture"; piece: string }
  /** Replace its picture with one held on the host (contract/ask.ts). */
  | { op: "cover"; piece: string; picture: string }
  /** A page's places (null: every shown piece, small) and/or the site's look (null: newsprint); taps, Iris and Undo all send one. */
  | { op: "arrange"; page?: string; places?: SitePlace[] | null; look?: string | LookSpec | null }
  /** Words typed or spoken: Iris answers with an arrange of this page or the look, applied with Undo. */
  | { op: "ask"; page: string; words: string }
  /** An https: address read on the host into a shown link piece. */
  | { op: "add-link"; address: string }
  /** Reads an address as another Arcadia site: the report's `found` lists its pieces others may embed. Changes nothing. */
  | { op: "read-site"; address: string }
  /** Adds one of those pieces, read again from the maker's list, as a shown borrowed piece. */
  | { op: "borrow"; address: string; piece: string }
  | { op: "edit-piece"; piece: string; title: string; line: string }
  | { op: "add-post"; words: string; title?: string }
  | { op: "edit-post"; piece: string; words: string; title?: string }
  /** Takes a link or post off the site (a post's file too); Undo sends restore-piece. */
  | { op: "remove-piece"; piece: string }
  | { op: "restore-piece"; entry: Record<string, unknown>; at: number; post: string | null; placements?: PiecePlacement[] };

interface PiecePlacement {
  page: string;
  at: number;
  size: SiteSize;
}

export interface SiteChangeReport {
  did: string[];
  view: LabSiteView;
  /** What Undo sends back. */
  undo?: SiteChange;
  /** After read-site: the other Arcadia site, or null when the address isn't one. */
  found?: BorrowableSite | null;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().length <= 60 ? v.trim() : null);
const name = (v: unknown) => (typeof v === "string" && PAGE_ID.test(v) ? v : null);
const words = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().length <= 4000 ? v.trim() : null);
const layout = (v: unknown) => ((SITE_LAYOUTS as readonly unknown[]).includes(v) ? (v as SiteLayout) : null);

/** A change from the wire, or why it isn't one. */
export function checkSiteChange(body: unknown): SiteChange | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const [piece, page, title, l] = [name(b.piece), name(b.page), text(b.title), layout(b.layout)];
  const address = typeof b.address === "string" && /^https:\/\/\S+$/.test(b.address.trim()) && b.address.length <= 2000 ? b.address.trim() : null;
  const flag = (key: string) => (typeof b[key] === "boolean" ? b[key] : null);
  const checks: Record<string, () => SiteChange | string> = {
    show: () => (piece && flag("shown") !== null ? { op: "show", piece, shown: flag("shown")! } : "Send { op: \"show\", piece, shown: true or false }"),
    embed: () => (piece && flag("embed") !== null ? { op: "embed", piece, embed: flag("embed")! } : "Send { op: \"embed\", piece, embed: true or false }"),
    hot: () => (flag("hot") !== null ? { op: "hot", hot: flag("hot")! } : "Send { op: \"hot\", hot: true or false }"),
    "add-page": () => (title && l ? { op: "add-page", title, layout: l } : "A page needs a name of up to 60 characters and a layout: front, feed, wall or gallery"),
    "rename-page": () => (page && title ? { op: "rename-page", page, title } : "A page's new name is 1 to 60 characters"),
    layout: () => (page && l ? { op: "layout", page, layout: l } : "A layout is front, feed, wall or gallery"),
    "remove-page": () => (page ? { op: "remove-page", page } : "Name the page to take off"),
    "restore-page": () => (b.page && typeof b.page === "object" && !Array.isArray(b.page) && Number.isInteger(b.at) && (b.at as number) >= 0 ? { op: "restore-page", page: b.page as Record<string, unknown>, at: b.at as number } : "Undo needs the page and its place"),
    capture: () => (piece ? { op: "capture", piece } : "Name the piece"),
    cover: () => (piece && typeof b.picture === "string" && b.picture ? { op: "cover", piece, picture: b.picture } : "Name the piece and the picture"),
    arrange: () => {
      const places = b.places === null ? null : Array.isArray(b.places) && b.places.length <= 200 ? b.places.map((p: { piece?: unknown; size?: unknown }) => ({ piece: name(p?.piece), size: (SITE_SIZES as readonly unknown[]).includes(p?.size) ? (p.size as SiteSize) : null })) : undefined;
      const look = b.look === null || (typeof b.look === "string" && PAGE_ID.test(b.look)) ? b.look : b.look && typeof b.look === "object" && !Array.isArray(b.look) ? (b.look as LookSpec) : undefined;
      if ((b.places !== undefined && (places === undefined || !page || places?.some((p) => !p.piece || !p.size))) || (b.look !== undefined && look === undefined) || (b.places === undefined && b.look === undefined)) return "Send { op: \"arrange\", page, places: [{ piece, size: small, medium or large }] } and/or { look }";
      return { op: "arrange", ...(b.places !== undefined ? { page: page!, places: places as SitePlace[] | null } : {}), ...(b.look !== undefined ? { look: look as string | LookSpec | null } : {}) };
    },
    ask: () => (page && words(b.words) ? { op: "ask", page, words: words(b.words)! } : "Say what you want for this page in up to 4,000 characters"),
    "add-link": () => (address ? { op: "add-link", address } : "A link is an https: address"),
    "read-site": () => (address ? { op: "read-site", address } : "Another site is an https: address"),
    borrow: () => (address && piece ? { op: "borrow", address, piece } : "Name the other site's https: address and its piece"),
    "edit-piece": () => (piece && text(b.title) && typeof b.line === "string" && b.line.length <= 160 ? { op: "edit-piece", piece, title: text(b.title)!, line: b.line.trim() } : "A piece needs a name of up to 60 characters and a line of up to 160"),
    "add-post": () => (words(b.words) && (b.title === undefined || b.title === "" || text(b.title)) ? { op: "add-post", words: words(b.words)!, ...(text(b.title) ? { title: text(b.title)! } : {}) } : "A post is 1 to 4,000 characters, with a title of up to 60"),
    "edit-post": () => (piece && words(b.words) && (b.title === undefined || b.title === "" || text(b.title)) ? { op: "edit-post", piece, words: words(b.words)!, ...(text(b.title) ? { title: text(b.title)! } : {}) } : "A post is 1 to 4,000 characters, with a title of up to 60"),
    "remove-piece": () => (piece ? { op: "remove-piece", piece } : "Name the piece"),
    "restore-piece": () => {
      if (!b.entry || typeof b.entry !== "object" || Array.isArray(b.entry) || !Number.isInteger(b.at) || (b.at as number) < 0 || (b.post !== null && typeof b.post !== "string")) return "Undo needs the piece and its place";
      const undo: Extract<SiteChange, { op: "restore-piece" }> = { op: "restore-piece", entry: b.entry as Record<string, unknown>, at: b.at as number, post: b.post };
      if (b.placements === undefined) return undo;
      if (!Array.isArray(b.placements)) return "Undo needs valid page placements";
      const placements: PiecePlacement[] = [];
      for (const placement of b.placements as (Partial<PiecePlacement> | null)[]) {
        const page = name(placement?.page);
        if (!page || !placement || typeof placement.at !== "number" || !Number.isInteger(placement.at) || placement.at < 0 || !placement.size || !SITE_SIZES.includes(placement.size)) return "Undo needs valid page placements";
        placements.push({ page, at: placement.at, size: placement.size });
      }
      return { ...undo, placements };
    }
  };
  return typeof b.op === "string" && Object.hasOwn(checks, b.op) ? checks[b.op]() : "Unknown change";
}

/** A page's address from its name: small letters, numbers and dashes. */
export function pageIdFrom(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "page"
  );
}
