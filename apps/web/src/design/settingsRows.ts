/**
 * The only list of a project's Settings row and field ids
 * (docs/design/settings/README.md §5.2). Ids are stable, lowercase and never
 * reused: a label may change, an id may not, because cards, pings and other
 * screens link to them. Build every link with `settingsHref`, so a misspelt
 * row fails to compile.
 *
 *   #/p/:slug/settings                the project's Settings, every row closed
 *   #/p/:slug/settings/:row           that row open
 *   #/p/:slug/settings/:row/:field    that row open, focus on one field
 *   #/settings                        the portfolio's Settings (shared by every project)
 *   #/settings/:row[/:field]          one of its rows open, optionally one field
 */
import { PING_KINDS } from "../../../../src/loop/pingKinds.ts";

export const ROOM_ROWS = ["name", "instructions", "repository", "review", "push", "caps", "look", "icon", "links"] as const;
export type RoomRow = (typeof ROOM_ROWS)[number];

export const CAPS_FIELDS = ["at-once", "starts", "tries", "quiet", "longest", "auto", "pause", "day"] as const;

/** Each row's fields, in the order they show when it opens. The first is where focus lands. */
export const ROW_FIELDS: { readonly [R in RoomRow]: readonly string[] } = {
  name: ["name"],
  instructions: ["text"],
  repository: ["folder", "index"],
  review: ["choice", "skill"],
  push: ["choice", "ntfy", "pushover", "discord"],
  caps: CAPS_FIELDS,
  look: ["colour", "mark"],
  icon: ["choice", "path"],
  links: ["address"]
};

export type RowField<R extends RoomRow> = (typeof ROW_FIELDS)[R][number];

/** A removed or renamed row id → where it lives now, kept while old links may exist. */
export const MOVED: Readonly<Record<string, RoomRow>> = {};

export const isRoomRow = (id: string | null | undefined): id is RoomRow => !!id && (ROOM_ROWS as readonly string[]).includes(id);

/** A row id from a link, following MOVED; null when the link names no row we have. */
export function resolveRow(id: string | null | undefined): RoomRow | null {
  if (!id) return null;
  if (isRoomRow(id)) return id;
  return MOVED[id] ?? null;
}

/** A field id from a link, or null when the row has no such field. */
export function resolveField(row: RoomRow, field: string | null | undefined): string | null {
  return field && ROW_FIELDS[row].includes(field) ? field : null;
}

/** The link to a project's Settings, one row, or one field of it. */
export function settingsHref<R extends RoomRow>(slug: string, row?: R, field?: RowField<R>): string {
  let out = `#/p/${encodeURIComponent(slug)}/settings`;
  if (row) out += `/${row}`;
  if (row && field) out += `/${field}`;
  return out;
}

/** The DOM id of a row and of a field, so a link can scroll to and focus it. */
export const rowDomId = (row: string) => `settings-row-${row}`;
export const fieldDomId = (row: string, field: string) => `settings-${row}-${field}`;

/**
 * The portfolio's rows (design §4.2): the settings every project shares, all
 * stored on the host. The design's caps for new projects, time zone, morning
 * brief and this-device rows are not built yet.
 */
export const PORTFOLIO_ROWS = ["autopilot", "triage", "starts", "agents", "models", "names", "push", "pings", "digest", "filing", "app-link"] as const;
export type PortfolioRow = (typeof PORTFOLIO_ROWS)[number];

export const PORTFOLIO_FIELDS: { readonly [R in PortfolioRow]: readonly string[] } = {
  autopilot: ["switch"],
  triage: ["switch"],
  starts: ["switch"],
  agents: ["on", "split"],
  models: ["claude", "codex"],
  names: ["rowan", "ellis", "mira", "nadia", "iris", "sage", "quinn", "clara", "vida"],
  push: ["ntfy", "pushover", "discord"],
  pings: PING_KINDS,
  digest: ["window"],
  filing: ["test"],
  "app-link": ["url"]
};

export type PortfolioField<R extends PortfolioRow> = (typeof PORTFOLIO_FIELDS)[R][number];

/** A removed or renamed portfolio row id → where it lives now. */
export const PORTFOLIO_MOVED: Readonly<Record<string, PortfolioRow>> = {};

export const isPortfolioRow = (id: string | null | undefined): id is PortfolioRow => !!id && (PORTFOLIO_ROWS as readonly string[]).includes(id);

export function resolvePortfolioRow(id: string | null | undefined): PortfolioRow | null {
  if (!id) return null;
  if (isPortfolioRow(id)) return id;
  return PORTFOLIO_MOVED[id] ?? null;
}

export function resolvePortfolioField(row: PortfolioRow, field: string | null | undefined): string | null {
  return field && PORTFOLIO_FIELDS[row].includes(field) ? field : null;
}

/** The link to the portfolio's Settings, one row, or one field of it. */
export function portfolioSettingsHref<R extends PortfolioRow>(row?: R, field?: PortfolioField<R>): string {
  let out = "#/settings";
  if (row) out += `/${row}`;
  if (row && field) out += `/${field}`;
  return out;
}

/** A project row that follows the portfolio → the portfolio row it follows. */
export const FOLLOWS: Partial<Record<RoomRow, PortfolioRow>> = { push: "push" };

/**
 * The Settings row that changes what a loop refusal names (design §5.4): a
 * rail's words from src/loop/rails.ts and tick.ts → the link and its label.
 * Null when the words name no setting.
 */
export function settingsFixFor(slug: string, message: string | null | undefined): { href: string; label: string } | null {
  if (!message) return null;
  if (/daily cap/i.test(message)) return { href: settingsHref(slug, "caps", "starts"), label: "Change the daily cap" };
  if (/\bworkers running\b/i.test(message)) return { href: settingsHref(slug, "caps", "at-once"), label: "Change how many run at once" };
  if (/\bproject is paused\b/i.test(message)) return { href: settingsHref(slug, "caps", "pause"), label: "Unpause this project" };
  if (/OFF switch|not enabled in its config|ARCADIA_LOOP/.test(message)) return { href: portfolioSettingsHref("autopilot"), label: "Autopilot setting" };
  if (/is out of usage until/.test(message)) return { href: portfolioSettingsHref("agents"), label: "Coding agents setting" };
  return null;
}
