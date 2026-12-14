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
 */
export const ROOM_ROWS = ["name", "instructions", "repository", "review", "push", "caps", "look"] as const;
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
  look: ["colour", "mark"]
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
