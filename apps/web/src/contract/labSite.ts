/**
 * Your site (docs/design/lab-site/README.md, section 6): the Lab's own public
 * site, kept in the Lab's site/ files (templates/lab/site/FORMAT.md) and
 * changed one small change at a time from #/lab/site. Nothing here publishes.
 * Server: server/labSite.ts. Behind ARCADIA_LAB_SITE=1 until the plan's proving step.
 */
import { EXPERIMENT_NAME } from "./lab.ts";

/** Under the operator API prefix. */
export const LAB_SITE_PATH = "/lab/site";
/** A piece's picture, GET /lab/site/cover/<piece>. */
export const LAB_SITE_COVER_PREFIX = "/lab/site/cover/";

/** As in templates/lab/scripts/site/pages.mjs. */
export const SITE_LAYOUTS = ["front", "feed", "wall", "gallery"] as const;
export type SiteLayout = (typeof SITE_LAYOUTS)[number];
export const LAYOUT_NAME: Record<SiteLayout, string> = { front: "Front page", feed: "Feed", wall: "Wall", gallery: "Gallery" };
/** Names the site keeps for itself (templates/lab/scripts/build-site.mjs RESERVED), never a page's. */
export const SITE_RESERVED = ["_lab", "play", "pieces", "posts", "covers", "fonts", "embed.js", "lab-site.json", "feed.xml", "index.html"];
export const PAGE_ID = EXPERIMENT_NAME;

export interface SitePage {
  id: string;
  title: string;
  layout: SiteLayout;
  /** How many pieces it places (or, without places, how many shown pieces it lists). */
  pieces: number;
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
}

export interface LabSiteView {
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
}

export type SiteChange =
  | { op: "show"; piece: string; shown: boolean }
  | { op: "embed"; piece: string; embed: boolean }
  | { op: "add-page"; title: string; layout: SiteLayout }
  | { op: "rename-page"; page: string; title: string }
  | { op: "layout"; page: string; layout: SiteLayout }
  | { op: "remove-page"; page: string }
  /** Undo of remove-page: the page as it was, back at its place. */
  | { op: "restore-page"; page: Record<string, unknown>; at: number }
  /** Take a new picture of the running piece on this host. */
  | { op: "capture"; piece: string }
  /** Replace its picture with one held on the host (contract/ask.ts). */
  | { op: "cover"; piece: string; picture: string };

export interface SiteChangeReport {
  did: string[];
  view: LabSiteView;
  /** After remove-page: what Undo sends back. */
  undo?: SiteChange;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().length <= 60 ? v.trim() : null);
const name = (v: unknown) => (typeof v === "string" && PAGE_ID.test(v) ? v : null);
const layout = (v: unknown) => ((SITE_LAYOUTS as readonly unknown[]).includes(v) ? (v as SiteLayout) : null);

/** A change from the wire, or why it isn't one. */
export function checkSiteChange(body: unknown): SiteChange | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const [piece, page, title, l] = [name(b.piece), name(b.page), text(b.title), layout(b.layout)];
  const flag = (key: string) => (typeof b[key] === "boolean" ? (b[key] as boolean) : null);
  const checks: Record<string, () => SiteChange | string> = {
    show: () => (piece && flag("shown") !== null ? { op: "show", piece, shown: flag("shown")! } : "Send { op: \"show\", piece, shown: true or false }"),
    embed: () => (piece && flag("embed") !== null ? { op: "embed", piece, embed: flag("embed")! } : "Send { op: \"embed\", piece, embed: true or false }"),
    "add-page": () => (title && l ? { op: "add-page", title, layout: l } : "A page needs a name of up to 60 characters and a layout: front, feed, wall or gallery"),
    "rename-page": () => (page && title ? { op: "rename-page", page, title } : "A page's new name is 1 to 60 characters"),
    layout: () => (page && l ? { op: "layout", page, layout: l } : "A layout is front, feed, wall or gallery"),
    "remove-page": () => (page ? { op: "remove-page", page } : "Name the page to take off"),
    "restore-page": () => (b.page && typeof b.page === "object" && !Array.isArray(b.page) && Number.isInteger(b.at) && (b.at as number) >= 0 ? { op: "restore-page", page: b.page as Record<string, unknown>, at: b.at as number } : "Undo needs the page and its place"),
    capture: () => (piece ? { op: "capture", piece } : "Name the piece"),
    cover: () => (piece && typeof b.picture === "string" && b.picture ? { op: "cover", piece, picture: b.picture } : "Name the piece and the picture")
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
